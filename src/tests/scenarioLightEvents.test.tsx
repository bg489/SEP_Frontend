import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ScenarioTrafficLights } from "../components/ScenarioTrafficLights";
import { lightEventPlan, setLightEvent } from "../services/scenarioLightEvents";
import { changeLight, signalProgram, type Lamp } from "../services/scenarioPlayback";
import { canvasActors } from "../services/scenarioRoutes";
import type { TrafficSignal } from "../services/scenarioSignals";
import { scenarioSimulation } from "../services/scenarioSimulation";
import type { TeamObject } from "../services/teamContracts";

function pole(id: string, x: number): TrafficSignal {
  const lane = { x, y: 0, z: 0, yaw: 0, width: 3.5 };
  return { ...lane, id, groupId: id, phase: 0, phaseCount: 2, lanes: [lane] };
}

const a = pole("a", 32), b = pole("b", 104);
const signals = [a, b];
const content: TeamObject = {
  route: { start: { x: 0, y: 0 }, goal: { x: 200, y: 0 } },
  execution: { timeout_s: 20 }, ego_vehicle: { target_speed_kmh: 36 },
};
const preview = (input: TeamObject) => scenarioSimulation(input, canvasActors(input, []), [], [], signals, 20);
const set = (input: TeamObject, pole: TrafficSignal, time: number, color: Lamp, seconds?: number) =>
  setLightEvent(input, signals, pole, preview(input), time, color, seconds);

describe("CARLA traffic light events", () => {
  it("writes the API shape, updates one command in place and retains other events and legacy edits", () => {
    const older = changeLight(content, signals, b, 1, "yellow", 4);
    const previous = changeLight(older, signals, a, 0, "red", 300);
    const original = { id: "light_1", type: "vehicle_cut_in" };
    const edit = set({ ...previous, events: [original] }, a, 0, "yellow", 12);
    expect(set(edit, a, 0, "red")).toMatchObject({
      events: [original, {
        id: "light_2", type: "traffic_light_override",
        trigger: { type: "ego_distance_to_location", location: { x: 32, y: 0, z: 0 }, distance_m: 32.5 },
        params: { state: "red", target: "next_on_route", duration_s: 12 },
      }],
      extensions: { canvasPlayback: { lights: [{ id: "b", at: 1, color: "yellow", seconds: 4 }] } },
    });
  });

  it("rejects off-route, expired, invalid and excess commands but still edits at capacity", () => {
    for (const seconds of [0, -1, 121, NaN]) {
      expect(set(content, a, 0, "red", seconds)).toBe(content);
    }
    expect(set(content, b, 0, "red", 10)).toBe(content);
    expect(set(content, a, 12, "red", 10)).toBe(content);
    expect(set(content, a, 20, "red", 10)).toBe(content);
    const many = { ...content, events: Array.from({ length: 19 }, (_, i) => ({ id: "evt_" + i })) };
    const full = set(many, a, 0, "yellow", 1);
    expect(lightEventPlan(full, "a", preview(full), 1, false).issue).toContain("20");
    expect(set(full, a, 1, "red", 2)).toBe(full);
    expect(set(full, a, 0, "red", 120).events).toHaveLength(20);
  });

  it("keeps a paused Ego at the first light, then releases it on green and restores overlapping overrides", () => {
    const red = set(content, a, 0, "red", 18);
    const green = set(red, a, 8, "green", 4);
    expect(green.events).toMatchObject([{}, { trigger: { type: "after_event", event_ref: "light_1", delay_s: 8 } }]);
    const sim = preview(JSON.parse(JSON.stringify(green)));
    expect(sim.stateAt(a, 7)).toEqual({ color: "red", seconds: 11 });
    expect(sim.motions.get("ego")!.positionAt(7)!.speed).toBe(0);
    expect(sim.stateAt(a, 8)).toEqual({ color: "green", seconds: 4 });
    expect(sim.motions.get("ego")!.positionAt(11)!.speed).toBeGreaterThan(0);
    expect(sim.stateAt(b, 8)).toEqual(signalProgram({}, signals)(b, 8));
    expect(sim.stateAt(a, 12)).toEqual({ color: "red", seconds: 6 });
    expect(sim.stateAt(a, 18)).toEqual(signalProgram({}, signals)(a, 0));
  });

  it("resolves a later event to the next approach after Ego crosses the first", () => {
    const event = set(content, b, 5, "yellow", 3);
    expect(preview(event).stateAt(b, 5)).toEqual({ color: "yellow", seconds: 3 });
    expect(preview(event).stateAt(a, 5)).toEqual({ color: "green", seconds: 5 });
  });

  it("preserves distance-based templates and their parameters", () => {
    const event = {
      id: "light", type: "traffic_light_override",
      trigger: { type: "ego_distance_to_location", location: { x: 30, y: 0 }, distance_m: 20 },
      params: { state: "red", duration_s: { $param: "hold" } },
    };
    const template = { ...content, parameters: { hold: { value: 12 } }, events: [event] };
    const edited = set(template, a, 5, "green", 4);
    expect((edited.events as TeamObject[])[0]).toEqual(event);
    expect(preview(edited).stateAt(a, 1.05)).toEqual({ color: "red", seconds: 12 });
    expect(preview(edited).stateAt(a, 5)).toEqual({ color: "green", seconds: 4 });
  });

  it("uses the lane rather than the physical pole and follows Ego when its speed changes", () => {
    const road = [a, { ...b, x: 121, y: 4 }];
    const simulate = (input: TeamObject) => scenarioSimulation(input, canvasActors(input, []), [], [], road, 20);
    const green = setLightEvent(content, road, a, simulate(content), 0, "green", 60);
    const red = setLightEvent(green, road, road[1], simulate(green), 5.031, "red", 10);
    const saved = JSON.parse(JSON.stringify(red));
    expect(saved.events[1].trigger).toEqual({
      type: "ego_distance_to_location", location: { x: 104, y: 0, z: 0 }, distance_m: 54,
    });
    const edited = setLightEvent(saved, road, road[1], simulate(saved), 5.031, "red", 15);
    expect(edited.events).toMatchObject([{}, { id: "light_2", trigger: saved.events[1].trigger, params: { duration_s: 15 } }]);
    const slow = simulate({ ...edited, ego_vehicle: { target_speed_kmh: 18 } });
    expect(slow.lightTriggers.get("light_2")).toMatchObject({ id: "b", at: 10 });
    expect(slow.stateAt(a, 5)).toEqual({ color: "green", seconds: 55 });
    expect(slow.stateAt(b, 10)).toEqual({ color: "red", seconds: 15 });
  });

  it("does not issue a second command while the first stop line is still within the worker's route sampling interval", () => {
    expect(set(content, b, 3.25, "red", 5)).toBe(content);
  });

  it("rejects a radius that would already have fired on the way out of a loop", () => {
    const loop = { ...content, route: { start: { x: 24, y: 0 }, waypoints: [
      { x: 24, y: 15 }, { x: 0, y: 15 }, { x: 0, y: 0 },
    ], goal: { x: 60, y: 0 } } };
    // At 6 s Ego is 26 m from a, but it started only 8 m from that line.
    expect(set(loop, a, 6, "red", 10)).toBe(loop);
    const close = set(loop, a, 8, "red", 10);
    expect(close.events).toMatchObject([{ trigger: { distance_m: expect.closeTo(6, 2) } }]);
    expect(preview(close).lightTriggers.get("light_1")).toMatchObject({ id: "a", at: 8 });
  });

  it("keeps a delayed green relative to the approach and updates it in place between preview ticks", () => {
    const red = set(content, a, 0.5, "red", 18);
    const green = set(red, a, 8.073, "green", 4);
    const edited = set(green, a, 8.073, "green", 7);
    expect(edited.events).toMatchObject([{}, {
      trigger: { type: "after_event", event_ref: "light_1", delay_s: 7.55 }, params: { duration_s: 7 },
    }]);
    const slow = preview({ ...edited, ego_vehicle: { target_speed_kmh: 18 } });
    expect(slow.lightTriggers.get("light_2")?.at).toBeCloseTo(8.55);
    expect(slow.stateAt(a, 8.1).color).toBe("red");
    expect(slow.stateAt(a, 8.6).color).toBe("green");
  });

  it("creates a distance event through the map and explains why the other pole is disabled", () => {
    const onChange = vi.fn();
    const props = {
      signals, stateAt: signalProgram(content, signals), time: 1.25, vi: false, width: 500, height: 350,
      metresToPixels: 1, screenPoint: () => ({ x: 150, y: 150 }), onSelect: vi.fn(),
      editor: { content, preview: preview(content), onChange },
    };
    const { rerender } = render(<ScenarioTrafficLights {...props} focus="b" />);
    let group = within(screen.getByRole("group", { name: "Traffic light b" }));
    expect(group.getByRole("button", { name: "Green" })).toBeDisabled();
    expect(group.getByText(/CARLA can only/)).toHaveTextContent("#a");
    rerender(<ScenarioTrafficLights {...props} focus="a" />);
    group = within(screen.getByRole("group", { name: "Traffic light a" }));
    fireEvent.click(group.getByRole("button", { name: "Red" }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({
      events: [{
        id: "light_1", type: "traffic_light_override",
        trigger: { type: "ego_distance_to_location", location: { x: 32, y: 0, z: 0 }, distance_m: 19.5 },
        params: { target: "next_on_route", state: "red", duration_s: 17 },
      }],
    }));
  });
});
