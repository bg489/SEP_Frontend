import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TeamScenarioConditions } from "../components/TeamScenarioConditions";
import { LocaleContext } from "../localeContext";
import type { TeamApiClient, TeamObject } from "../services/teamContracts";
import { useScenarioOracle } from "../hooks/useScenarioOracle";
import { normalizeScenarioOracle, scenarioOracle } from "../services/teamScenarioOracle";

const oracleV7 = {
  id: "00000000-0000-4000-8000-000000000007", name: "Oracle", version: 7, description: null, speedingToleranceKmh: 5,
  speedingMinDurationS: 2, freezingMaxStillS: 8, ttcThresholdS: 5, routeGoalToleranceM: 15,
  disabledChecks: ["collision"], createdAt: "2026-12-20T00:00:00Z",
};
const oracleV10 = {
  ...oracleV7, id: "00000000-0000-4000-8000-000000000010", version: 10, ttcThresholdS: 3, disabledChecks: [],
};
const client: TeamApiClient = {
  request: vi.fn().mockResolvedValue([oracleV7]),
  download: vi.fn(),
};

function renderConditions(initial: TeamObject = {}, readOnly = false, admin = false) {
  const change = vi.fn();
  const validity = vi.fn();
  function Example() {
    const [content, setContent] = useState(initial);
    return <TeamScenarioConditions oracleState={useScenarioOracle(client, admin)} content={content} readOnly={readOnly} onValidityChange={validity}
      onChange={next => { change(next); setContent(next); }} />;
  }
  render(<LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}><Example /></LocaleContext.Provider>);
  return { change, validity };
}

describe("Scenario time and Oracle", () => {
  it("hides all weather controls and immediately shows read-only Oracle rules", async () => {
    const { change, validity } = renderConditions({
      weather: { preset: "HardRainNoon", wind_intensity: 90, wetness: 70 },
      execution: { timeout_s: 15, seed: 42 }, extensions: { editor: "kept" },
    });
    expect(screen.queryByText(/Weather|HardRainNoon|Cloudiness|Road wetness|Wind/)).toBeNull();
    expect(screen.queryByRole("img", { name: /Weather/ })).toBeNull();
    expect(screen.getByRole("textbox", { name: "Time" })).toHaveValue("15");
    expect(validity).toHaveBeenLastCalledWith(true);
    expect(await screen.findByText("Name")).toHaveProperty("nextElementSibling.textContent", "Oracle");
    expect(screen.getByText("Version")).toHaveProperty("nextElementSibling.textContent", "7");
    expect(screen.queryByRole("combobox", { name: /Oracle/ })).toBeNull();
    expect(screen.queryByText("5 s")).toBeNull();
    expect(screen.getByText("15 m")).toBeInTheDocument();
    expect(screen.getByText("Vehicle freezing").closest("li")).toHaveTextContent("8 s");
    expect(change).not.toHaveBeenCalled();
    expect(client.request).toHaveBeenCalledWith("/api/v1/oracle-configs", { signal: undefined });
  });

  it("records the selected Oracle only in extensions, preserving other editor data", () => {
    const legacy = {
      execution: { seed: 47, timeout_s: 90, oracle_config_id: oracleV7.id },
      extensions: { oracle_config_id: oracleV7.id, routes: { npc: [1, 2] } },
    };
    const normalized = normalizeScenarioOracle(legacy, oracleV10.id);
    expect(normalized).toEqual({
      execution: { seed: 47, timeout_s: 90 },
      extensions: { routes: { npc: [1, 2] }, oracle_config_id: oracleV10.id },
    });
    expect(legacy.execution.oracle_config_id).toBe(oracleV7.id);
    expect(legacy.extensions.oracle_config_id).toBe(oracleV7.id);
    expect(normalizeScenarioOracle(normalized, oracleV10.id)).toBe(normalized);
    expect(normalizeScenarioOracle({}, oracleV10.id)).toEqual({ extensions: { oracle_config_id: oracleV10.id } });
  });

  it("removes stale overrides when no Oracle is available", () => {
    expect(normalizeScenarioOracle({ extensions: { oracle_config_id: "old" } })).toEqual({});
    expect(normalizeScenarioOracle({
      execution: { seed: 42, oracle_config_id: "old" }, extensions: { oracle_config_id: "old", editor: "kept" },
    })).toEqual({ execution: { seed: 42 }, extensions: { editor: "kept" } });
  });

  it("prefers the active Oracle and preserves inactive campaign pins and legacy lists", () => {
    const older = { ...oracleV7, isActive: true };
    const latest = { ...oracleV10, isActive: false };
    const rules = { collision: false, ttc: true, ttcThresholdS: 5,
      redLight: true, laneInvasion: true, routeIncomplete: true, freezing: true, freezingMaxStillS: 8, routeGoalToleranceM: 15 };
    expect(scenarioOracle([older, latest])).toEqual({ latest: older, rules });
    expect(scenarioOracle([latest, older])).toEqual({ latest: older, rules });
    expect(scenarioOracle([oracleV7, oracleV10, { ...oracleV7, version: 8 }]).latest).toBe(oracleV10);
    expect(scenarioOracle([latest]).latest).toBe(latest);
    expect(scenarioOracle([{ ...older, disabledChecks: ["ttc"] }, latest]).rules.ttc).toBe(false);
    const legacy = { ...oracleV7, disabledChecks: undefined, enabledChecks: ["speeding"] };
    expect(scenarioOracle([legacy]).rules).toMatchObject({ collision: false, ttc: false, redLight: false, routeIncomplete: false, freezing: false, laneInvasion: false });
    expect(scenarioOracle([{ ...latest, disabledChecks: ["lane_invasion"] }]).rules.laneInvasion).toBe(false);
    expect(scenarioOracle([{ ...latest, disabledChecks: ["freezing", "red_light"] }]).rules)
      .toMatchObject({ redLight: false, freezing: false });
    expect(scenarioOracle([{ ...legacy, disabledChecks: [] }]).rules).toMatchObject({ collision: true, ttc: true });
  });

  it("keeps every rule off while the selected configuration is missing or invalid", () => {
    for (const configs of [[], [{ ...oracleV7, disabledChecks: undefined }], [oracleV7, { ...oracleV10, ttcThresholdS: 0 }],
      [{ ...oracleV7, isActive: true, freezingMaxStillS: NaN }, oracleV10]]) {
      expect(scenarioOracle(configs)).toMatchObject({ latest: undefined, rules: {
        collision: false, ttc: false, redLight: false, laneInvasion: false, routeIncomplete: false, freezing: false,
      } });
    }
  });

  it("reloads the active rules when returning to the tab", async () => {
    vi.mocked(client.request).mockResolvedValueOnce([oracleV7]).mockResolvedValueOnce([
      { ...oracleV10, isActive: true }, { ...oracleV7, isActive: false },
    ]);
    renderConditions();
    expect(await screen.findByText("7")).toBeVisible();
    fireEvent(document, new Event("visibilitychange"));
    expect(await screen.findByText("10")).toBeVisible();
    expect(screen.getByText("Collision").closest("li")).toHaveTextContent("Enabled");
  });

  it("keeps published time and Oracle rules read-only", async () => {
    const content = { execution: { seed: 7, timeout_s: 90 }, extensions: { oracle_config_id: "missing" } };
    renderConditions(content, true);
    expect(screen.queryByLabelText("Weather preset")).toBeNull();
    expect(screen.getByLabelText("Time unit")).toBeDisabled();
    expect(screen.getByLabelText("Time")).toBeDisabled();
    expect(await screen.findByText("7")).toBeVisible();
    expect(screen.queryByRole("combobox", { name: /Oracle/ })).toBeNull();
  });

  it("shows the active version in the administrator workspace", async () => {
    vi.mocked(client.request).mockClear().mockResolvedValueOnce([
      { ...oracleV7, isActive: true }, { ...oracleV10, name: "Road safety v10", isActive: false },
    ]);
    renderConditions({}, false, true);
    expect(await screen.findByText("7")).toBeVisible();
    expect(screen.queryByText("Road safety")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByText("Collision").closest("li")).toHaveTextContent("Disabled");
    expect(client.request).toHaveBeenCalledWith("/api/v1/admin/oracle-configs");
    expect(client.request).toHaveBeenCalledTimes(1);
  });

  it("pauses preview on API failure and reloads the Oracle on retry", async () => {
    vi.mocked(client.request).mockRejectedValueOnce(new Error("offline"));
    renderConditions();
    expect(await screen.findByText(/Could not load Oracle/)).toBeVisible();
    expect(screen.queryByText(/TTC/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry Oracle" }));
    expect(await screen.findByText("7")).toBeVisible();
    expect(screen.queryByText(/Could not load Oracle/)).toBeNull();
  });

  it("converts Time units without rewriting the scenario and reports invalid values", () => {
    const { change, validity } = renderConditions({ execution: { timeout_s: 15, seed: 7 } });
    const time = screen.getByLabelText("Time", { exact: true });
    const unit = screen.getByLabelText("Time unit");
    expect(time).toHaveValue("15");
    fireEvent.change(unit, { target: { value: "minutes" } });
    expect(time).toHaveValue("0.25");
    expect(change).not.toHaveBeenCalled();
    fireEvent.change(time, { target: { value: "0.1" } });
    expect(time).toHaveAttribute("aria-invalid", "true");
    expect(validity).toHaveBeenLastCalledWith(false);
    expect(change).not.toHaveBeenCalled();
    fireEvent.change(time, { target: { value: "0,5" } });
    expect(change).toHaveBeenLastCalledWith({ execution: { timeout_s: 30, seed: 7 } });
    expect(validity).toHaveBeenLastCalledWith(true);
    fireEvent.change(unit, { target: { value: "seconds" } });
    expect(time).toHaveValue("30");
  });
});
