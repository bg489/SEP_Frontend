import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ScenarioRouteCanvas } from "../components/ScenarioRouteCanvas";
import { scenarioOracle } from "../services/teamScenarioOracle";
import { LocaleContext } from "../localeContext";

it.each([false, true])("pauses at the solid line and highlights the crossing (readOnly=%s)", async readOnly => {
  const client = { request: vi.fn().mockResolvedValue({
    mapName: "Town10HD", spawnPoints: [
      { index: 9, x: -114.589, y: 70.06, z: 0.6, yaw: 90.642 },
      { index: 14, x: -56.866, y: 140.536, z: 0.6, yaw: 0.352 },
    ],
  }), download: vi.fn() };
  const content = {
    map: { name: "Town10HD" },
    ego_vehicle: { blueprint: "vehicle.mitsubishi.fusorosa", target_speed_kmh: 36 },
    route: { start: { spawn_point_index: 9 }, goal: { spawn_point_index: 14 }, speed_limit_kmh: 36 },
  };
  const change = vi.fn();
  const { container } = render(<LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}>
    <ScenarioRouteCanvas client={client} activeActor="ego" content={content} readOnly={readOnly}
      previewRules={{ ...scenarioOracle([]).rules, laneInvasion: true, ttcThresholdS: 2 }}
      onSelectActor={vi.fn()} onChange={change} />
  </LocaleContext.Provider>);
  const slider = await screen.findByRole<HTMLInputElement>("slider", { name: "Preview time" });
  fireEvent.change(slider, { target: { value: slider.max } });
  expect(slider.valueAsNumber).toBe(5.75);
  expect(screen.getByRole("alert")).toHaveTextContent("Lane invasion");
  expect(container.querySelector("[data-lane-invasion]")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Reset preview" }));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(container.querySelector("[data-lane-invasion]")).toBeNull();
  expect(change).not.toHaveBeenCalled();
});
