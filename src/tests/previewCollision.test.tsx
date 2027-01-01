import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ScenarioRouteCanvas } from "../components/ScenarioRouteCanvas";
import { scenarioOracle } from "../services/teamScenarioOracle";
import { LocaleContext } from "../localeContext";

afterEach(() => { vi.useRealTimers(); });

it.each([
  // Head-on obstacle, then a queue too close for even emergency braking.
  { readOnly: false, speed: 36, gap: 34.13, yaw: 180 },
  { readOnly: true, speed: 50, gap: 14, yaw: 0 },
])("pauses for TTC, resumes to contact and re-arms after reset (readOnly=$readOnly)", async ({ readOnly, speed, gap, yaw }) => {
  const start = { x: 157.19, y: 133.24, z: 0.3, yaw: 0 };
  const client = { request: vi.fn().mockResolvedValue({
    mapName: "Town01", spawnPoints: [{ index: 0, ...start }],
  }), download: vi.fn() };
  const content = {
    map: { name: "Town01" }, ego_vehicle: { target_speed_kmh: speed },
    route: { start, goal: { ...start, x: 229.014 }, speed_limit_kmh: speed },
    actors: [{ id: "npc_1", type: "vehicle", blueprint: "vehicle.audi.tt",
      spawn: { ...start, x: start.x + gap, yaw }, behavior: "idle" }],
  };
  const change = vi.fn();
  render(<LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}>
    <ScenarioRouteCanvas client={client} activeActor="ego" content={content} readOnly={readOnly}
      previewRules={{ ...scenarioOracle([]).rules, collision: true, ttc: true, ttcThresholdS: 2 }}
      onSelectActor={vi.fn()} onChange={change} />
  </LocaleContext.Provider>);
  const slider = await screen.findByRole<HTMLInputElement>("slider", { name: "Preview time" });
  const play = () => fireEvent.click(screen.getByRole("button", { name: "Play" }));
  vi.useFakeTimers();
  const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
  play();
  advance(5000);
  expect(screen.getByRole("alert")).toHaveTextContent("Estimated TTC");
  expect(screen.getByRole("alert")).toHaveTextContent("Press Play to see the predicted collision");
  const warnedAt = slider.valueAsNumber;
  const v = speed / 3.6, distance = gap - 4.8;
  const contactAt = yaw === 180 ? distance / v : (v - Math.sqrt(v * v - 2 * 8 * distance)) / 8;
  expect(warnedAt).toBeCloseTo(Math.max(0, contactAt - 2), 1);
  play();
  advance(300);
  fireEvent.click(screen.getByRole("button", { name: "Pause" }));
  expect(slider.valueAsNumber).toBeGreaterThan(warnedAt);
  expect(screen.queryByRole("alert")).toBeNull();
  play();
  advance(5000);
  expect(screen.getByRole("alert")).toHaveTextContent("Possible collision");
  expect(slider.valueAsNumber).toBeCloseTo(contactAt, 1);
  fireEvent.click(screen.getByRole("button", { name: "Reset preview" }));
  expect(slider.valueAsNumber).toBe(0);
  fireEvent.change(slider, { target: { value: slider.max } });
  expect(screen.getByRole("alert")).toHaveTextContent("Estimated TTC");
  expect(slider.valueAsNumber).toBe(warnedAt);
  expect(change).not.toHaveBeenCalled();
});
