import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ReadyScenarioPreview } from "../components/CampaignScenarioPreview";
import { Flow3Preview } from "../components/Flow3Preview";
import { LocaleContext } from "../localeContext";
import { previewSummary } from "../services/flow3Preview";
import type { TeamApiClient } from "../services/teamContracts";
import type { OracleConfig } from "../services/teamOperations";

const oracle: OracleConfig = {
  id: "road", name: "Oracle v2", version: 2, description: null, createdAt: "",
  speedingToleranceKmh: 5, speedingMinDurationS: 2, disabledChecks: [],
  ttcThresholdS: 1.5, freezingMaxStillS: 20, routeGoalToleranceM: 15,
};

function townFive(savedBrake: boolean): TeamApiClient {
  const resolvedContent = {
    map: { name: "Town05" }, execution: { timeout_s: 48, warmup_s: 0 },
    route: { start: { spawn_point_index: 153 }, goal: { spawn_point_index: 291 }, speed_limit_kmh: 30 },
    ego_vehicle: { blueprint: "vehicle.tesla.model3", initial_speed_kmh: 30, target_speed_kmh: 30 },
    actors: [
      { id: "npc_1", type: "vehicle", blueprint: "vehicle.audi.tt", behavior: "idle", spawn: { spawn_point_index: 276 }, initial_speed_kmh: 0 },
      { id: "npc_2", type: "vehicle", blueprint: "vehicle.nissan.patrol", behavior: "idle", spawn: { spawn_point_index: 206 }, initial_speed_kmh: 0 },
    ],
    events: [
      { id: "event_1", type: "traffic_light_override", trigger: { type: "simulation_time", time_s: 0 },
        params: { state: "red", target: "next_on_route", duration_s: 2 } },
      { id: "event_2", type: "traffic_light_override", trigger: { type: "simulation_time", time_s: 2 },
        params: { state: "green", target: "next_on_route", duration_s: 30 } },
    ],
    ...(savedBrake ? { extensions: { canvasPlayback: { speeds: [{ id: "ego", at: 1, speed: 0 }] } } } : {}),
  };
  const request = async (path: string) => {
    if (path === "/api/v1/scenario-versions/published/execution-package")
      return { scenarioVersionId: "published", runnable: true, resolvedContent };
    if (path === "/api/v1/oracle-configs") return [oracle];
    if (path === "/api/v1/reference/maps/Town05") return { mapName: "Town05", spawnPoints: [
      { index: 153, x: -54.91, y: -77.224, z: 0.45, yaw: 89.663 },
      { index: 276, x: -54.6, y: -22.81, z: 0.45, yaw: 89.663 },
      { index: 206, x: -54.081, y: 14.434, z: 0.6, yaw: 88.908 },
      { index: 291, x: -54.506, y: 102.278, z: 0.5, yaw: 90.379 },
    ] };
    throw new Error(path);
  };
  return { request: request as TeamApiClient["request"], download: vi.fn() };
}

it.each([true, false])("Campaign Management stops at freezing in Town 5 (saved brake %s)", async savedBrake => {
  const client = townFive(savedBrake);
  render(<LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}>
    <ReadyScenarioPreview client={client} versionId="published" name="Demo-Vehicle Freezing" map="Town 5" onBack={vi.fn()} />
  </LocaleContext.Provider>);

  const slider = await screen.findByRole<HTMLInputElement>("slider", { name: "Preview time" });
  await waitFor(() => expect(slider).toBeEnabled());
  const ego = screen.getByRole("button", { name: /^Speed · Ego/ });
  const seek = (value: number) => fireEvent.change(slider, { target: { value: String(value) } });
  seek(4.47);
  if (savedBrake) {
    expect(ego).toHaveAttribute("data-speed", "0.00");
    expect(Number(ego.getAttribute("data-distance"))).toBeCloseTo(18.25, 1);
  }
  expect(screen.queryByRole("alert")).toBeNull();
  seek(23.4);
  expect(ego).toHaveAttribute("data-speed", "0.00");
  expect(screen.queryByRole("alert")).toBeNull();
  seek(30);
  if (savedBrake) expect(slider.valueAsNumber).toBe(23.45);
  else expect(slider.valueAsNumber).toBeCloseTo(27, 0);
  expect(screen.getByRole("alert")).toHaveTextContent("Vehicle freezing · 20.05 s");
  seek(0.5);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(ego).toHaveAttribute("data-speed", "30.00");
});

it.each([true, false])("Run Campaign predictions and synced playback agree in Town 5 (saved brake %s)", async savedBrake => {
  const client = townFive(savedBrake);
  const summary = await previewSummary(client, "published", oracle);
  expect(summary.risks).toContain("freezing");
  expect(summary.risks).not.toContain("collision");
  const onDuration = vi.fn();
  const viewAt = (time: number) => <LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}>
    <Flow3Preview client={client} versionId="published" oracle={oracle} comparison={{ time, onDuration }} />
  </LocaleContext.Provider>;
  const { container, rerender } = render(viewAt(5.97));
  const row = (key: string) => container.querySelector(`.f3p-rules [data-check="${key}"]`);
  await waitFor(() => expect(row("collision")).toHaveTextContent("Clear"));
  rerender(viewAt(10));
  expect(row("freezing")).toHaveTextContent("Counting");
  expect(container.querySelector(".f3p-readings")).toHaveTextContent("0.0 km/h");
  rerender(viewAt(30));
  expect(row("freezing")).toHaveTextContent("Risk");
  expect(row("collision")).toHaveTextContent("Clear");
  rerender(viewAt(0));
  expect(row("freezing")).toHaveTextContent("Clear");
  const disabled = await previewSummary(client, "published", { ...oracle, disabledChecks: ["freezing", "ttc"] });
  expect(disabled.risks).toEqual([]);
});
