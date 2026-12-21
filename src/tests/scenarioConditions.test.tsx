import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TeamScenarioConditions } from "../components/TeamScenarioConditions";
import { LocaleContext } from "../localeContext";
import type { TeamApiClient, TeamObject } from "../services/teamContracts";
import { applyWeatherPreset, knownWeatherPresets, normalizeScenarioWeather, weatherPresetDefaults, weatherValidationIssues } from "../services/teamScenarioWeather";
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

describe("Scenario weather and Oracle", () => {
  it("fills all fields from a real preset and retains untouched values after an override", () => {
    const { change } = renderConditions({ weather: { preset: "ClearNoon" }, route: { marker: "kept" } });
    const preset = screen.getByLabelText("Weather preset");
    expect(screen.getByLabelText("Cloudiness")).toHaveValue("5");
    expect(screen.getByLabelText("Fog start distance")).toHaveValue("0.75");
    expect(screen.getByLabelText("Sun azimuth")).toHaveAttribute("placeholder", "Auto (−1°)");
    fireEvent.change(preset, { target: { value: "HardRainNight" } });
    expect(screen.getByLabelText("Puddles")).toHaveValue("90");
    expect(screen.getByLabelText("Sun altitude")).toHaveValue("-90");
    fireEvent.change(screen.getByLabelText("Wind"), { target: { value: "20" } });
    expect(preset).toHaveValue("Custom");
    expect(screen.getByLabelText("Rain")).toHaveValue("100");
    expect(screen.getByLabelText("Puddles")).toHaveValue("90");
    expect(change).toHaveBeenLastCalledWith({
      weather: { preset: "HardRainNight", wind_intensity: 20 }, route: { marker: "kept" },
    });
  });

  it("recognizes another preset on a manual match, including a decimal comma and automatic azimuth", () => {
    const { change } = renderConditions({ weather: { preset: "ClearNoon", extra: "kept" } });
    const preset = screen.getByLabelText("Weather preset");
    const edit = (field: string, value: string) => fireEvent.change(screen.getByLabelText(field), { target: { value } });
    edit("Cloudiness", "60");
    expect(preset).toHaveValue("Custom");
    edit("Fog density", "3,0");
    expect(preset).toHaveValue("CloudyNoon");
    expect(change).toHaveBeenLastCalledWith({ weather: { preset: "CloudyNoon", extra: "kept" } });
    edit("Sun azimuth", "0");
    edit("Sun altitude", "15");
    expect(preset).toHaveValue("Custom");
    edit("Sun azimuth", "");
    expect(preset).toHaveValue("CloudySunset");
    expect(change).toHaveBeenLastCalledWith({ weather: { preset: "CloudySunset", extra: "kept" } });
    edit("Rain", "101");
    expect(preset).toHaveValue("Custom");
    edit("Rain", "0");
    expect(preset).toHaveValue("CloudySunset");
  });

  it("recognizes matching settings on reopen without mutating the original scenario", () => {
    const data = { weather: { preset: "ClearNoon", sun_altitude_angle: 15 } };
    const { change } = renderConditions(data);
    expect(screen.getByLabelText("Weather preset")).toHaveValue("ClearSunset");
    expect(change).not.toHaveBeenCalled();
    expect(normalizeScenarioWeather(data, ["ClearNoon", "ClearSunset"])).toEqual({ weather: { preset: "ClearSunset" } });
    expect(normalizeScenarioWeather(data, ["ClearNoon"])).toBe(data);
    expect(data.weather.preset).toBe("ClearNoon");
  });

  it.each(knownWeatherPresets)("stores the full manual equivalent of %s as a preset", preset => {
    const { sun_azimuth_angle: _automatic, ...values } = weatherPresetDefaults(preset);
    const data = { weather: { preset: "ClearNoon", ...values }, execution: { seed: 9 } };
    expect(normalizeScenarioWeather(data)).toEqual({ weather: { preset }, execution: { seed: 9 } });
  });

  it("marks individual invalid fields and only emits valid manual values", () => {
    const { change, validity } = renderConditions({ weather: { preset: "ClearNoon" } });
    const azimuth = screen.getByLabelText("Sun azimuth");
    const rain = screen.getByLabelText("Rain");
    fireEvent.change(azimuth, { target: { value: "-1" } });
    fireEvent.change(rain, { target: { value: "101" } });
    expect(azimuth).toHaveAttribute("aria-invalid", "true");
    expect(rain).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Wind")).not.toHaveAttribute("aria-invalid");
    expect(validity).toHaveBeenLastCalledWith(false);
    expect(change).not.toHaveBeenCalled();
    fireEvent.change(azimuth, { target: { value: "350" } });
    expect(validity).toHaveBeenLastCalledWith(false);
    fireEvent.change(rain, { target: { value: "0,5" } });
    expect(validity).toHaveBeenLastCalledWith(true);
    expect(change).toHaveBeenLastCalledWith({ weather: { preset: "ClearNoon", sun_azimuth_angle: 350, precipitation: 0.5 } });
    fireEvent.change(azimuth, { target: { value: "" } });
    expect(change).toHaveBeenLastCalledWith({ weather: { preset: "ClearNoon", precipitation: 0.5 } });
  });

  it("validates raw weather and shows read-only Oracle rules with units", async () => {
    const invalid = { weather: { sun_azimuth_angle: -1, fog_distance: -1, sun_altitude_angle: -90 } };
    expect(weatherValidationIssues(invalid).map(field => field.key)).toEqual(["sun_azimuth_angle", "fog_distance"]);
    expect(applyWeatherPreset(invalid, "WetNoon")).toEqual({ weather: { preset: "WetNoon" } });
    const { change } = renderConditions({ execution: { timeout_s: 15, seed: 42 }, extensions: { editor: "kept" } });
    fireEvent.click(screen.getByRole("button", { name: "Oracle" }));
    expect(await screen.findByText("Oracle · v7")).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: /Oracle/ })).toBeNull();
    expect(screen.getByText("5 s")).toBeInTheDocument();
    expect(screen.getByText("15 m")).toBeInTheDocument();
    expect(screen.getByText("8 s")).toBeInTheDocument();
    expect(change).not.toHaveBeenCalled();
    expect(client.request).toHaveBeenCalledWith("/api/v1/oracle-configs");
  });

  it("records the latest Oracle only in extensions, preserving other editor data", () => {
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

  it("uses the highest numeric version and only its rules, regardless of list order or active status", () => {
    const older = { ...oracleV7, isActive: true };
    const latest = { ...oracleV10, isActive: false };
    const rules = { estimated: false, collision: true, ttc: true, ttcThresholdS: 3 };
    expect(scenarioOracle([older, latest])).toEqual({ latest, rules });
    expect(scenarioOracle([latest, older])).toEqual({ latest, rules });
    expect(scenarioOracle([oracleV7, oracleV10, { ...oracleV7, version: 8 }])).toEqual({ latest: oracleV10, rules });
    expect(scenarioOracle([older, { ...latest, disabledChecks: ["ttc"] }]).rules.ttc).toBe(false);
    const legacy = { ...oracleV7, disabledChecks: undefined, enabledChecks: ["speeding"] };
    expect(scenarioOracle([legacy]).rules).toMatchObject({ collision: false, ttc: false });
    expect(scenarioOracle([{ ...legacy, disabledChecks: [] }]).rules).toMatchObject({ collision: true, ttc: true });
  });

  it("marks the fallback threshold as estimated when the list is empty or the latest threshold is invalid", () => {
    expect(scenarioOracle([])).toEqual({
      latest: undefined, rules: { estimated: true, collision: true, ttc: true, ttcThresholdS: 2 },
    });
    expect(scenarioOracle([oracleV7, { ...oracleV10, ttcThresholdS: 0 }]).rules).toEqual({
      estimated: true, collision: true, ttc: true, ttcThresholdS: 2,
    });
  });

  it("keeps custom weather across tabs, ignores saved versions and does not fetch again", async () => {
    vi.mocked(client.request).mockClear();
    const versionId = "stale-version";
    const { validity } = renderConditions({ weather: { preset: "ClearNoon" }, extensions: { oracle_config_id: versionId } });
    fireEvent.change(screen.getByLabelText("Rain"), { target: { value: "20" } });
    expect(screen.getByLabelText("Weather preset")).toHaveValue("Custom");
    fireEvent.click(screen.getByRole("button", { name: "Oracle" }));
    expect(await screen.findByText("Oracle · v7")).toBeVisible();
    expect(screen.getByRole("checkbox", { name: "Collision" })).not.toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Weather" }));
    expect(screen.getByLabelText("Rain")).toHaveValue("20");
    expect(screen.getByLabelText("Wind")).toHaveValue("10");
    fireEvent.change(screen.getByLabelText("Rain"), { target: { value: "101" } });
    fireEvent.click(screen.getByRole("button", { name: "Oracle" }));
    expect(validity).toHaveBeenLastCalledWith(false);
    expect(client.request).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Weather" }));
    expect(screen.getByLabelText("Rain")).toHaveAttribute("aria-invalid", "true");
    fireEvent.change(screen.getByLabelText("Rain"), { target: { value: "20" } });
    expect(validity).toHaveBeenLastCalledWith(true);
  });

  it("keeps published weather, time and Oracle selection read-only", async () => {
    const content = { execution: { seed: 7, timeout_s: 90 }, extensions: { oracle_config_id: "missing" } };
    renderConditions(content, true);
    expect(screen.getByLabelText("Weather preset")).toBeDisabled();
    expect(screen.getByLabelText("Cloudiness")).toBeDisabled();
    expect(screen.getByLabelText("Time")).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Oracle" }));
    expect(await screen.findByText("Oracle · v7")).toBeVisible();
    expect(screen.queryByRole("combobox", { name: /Oracle/ })).toBeNull();
  });

  it("uses the latest version even when the administrator workspace flags an older active version", async () => {
    vi.mocked(client.request).mockClear().mockResolvedValueOnce([
      { ...oracleV7, isActive: true }, { ...oracleV10, isActive: false },
    ]);
    renderConditions({}, false, true);
    fireEvent.click(screen.getByRole("button", { name: "Oracle" }));
    expect(await screen.findByText("Oracle · v10")).toBeVisible();
    expect(screen.getByText("3 s")).toBeVisible();
    expect(screen.getByRole("checkbox", { name: "Collision" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Collision" })).toBeDisabled();
    expect(client.request).toHaveBeenCalledWith("/api/v1/admin/oracle-configs");
    expect(client.request).toHaveBeenCalledTimes(1);
  });

  it("marks the threshold as estimated on API failure and reloads the Oracle on retry", async () => {
    vi.mocked(client.request).mockRejectedValueOnce(new Error("offline"));
    renderConditions();
    fireEvent.click(screen.getByRole("button", { name: "Oracle" }));
    expect(await screen.findByText(/estimated TTC threshold of 2 s/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Oracle · v7")).toBeVisible();
    expect(screen.queryByText(/estimated TTC threshold/)).toBeNull();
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
