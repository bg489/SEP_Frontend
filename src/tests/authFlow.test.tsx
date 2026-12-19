import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Provider } from "react-redux";
import { expect, it, vi } from "vitest";
import App from "../App";
import { store } from "../app/store";
import { getTokenSession } from "../services/authToken";

vi.mock("../services/api", () => ({
  isMockMode: false,
  api: { getOverview: async () => ({
    totalScenarios: 0, activeCampaigns: 0, passRate: 0, failureClusters: 0,
    weeklyRuns: [], weeklyLabels: [], recentActivity: [],
  }) },
}));

it("registers through the API, waits for confirmation, signs in with the saved role and signs out", async () => {
  const email = "user@example.invalid";
  const password = "fixture-password";
  const user = { id: "fixture", email, displayName: "New User", role: "TEST_REVIEWER", isActive: true };
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ code: "EMAIL_ALREADY_REGISTERED" }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ user, requiresEmailConfirmation: true, session: null, message: "Confirm your email" }))
    .mockResolvedValueOnce(Response.json({ user, accessToken: "access", refreshToken: "refresh", expiresIn: 3600 }));
  vi.stubGlobal("fetch", fetcher);
  const ui = userEvent.setup();
  render(<Provider store={store}><App /></Provider>);
  await ui.click(await screen.findByRole("button", { name: "Create account" }));
  await ui.type(screen.getByLabelText("Full name"), user.displayName);
  await ui.type(screen.getByLabelText("Work email"), "taken@example.invalid");
  await ui.type(screen.getByLabelText("Password", { exact: true }), password);
  await ui.type(screen.getByLabelText("Confirm password"), password);
  await ui.selectOptions(screen.getByRole("combobox", { name: "Role" }), "Test Reviewer");
  await ui.click(screen.getByRole("button", { name: "Create account" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("already registered");
  await ui.clear(screen.getByLabelText("Work email"));
  await ui.type(screen.getByLabelText("Work email"), email);
  await ui.click(screen.getByRole("button", { name: "Create account" }));
  expect(await screen.findByRole("heading", { name: "Check your email" })).toBeVisible();
  expect(screen.getByText(email)).toBeVisible();
  expect(getTokenSession()).toBeNull();
  expect(fetcher.mock.calls[1][0]).toBe("/api/v1/auth/register");
  expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({ email, displayName: user.displayName, role: user.role, password });
  await ui.click(screen.getByRole("button", { name: "Back to sign in" }));
  expect(screen.getByLabelText("Work email")).toHaveValue(email);
  expect(screen.getByLabelText("Password", { exact: true })).toHaveValue("");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  await ui.type(screen.getByLabelText("Password", { exact: true }), password);
  await ui.click(screen.getByRole("button", { name: "Sign in" }));
  const logout = await screen.findByRole("button", { name: "Sign out" });
  expect(fetcher.mock.calls[2][0]).toBe("/api/v1/auth/login");
  expect(JSON.parse(fetcher.mock.calls[2][1].body)).toEqual({ email, password });
  expect(store.getState().auth.user?.role).toBe("Test Reviewer");
  expect(getTokenSession()?.accessToken).toBe("access");
  await ui.click(logout);
  expect(await screen.findByRole("button", { name: "Sign in" })).toBeVisible();
  expect(getTokenSession()).toBeNull();
});
