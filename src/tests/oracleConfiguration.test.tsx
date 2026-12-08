import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { TeamAdministrationWorkspace } from "../components/TeamAdministrationWorkspace";
import { LocaleContext } from "../localeContext";
import type { AdminOracle, OracleInput } from "../services/teamAdministration";
import type { TeamApiClient } from "../services/teamContracts";
import { TeamApiError } from "../services/teamClient";
import type { UserRole } from "../types";

const oraclePath = "/api/v1/admin/oracle-configs";
const allChecks = ["collision", "speeding", "freezing", "ttc", "lane_invasion", "red_light", "route_incomplete"];
const configV1: AdminOracle = {
  id: "oracle-1", version: 1, name: "Original configuration", description: null,
  speedingToleranceKmh: 5, speedingMinDurationS: 2, freezingMaxStillS: 20, ttcThresholdS: 1.5,
  routeGoalToleranceM: 5, isActive: true, createdAt: "2026-12-06T00:00:00Z",
};

function fixture({ contract = "disabledChecks", ignoreRules = false, rejectOnce, initialDisabled = [] }: {
  contract?: "disabledChecks" | "enabledChecks" | "unsupported";
  ignoreRules?: boolean;
  rejectOnce?: Record<string, string[]>;
  initialDisabled?: string[];
} = {}) {
  const defaults = contract === "enabledChecks" ? allChecks.filter(id => !initialDisabled.includes(id)) : initialDisabled;
  const configuredRules = (selection = defaults) => contract === "unsupported" ? {} : { [contract]: selection };
  let versions: AdminOracle[] = [{ ...configV1, ...configuredRules() }];
  return vi.fn(async (path: string, init?: RequestInit) => {
    if (path === oraclePath && init?.method === "POST") {
      if (rejectOnce) {
        const errors = rejectOnce;
        rejectOnce = undefined;
        throw new TeamApiError(400, { title: "Invalid configuration", errors });
      }
      const input = JSON.parse(String(init.body)) as OracleInput;
      const { enabledChecks, disabledChecks, ...thresholds } = input;
      const selection = contract === "enabledChecks" ? enabledChecks : disabledChecks;
      const created = {
        ...configV1, ...thresholds, id: "oracle-2", version: 2, isActive: false,
        ...configuredRules(ignoreRules ? defaults : [...(selection ?? defaults)]),
      };
      versions = [...versions, created];
      return created;
    }
    if (path === `${oraclePath}/oracle-2/activate` && init?.method === "POST") {
      versions = versions.map(config => ({ ...config, isActive: config.id === "oracle-2" }));
      return { activeOracleConfigId: "oracle-2" };
    }
    if (path === oraclePath) return versions;
    throw new Error(`Unexpected request to ${path}`);
  });
}

function mount(request: ReturnType<typeof vi.fn>, role: UserRole = "Administrator") {
  const client = { request, download: vi.fn() } as TeamApiClient;
  return render(<LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}>
    <TeamAdministrationWorkspace client={client} page="oracles" role={role} />
  </LocaleContext.Provider>);
}

async function readyForm() {
  const form = await screen.findByRole("form", { name: "Create a new version" });
  const submit = within(form).getByRole("button", { name: "Create version" });
  await waitFor(() => expect(submit).toBeEnabled());
  return { form: within(form), submit };
}

describe("BA04 versioned Oracle configuration", () => {
  it("creates a version with the chosen rules, reloads it and only activates it when requested", async () => {
    const request = fixture();
    mount(request);
    const { form, submit } = await readyForm();
    const user = userEvent.setup();
    const original = await screen.findByRole("row", { name: /Original configuration/ });
    expect(within(original).getByText("Active")).toBeVisible();
    expect(screen.getByText(/Existing campaigns and evaluations keep their assigned Oracle version/)).toBeVisible();

    await user.type(form.getByRole("textbox", { name: "Configuration name" }), "Smoother routes");
    const tolerance = form.getByRole("spinbutton", { name: "Speed tolerance (km/h)" });
    await user.clear(tolerance);
    await user.type(tolerance, "0");
    const duration = form.getByRole("spinbutton", { name: "Speeding duration (s)" });
    await user.clear(duration);
    await user.type(duration, "0.05");
    await user.click(form.getByRole("checkbox", { name: "Collision" }));
    await user.click(submit);

    const created = await screen.findByRole("row", { name: /Smoother routes/ });
    expect(screen.getByText("A new Oracle version was created.")).toBeVisible();
    expect(within(created).getByText("6 rules enabled")).toBeVisible();
    expect(within(original).getByText("7 rules enabled")).toBeVisible();
    expect(within(original).getByText("Active")).toBeVisible();
    const [path, init] = request.mock.calls.find(([, init]) => init?.method === "POST")!;
    expect(path).toBe(oraclePath);
    const input = JSON.parse(String(init?.body));
    expect(input).toMatchObject({
      name: "Smoother routes", speedingToleranceKmh: 0, speedingMinDurationS: 0.05, disabledChecks: ["collision"],
    });
    expect(input).not.toHaveProperty("enabledChecks");
    expect(request.mock.calls.filter(([, init]) => !init)).toHaveLength(2);

    const activate = within(created).getByRole("button", { name: "Activate" });
    await waitFor(() => expect(activate).toBeEnabled());
    await user.click(activate);
    expect(await within(created).findByText("Active")).toBeVisible();
    expect(within(original).getByRole("button", { name: "Activate" })).toBeVisible();
    expect(request.mock.calls.some(([path, init]) => path === `${oraclePath}/oracle-2/activate` && init?.method === "POST")).toBe(true);
  });

  it("reads an existing disabled rule and sends an explicit empty disabled list with all checks on", async () => {
    const request = fixture({ initialDisabled: ["ttc"] });
    mount(request);
    const { form, submit } = await readyForm();
    const user = userEvent.setup();
    const original = await screen.findByRole("row", { name: /Original configuration/ });
    await user.click(within(original).getByText("6 rules enabled"));
    expect(within(original).queryByText("Time to collision (TTC)")).not.toBeInTheDocument();
    expect(form.getByRole("checkbox", { name: "Time to collision (TTC)" })).toBeChecked();
    await user.type(form.getByRole("textbox", { name: "Configuration name" }), "All checks");
    await user.click(submit);
    const created = await screen.findByRole("row", { name: /All checks/ });
    expect(within(created).getByText("7 rules enabled")).toBeVisible();
    const [, init] = request.mock.calls.find(([, requestInit]) => requestInit?.method === "POST")!;
    expect(JSON.parse(String(init?.body))).toMatchObject({ disabledChecks: [] });
  });

  it("rejects out of range thresholds and an empty rule selection before making a request", async () => {
    const request = fixture();
    mount(request);
    const { form, submit } = await readyForm();
    const user = userEvent.setup();
    const speed = form.getByRole("spinbutton", { name: "Speed tolerance (km/h)" });
    const ttc = form.getByRole("spinbutton", { name: "TTC (s)" });
    await user.clear(speed);
    await user.type(speed, "101");
    await user.clear(ttc);
    await user.type(ttc, "0");
    for (const check of form.getAllByRole("checkbox")) await user.click(check);
    await user.click(submit);

    expect(form.getByRole("textbox", { name: "Configuration name" })).toHaveAccessibleDescription("Enter a name of 1 to 120 characters.");
    expect(speed).toHaveAccessibleDescription("Enter a number from 0 to 100.");
    expect(ttc).toHaveAccessibleDescription("Enter a number greater than 0 and at most 60.");
    expect(form.getByText("Turn on at least one rule.")).toBeVisible();
    expect(request.mock.calls).toEqual([[oraclePath]]);
  });

  it("shows API validation feedback and keeps the selected rules when retrying", async () => {
    const request = fixture({ rejectOnce: {
      ttcThresholdS: ["TTC is outside the accepted range."],
      disabledChecks: ["Choose a known Oracle rule."],
    } });
    mount(request);
    const { form, submit } = await readyForm();
    const user = userEvent.setup();
    const name = form.getByRole("textbox", { name: "Configuration name" });
    const speeding = form.getByRole("checkbox", { name: "Speeding" });
    await user.type(name, "Retry configuration");
    await user.click(speeding);
    await user.click(submit);

    expect(await form.findByText("TTC is outside the accepted range.")).toBeVisible();
    expect(form.getByRole("spinbutton", { name: "TTC (s)" })).toHaveAccessibleDescription("TTC is outside the accepted range.");
    expect(form.getByRole("group", { name: "Oracle rules for this version" })).toHaveAccessibleDescription("Choose a known Oracle rule.");
    expect(name).toHaveValue("Retry configuration");
    expect(speeding).not.toBeChecked();
    expect(screen.queryByText("A new Oracle version was created.")).not.toBeInTheDocument();

    await user.click(submit);
    expect(await screen.findByRole("row", { name: /Retry configuration/ })).toHaveTextContent("6 rules enabled");
  });

  it("keeps versions on the older enabled-checks backend editable through its own API field", async () => {
    const request = fixture({ contract: "enabledChecks", initialDisabled: ["freezing"] });
    mount(request);
    const { form, submit } = await readyForm();
    const user = userEvent.setup();
    const original = await screen.findByRole("row", { name: /Original configuration/ });
    expect(within(original).getByText("6 rules enabled")).toBeVisible();
    await user.type(form.getByRole("textbox", { name: "Configuration name" }), "Older backend version");
    await user.click(form.getByRole("checkbox", { name: "Collision" }));
    await user.click(submit);
    expect(await screen.findByRole("row", { name: /Older backend version/ })).toHaveTextContent("6 rules enabled");
    const [, init] = request.mock.calls.find(([, requestInit]) => requestInit?.method === "POST")!;
    const input = JSON.parse(String(init?.body));
    expect(input).toMatchObject({ enabledChecks: allChecks.slice(1) });
    expect(input).not.toHaveProperty("disabledChecks");
  });

  it("keeps legacy rule defaults and saves thresholds without sending unsupported custom rules", async () => {
    const request = fixture({ contract: "unsupported" });
    mount(request);
    const { form, submit } = await readyForm();
    const user = userEvent.setup();
    expect(form.getByText(/Upgrade the backend/)).toBeVisible();
    expect(form.getByRole("checkbox", { name: "Collision" })).toBeDisabled();
    await user.type(form.getByRole("textbox", { name: "Configuration name" }), "Legacy Oracle");
    await user.click(submit);
    const created = await screen.findByRole("row", { name: /Legacy Oracle/ });
    expect(within(created).getByText("7 rules enabled")).toBeVisible();
    const [, init] = request.mock.calls.find(([, init]) => init?.method === "POST")!;
    const input = JSON.parse(String(init?.body));
    expect(input).not.toHaveProperty("enabledChecks");
    expect(input).not.toHaveProperty("disabledChecks");
  });

  it("warns if the backend creates a version but returns a different rule set", async () => {
    const request = fixture({ ignoreRules: true });
    mount(request);
    const { form, submit } = await readyForm();
    const user = userEvent.setup();
    await user.type(form.getByRole("textbox", { name: "Configuration name" }), "Unexpected rule set");
    await user.click(form.getByRole("checkbox", { name: "Collision" }));
    await user.click(submit);
    expect(await form.findByRole("alert")).toHaveTextContent("the backend did not confirm the selected rules");
    expect(screen.queryByText("A new Oracle version was created.")).not.toBeInTheDocument();
    expect(await screen.findByRole("row", { name: /Unexpected rule set/ })).toHaveTextContent("7 rules enabled");
  });

  it("prevents a non-Admin from reading or mutating admin configuration", () => {
    const request = fixture();
    mount(request, "Test Reviewer");
    expect(screen.getByRole("alert")).toHaveTextContent("Administrator access is required.");
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
    expect(request).not.toHaveBeenCalled();
  });
});
