import { describe, expect, it } from "vitest";
import { buildMotion, buildMotions, type MotionSignal } from "../services/scenarioMotion";
import { firstPreviewRisk } from "../services/scenarioPreviewRisk";
import type { CanvasActor } from "../services/scenarioRoutes";
import { trajectoryPosition } from "../services/teamTrajectoryPreview";

const ego: CanvasActor = {
  id: "ego", kind: "ego", blueprint: "vehicle.tesla.model3",
  path: [{ x: 0, y: 0 }, { x: 200, y: 0 }], speed: 36,
  delay: 0, crossing: -1, min: 5, max: 130,
};
const npc: CanvasActor = { ...ego, kind: "vehicle", id: "npc" };
const red: MotionSignal = { distance: 32.4, stateAt: time => time < 6 ? "red" : "green" };
const collisionOnly = { collision: true, ttc: false, ttcThresholdS: 2 };

describe("2D route timing", () => {
  it("matches the unedited cruise through turns, gradients, trigger and arrival", () => {
    const path = [
      { x: 1, y: 0, z: 2 }, { x: 4, y: 4, z: 3 }, { x: 4, y: 4, z: 3 }, { x: 4, y: 20, z: 7 },
    ];
    const motion = buildMotion({ ...npc, path, delay: 1 }, 12);
    expect(motion.arrival).toBeCloseTo(3.1);
    expect(motion.segments).toHaveLength(4);
    for (const time of [0, 1, 1.125, 1.5, 2.25, 3.1, 10]) {
      const position = motion.positionAt(time)!;
      const expected = trajectoryPosition(path, 36, time - 1)!;
      for (const key of ["x", "y", "z", "yaw"] as const) expect(position[key]).toBeCloseTo(expected[key]!);
      expect(position.speed).toBe(time < 1 || time >= 3.1 ? 0 : 36);
    }
  });

  it("replays a mid-step edit from its exact time with no shift while paused or rewound", () => {
    const first = { at: 2.013, speed: 72 };
    const second = { at: 3.147, speed: 18 };
    const baseline = buildMotion(ego, 20);
    const changed = buildMotion(ego, 20, [first]);
    const again = buildMotion(ego, 20, [second, first]);
    for (const time of [0, 1.4, first.at]) expect(changed.positionAt(time)).toEqual(baseline.positionAt(time));
    for (const time of [first.at, 3.14, second.at]) expect(again.positionAt(time)).toEqual(changed.positionAt(time));
    expect(changed.positionAt(first.at + 1)?.speed).toBeCloseTo(45);
    expect(changed.positionAt(first.at + 1)?.x).toBeCloseTo(first.at * 10 + 11.25);
    expect(changed.positionAt(first.at + 5)?.speed).toBeCloseTo(72);
    expect(again.positionAt(second.at + 1)?.speed).toBeLessThan(again.positionAt(second.at)!.speed);
    expect(again.positionAt(10)?.speed).toBeCloseTo(18);
  });

  it("allows a stop, a new target while stationary and a delayed pedestrian in m/s", () => {
    const car = buildMotion(npc, 60, [{ at: 2, speed: 0 }, { at: 8, speed: 18 }]);
    expect(car.positionAt(6)?.speed).toBe(0);
    expect(car.positionAt(6)).toEqual(car.positionAt(8));
    expect(car.positionAt(9)?.speed).toBeCloseTo(9);
    expect(car.positionAt(11)?.speed).toBeCloseTo(18);
    const walker = buildMotion({ ...npc, kind: "pedestrian", speed: 1, delay: 3 }, 15,
      [{ at: 2, speed: 2 }, { at: 4, speed: 3 }], [{ ...red, distance: 1 }]);
    expect(walker.positionAt(2.9)).toMatchObject({ distance: 0, speed: 0 });
    expect(walker.positionAt(4)).toMatchObject({ distance: 2, speed: 2 });
    expect(walker.positionAt(6)?.speed).toBeCloseTo(3);
  });

  it("handles repeated fractional edits during braking and clamps malformed playback durations", () => {
    const changes = [
      { at: 2.51732, speed: 50 }, { at: 2.51732, speed: 12 },
      { at: 2.517320000000001, speed: 18 }, { at: 3.001, speed: 0 },
    ];
    const motion = buildMotion(ego, Infinity, changes, [red]);
    expect(motion.segments.at(-1)?.end).toBe(3600);
    expect(motion.segments.every(s => s.end > s.start && Number.isFinite(s.distance))).toBe(true);
    expect(motion.positionAt(2.51732)).toEqual(buildMotion(ego, 5, [], [red]).positionAt(2.51732));
    expect(motion.positionAt(3600)?.speed).toBe(0);
    expect(buildMotion(ego, 0).positionAt(0)).toMatchObject({ x: 0, distance: 0 });
  });

  it("projects a ramp across several edges without jumping at an exact vertex", () => {
    const path = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 5 }, { x: 20, y: 5 }];
    const motion = buildMotion({ ...ego, path }, 5, [{ at: 1, speed: 72 }]);
    expect(motion.positionAt(1)).toMatchObject({ x: 10, y: 0, yaw: 90 });
    expect(motion.positionAt(1.25)?.x).toBeCloseTo(10);
    expect(motion.positionAt(1.25)?.y).toBeCloseTo(2.578125);
    expect(motion.positionAt(2)?.x).toBeCloseTo(16.25);
    expect(motion.positionAt(2)?.y).toBeCloseTo(5);
    expect(motion.positionAt(5)).toMatchObject({ x: 20, y: 5, speed: 0 });
  });

  it("does not move an actor with no destination or draw an unresolved route", () => {
    expect(buildMotion({ ...npc, path: [npc.path[0]] }, 10).positionAt(5)).toMatchObject({ speed: 0, x: 0 });
    expect(buildMotion({ ...npc, path: [] }, 10).positionAt(5)).toBeNull();
  });
});

describe("traffic light response", () => {
  it.each([ego, npc])("brakes $kind before the line, holds and resumes toward the latest target", actor => {
    const motion = buildMotion(actor, 40, [{ at: 5.3, speed: 18 }], [red]);
    expect(motion.positionAt(2.5)!.speed).toBeGreaterThan(0);
    expect(motion.positionAt(2.5)!.speed).toBeLessThan(36);
    expect(motion.positionAt(5)?.x).toBeCloseTo(30, 6);
    expect(motion.positionAt(5)?.speed).toBe(0);
    expect(motion.positionAt(5)).toEqual(motion.positionAt(6));
    expect(motion.positionAt(7)?.speed).toBeCloseTo(9);
    expect(motion.positionAt(10)?.speed).toBeCloseTo(18);
  });

  it("uses BehaviorAgent's red check for ego and Traffic Manager's non-green check for NPCs", () => {
    const yellow = { ...red, stateAt: () => "yellow" };
    expect(buildMotion(ego, 10, [], [yellow]).positionAt(5)?.x).toBeCloseTo(50);
    expect(buildMotion(npc, 10, [], [yellow]).positionAt(5)?.x).toBeCloseTo(30);
  });

  it("holds a vehicle starting just behind a red line and permits it to move on green", () => {
    const motion = buildMotion({ ...npc, speed: 0 }, 10, [{ at: 2.51732, speed: 36 }],
      [{ ...red, distance: 2.401 }]);
    expect(motion.positionAt(5)).toMatchObject({ x: 0, speed: 0 });
    expect(motion.positionAt(7)?.speed).toBeCloseTo(9);
  });

  it("never pulls a vehicle back after the front has crossed, and responds to the next light", () => {
    const passed = { distance: 30, stateAt: (time: number) => time < 2.9 ? "green" : "red" };
    const next = { distance: 66, stateAt: () => "red" };
    const motion = buildMotion(npc, 20, [], [next, passed]);
    expect(motion.positionAt(4)?.x).toBeCloseTo(40);
    expect(motion.positionAt(11)?.x).toBeCloseTo(63.6);
  });

  it("queues by physical approach order on one lane and leaves the neighbouring lane clear", () => {
    const lead = { ...npc, path: [{ x: 10, y: 0 }, { x: 200, y: 0 }] };
    const adjacent = { ...npc, id: "adjacent", path: [{ x: 0, y: 4 }, { x: 200, y: 4 }] };
    const actors = [ego, adjacent, lead];
    const lane = {};
    const motions = buildMotions(actors, 10, () => [], actor => [
      { ...red, distance: red.distance - actor.path[0].x, lane: actor === adjacent ? {} : lane },
    ]);
    expect(motions.get("adjacent")?.positionAt(5)?.x).toBeCloseTo(30);
    expect(motions.get("npc")?.positionAt(5)?.x).toBeCloseTo(30);
    expect(motions.get("ego")?.positionAt(5)?.x).toBeCloseTo(20.2);
    expect(firstPreviewRisk(actors, 10, { ...collisionOnly, ttc: true }, motions)).toBeNull();
  });

  it("uses the edited, light-controlled motion for swept risk and its marker", () => {
    const stationary = { ...npc, speed: 0, path: [{ x: 45, y: 0 }] };
    const actors = [ego, stationary];
    const motions = buildMotions(actors, 15, a => a === ego ? [{ at: 6.2, speed: 18 }] : [],
      a => a === ego ? [red] : []);
    expect(firstPreviewRisk(actors, 6, collisionOnly)).toMatchObject({ kind: "collision" });
    expect(firstPreviewRisk(actors, 6, collisionOnly, motions)).toBeNull();
    const risk = firstPreviewRisk(actors, 15, collisionOnly, motions);
    expect(risk?.kind).toBe("collision");
    expect(risk!.at).toBeCloseTo(9.04, 4);
    expect(motions.get("ego")?.positionAt(risk!.at)?.x).toBeCloseTo(40.2, 3);
  });
});
