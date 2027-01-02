import { describe, expect, it } from "vitest";
import { firstPreviewRisk } from "../services/scenarioPreviewRisk";
import type { CanvasActor } from "../services/scenarioRoutes";
import { scenarioSimulation } from "../services/scenarioSimulation";
import type { TeamObject } from "../services/teamContracts";

const ego: CanvasActor = {
  id: "ego", kind: "ego", blueprint: "vehicle.tesla.model3", speed: 36, min: 5, max: 130,
  delay: 0, crossing: -1, path: [{ x: 0, y: 0 }, { x: 200, y: 0 }],
};
const vehicle = (x: number, y = 0, speed = 36): CanvasActor => ({
  ...ego, id: "npc", kind: "vehicle", speed, path: [{ x, y }, { x: x + 22, y }, { x: x + 200, y }],
});
const trigger = (time_s: number) => ({ type: "simulation_time", time_s });
const brake = {
  id: "brake", type: "lead_vehicle_brake", actor_ref: "npc",
  trigger: trigger(2), params: { deceleration_ms2: 5, target_speed_kmh: 0 },
};
const cut = {
  id: "merge", type: "vehicle_cut_in", actor_ref: "npc",
  trigger: trigger(2), params: { side: "left", cut_in_gap_m: 10, lane_change_duration_s: 2 },
};
const simulation = (actor: CanvasActor, events: TeamObject[], extra: TeamObject = {}) =>
  scenarioSimulation({ events, ...extra }, [ego, actor], [], [], [], 10);

describe("scripted NPC motion on the 2D timeline", () => {
  it("lets Ego brake behind a scripted leader when there is room to stop", () => {
    const npc = vehicle(20);
    const { motions } = simulation(npc, [brake]);
    const motion = motions.get("npc")!;
    expect(motion.positionAt(2)).toMatchObject({ x: 40, speed: 36 });
    expect(motion.positionAt(3)?.x).toBeCloseTo(47.5);
    expect(motion.positionAt(3)?.speed).toBeCloseTo(18);
    expect(motion.positionAt(10)?.x).toBeCloseTo(50);
    expect(motion.positionAt(10)?.speed).toBe(0);
    expect(motion.positionAt(1)).toMatchObject({ x: 30, speed: 36 });
    const risk = firstPreviewRisk([ego, npc], 10, { collision: true, ttc: false, ttcThresholdS: 1.5 }, motions);
    expect(risk).toBeNull();
    expect(motions.get("ego")!.positionAt(10)?.speed).toBe(0);
    expect(motions.get("ego")!.positionAt(10)?.x).toBeCloseTo(42.25);
  });

  it("respects a crossing vehicle's original delayed departure, then holds its lower target", () => {
    const npc = { ...vehicle(10), delay: 1, crossing: 0 };
    const crossing = { id: "go", type: "vehicle_crossing", actor_ref: "npc", trigger: trigger(1) };
    const action = { ...brake, params: { ...brake.params, target_speed_kmh: 18 } };
    const motion = simulation(npc, [crossing, action]).motions.get("npc")!;
    expect(motion.positionAt(0.5)?.speed).toBe(0);
    expect(motion.positionAt(2)?.x).toBeCloseTo(20);
    expect(motion.positionAt(7)?.x).toBeCloseTo(47.5);
    expect(motion.positionAt(7)?.speed).toBeCloseTo(18);
    const slow = simulation(vehicle(10, 0, 9), [action]).motions.get("npc")!;
    expect(slow.positionAt(7)?.speed).toBeCloseTo(9);
  });

  it.each([["left", -4], ["right", 4]] as const)("merges from the %s and continues along Ego's lane", (side, y) => {
    const result = simulation(vehicle(10, y), [{ ...cut, params: { ...cut.params, side } }]);
    expect(result.vehicleEventIssues.size).toBe(0);
    const motion = result.motions.get("npc")!;
    expect(motion.positionAt(1)).toMatchObject({ x: 20, y });
    expect(motion.positionAt(3)?.x).toBeCloseTo(40);
    expect(motion.positionAt(3)?.y).toBeCloseTo(y / 2);
    expect(motion.positionAt(4)?.x).toBeCloseTo(50);
    expect(motion.positionAt(4)?.y).toBeCloseTo(0);
    expect(motion.positionAt(7)?.x).toBeCloseTo(80);
    expect(motion.positionAt(7)?.speed).toBeCloseTo(36);
  });

  it("reports impossible cut-ins on the trigger frame instead of reversing or teleporting", () => {
    expect(simulation(vehicle(10, 4), [cut]).vehicleEventIssues.get("merge")).toBe("side");
    expect(simulation(vehicle(10, -4, 90), [cut]).vehicleEventIssues.get("merge")).toBe("ahead");
    const scripted = { actors: [{ id: "npc", behavior: "scripted", initial_speed_kmh: 90 }] };
    const held = simulation(vehicle(10, -4, 90), [cut], scripted);
    expect(held.vehicleEventIssues.size).toBe(0);
    expect(held.motions.get("npc")?.positionAt(2)?.x).toBeCloseTo(30);
  });

  it("honours the lead gap controller only before the trigger", () => {
    const hold = { ...brake, params: { ...brake.params, time_gap_s: 1 } };
    const motion = simulation(vehicle(50), [hold]).motions.get("npc")!;
    expect(motion.positionAt(1)?.speed).toBeCloseTo(25.2);
    expect(motion.positionAt(3)?.speed).toBeCloseTo(7.2);
    expect(motion.positionAt(5)?.speed).toBe(0);
  });

  it("resolves template parameters, distance triggers and after_event chains irrespective of declaration order", () => {
    const merge = { ...cut, trigger: { type: "ego_distance_to_location", location: { x: 30, y: 0 }, distance_m: 10 } };
    const stop = { ...brake, trigger: { type: "after_event", event_ref: "merge", delay_s: 2 },
      params: { deceleration_ms2: { $param: "decel" } } };
    const result = simulation(vehicle(10, -4), [stop, merge], { parameters: { decel: { value: 5 } } });
    const motion = result.motions.get("npc")!;
    expect(motion.positionAt(3)?.y).toBeCloseTo(-2);
    expect(motion.positionAt(5)?.speed).toBeCloseTo(18);
    expect(motion.positionAt(10)?.x).toBeCloseTo(60);
    expect(motion.positionAt(10)?.speed).toBe(0);
    expect(motion.segments.every(s => s.start < s.end && Number.isFinite(s.distance))).toBe(true);
  });

  it.each<TeamObject>([
    { type: "ego_distance_to_actor", actor_ref: "npc", distance_m: 10 },
    { type: "time_to_collision", actor_ref: "npc", ttc_s: 2 },
  ])("checks $type against the approach speed", trigger => {
    const motion = simulation(vehicle(20, 0, 18), [{ ...brake, trigger }]).motions.get("npc")!;
    expect(motion.positionAt(2)?.x).toBeCloseTo(30);
    expect(motion.positionAt(2.5)?.speed).toBeCloseTo(9);
    expect(motion.positionAt(4)?.speed).toBe(0);
  });
});
