import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TeamScenarioConditions } from "../components/TeamScenarioConditions";
import { LocaleContext } from "../localeContext";
import type { TeamApiClient, TeamObject } from "../services/teamContracts";
import { applyWeatherPreset, weatherValidationIssues } from "../services/teamScenarioWeather";

const client: TeamApiClient = {
  request: vi.fn().mockResolvedValue([{
    id: "00000000-0000-4000-8000-000000000007", name: "Oracle", version: 7, description: null, speedingToleranceKmh: 5,
    speedingMinDurationS: 2, freezingMaxStillS: 8, ttcThresholdS: 5, routeGoalToleranceM: 15,
    disabledChecks: ["collision"],
  }]),
  download: vi.fn(),
};

function renderConditions(initial: TeamObject = {}) {
  const change = vi.fn();
  const validity = vi.fn();
  function Example() {
    const [content, setContent] = useState(initial);
    return <TeamScenarioConditions client={client} content={content} readOnly={false} onValidityChange={validity}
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

  it("validates raw weather and saves the selected Oracle version with actual rule units", async () => {
    const invalid = { weather: { sun_azimuth_angle: -1, fog_distance: -1, sun_altitude_angle: -90 } };
    expect(weatherValidationIssues(invalid).map(field => field.key)).toEqual(["sun_azimuth_angle", "fog_distance"]);
    expect(applyWeatherPreset(invalid, "WetNoon")).toEqual({ weather: { preset: "WetNoon" } });
    const { change } = renderConditions({ execution: { timeout_s: 15, seed: 42 } });
    fireEvent.click(screen.getByRole("button", { name: "Oracle" }));
    expect(await screen.findByText("Oracle · v7")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Test Oracle version"), { target: { value: "00000000-0000-4000-8000-000000000007" } });
    expect(screen.getByText("5 s")).toBeInTheDocument();
    expect(screen.getByText("15 m")).toBeInTheDocument();
    expect(screen.getByText("8 s")).toBeInTheDocument();
    expect(change).toHaveBeenLastCalledWith({
      execution: { timeout_s: 15, seed: 42, oracle_config_id: "00000000-0000-4000-8000-000000000007" },
    });
    expect(client.request).toHaveBeenCalledWith("/api/v1/oracle-configs");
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
