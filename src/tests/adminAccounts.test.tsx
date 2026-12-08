import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { TeamAdministrationWorkspace } from "../components/TeamAdministrationWorkspace";
import { LocaleContext } from "../localeContext";
import type { ManagedUser } from "../services/teamAdministration";
import { TeamApiError } from "../services/teamClient";
import type { TeamApiClient } from "../services/teamContracts";
import type { UserRole } from "../types";

const account: ManagedUser = {
  id: "account-1", email: "scenario@example.invalid", displayName: "Scenario engineer", role: "SCENARIO_ENGINEER", isActive: true,
};
const list = (items: ManagedUser[]) => ({ items, page: 1, pageSize: 25, totalCount: items.length, totalPages: 1 });
const usersPath = "/api/v1/admin/users";

function mount(request: ReturnType<typeof vi.fn>, role: UserRole = "Administrator") {
  const client = { request, download: vi.fn() } as TeamApiClient;
  render(<LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}>
    <TeamAdministrationWorkspace client={client} page="users" role={role} />
  </LocaleContext.Provider>);
}

async function createForm(user: ReturnType<typeof userEvent.setup>) {
  const open = screen.getByRole("button", { name: "Create account" });
  await waitFor(() => expect(open).toBeEnabled());
  await user.click(open);
  return within(screen.getByRole("dialog", { name: "Create account" }));
}

async function enterNewAccount(user: ReturnType<typeof userEvent.setup>, form: ReturnType<typeof within>) {
  await user.type(form.getByLabelText("Display name"), "New reviewer");
  await user.type(form.getByLabelText("Email"), "New@Example.Invalid");
  await user.type(form.getByLabelText("Password"), "fixture-password");
  await user.selectOptions(form.getByLabelText("Role"), "TEST_REVIEWER");
}

describe("BA08 administrator account forms", () => {
  it.each(["Scenario Engineer", "Test Engineer", "Test Reviewer"] as UserRole[])(
    "hides the forms for %s and does not load the protected list", role => {
      const request = vi.fn();
      mount(request, role);
      expect(screen.getByRole("alert")).toHaveTextContent("Administrator access is required.");
      expect(screen.queryByRole("button", { name: "Create account" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Edit account" })).not.toBeInTheDocument();
      expect(request).not.toHaveBeenCalled();
    },
  );

  it("creates through the admin API and refreshes the list to show the saved account", async () => {
    const created: ManagedUser = {
      id: "account-2", email: "new@example.invalid", displayName: "New reviewer", role: "TEST_REVIEWER", isActive: false,
    };
    const request = vi.fn(async (path: string, init?: RequestInit) => {
      if (init?.method === "POST") return created;
      return list(path.includes("new%40example.invalid") ? [created] : [account]);
    });
    mount(request);
    const user = userEvent.setup();
    const form = await createForm(user);
    await enterNewAccount(user, form);
    await user.click(form.getByLabelText("Allow this account to sign in"));
    await user.click(form.getByRole("button", { name: "Create account" }));

    expect(await screen.findByText("New reviewer")).toBeVisible();
    expect(screen.getByText("Account created.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Unblock account" })).toBeEnabled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    const post = request.mock.calls.find(([, init]) => init?.method === "POST")!;
    expect(post[0]).toBe(usersPath);
    expect(JSON.parse(post[1]!.body as string)).toEqual({
      email: created.email, displayName: created.displayName, role: created.role,
      isActive: false, password: "fixture-password",
    });
    expect(request).toHaveBeenLastCalledWith(`${usersPath}?search=new%40example.invalid&page=1&pageSize=25`);
  });

  it("edits only the changed profile fields and renders the refreshed server list", async () => {
    let current = account;
    const request = vi.fn(async (_path: string, init?: RequestInit) => {
      if (init?.method === "PATCH") {
        current = { ...current, displayName: "Updated user", email: "updated@example.invalid" };
        return current;
      }
      return list([current]);
    });
    mount(request);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Edit account" }));
    const form = within(screen.getByRole("dialog", { name: "Edit account" }));
    expect(form.getByLabelText("Display name")).toHaveValue(account.displayName);
    expect(form.getByLabelText("Role")).toHaveValue(account.role);
    for (const [label, value] of [["Display name", "Updated user"], ["Email", "Updated@Example.Invalid"]]) {
      const field = form.getByLabelText(label);
      await user.clear(field);
      await user.type(field, value);
    }
    await user.click(form.getByRole("button", { name: "Save changes" }));

    expect(await screen.findByText("updated@example.invalid")).toBeVisible();
    expect(screen.getByText("Account updated.")).toBeVisible();
    const patch = request.mock.calls.find(([, init]) => init?.method === "PATCH")!;
    expect(patch[0]).toBe(`${usersPath}/${account.id}`);
    expect(JSON.parse(patch[1]!.body as string)).toEqual({ displayName: current.displayName, email: current.email });
    expect(request.mock.calls.filter(([, init]) => !init)).toHaveLength(2);
  });

  it("shows duplicate email and provider failures while retaining the draft for retry", async () => {
    let attempts = 0;
    const request = vi.fn(async (_path: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        attempts += 1;
        if (attempts === 1) throw new TeamApiError(409, { code: "EMAIL_ALREADY_REGISTERED" });
        throw new TeamApiError(422, { code: "AUTH_UNAVAILABLE" });
      }
      return list([account]);
    });
    mount(request);
    const user = userEvent.setup();
    const form = await createForm(user);
    await enterNewAccount(user, form);
    const email = form.getByLabelText("Email");
    const submit = form.getByRole("button", { name: "Create account" });
    await user.click(submit);
    expect(await form.findByText("This email is already registered.")).toBeVisible();
    expect(email).toHaveAccessibleDescription("This email is already registered.");
    expect(email).toHaveValue("New@Example.Invalid");
    await user.clear(email);
    await user.type(email, "retry@example.invalid");
    await user.click(submit);
    expect(await form.findByText("The identity provider is unavailable. Try again later.")).toBeVisible();
    expect(email).toHaveValue("retry@example.invalid");
    expect(form.getByLabelText("Display name")).toHaveValue("New reviewer");
    expect(form.getByLabelText("Password")).toHaveValue("fixture-password");
    expect(screen.queryByText("Account created.")).not.toBeInTheDocument();
    expect(request.mock.calls.filter(([, init]) => !init)).toHaveLength(1);
  });

  it("flags a backend that accepts an edit without applying the requested profile fields", async () => {
    const request = vi.fn(async (_path: string, init?: RequestInit) => init?.method === "PATCH" ? account : list([account]));
    mount(request);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Edit account" }));
    const form = within(screen.getByRole("dialog", { name: "Edit account" }));
    const displayName = form.getByLabelText("Display name");
    await user.clear(displayName);
    await user.type(displayName, "Must stay in the form");
    await user.click(form.getByRole("button", { name: "Save changes" }));

    expect(await form.findByRole("alert")).toHaveTextContent("The backend did not confirm all account changes.");
    expect(displayName).toHaveValue("Must stay in the form");
    expect(screen.queryByText("Account updated.")).not.toBeInTheDocument();
  });
});
