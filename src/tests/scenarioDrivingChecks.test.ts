import { describe, expect, it } from "vitest";
import { changeLight } from "../services/scenarioPlayback";
import { scriptedMotion } from "../services/scenarioMotion";
import { editorPlaybackRisks, firstSimulationRisk, playbackPauses } from "../services/scenarioPreviewRisk";
import { freezingTimerAt, type FreezingPeriod } from "../services/scenarioDrivingChecks";
import type { CanvasActor } from "../services/scenarioRoutes";
import { scenarioSignals, type TrafficSignal } from "../services/scenarioSignals";
import { scenarioSimulation } from "../services/scenarioSimulation";
import type { PreviewRules } from "../services/scenarioPreviewRisk";
import { scenarioOracle } from "../services/teamScenarioOracle";
import { createVersion, newDraft, ruleIds } from "../services/flow5Oracles";
import { previewPredictions } from "../services/flow3Preview";
import type { TeamObject } from "../services/teamContracts";
import { loadScenarioRoads } from "../services/loadScenarioRoads";
import { SolidMarkings } from "../services/scenarioLaneMarkings";

const ego: CanvasActor = {
  id: "ego", kind: "ego", blueprint: "vehicle.tesla.model3", speed: 36, min: 5, max: 130,
  delay: 0, crossing: -1, path: [{ x: 0, y: 0, z: 0 }, { x: 100, y: 0, z: 0 }],
};
const lane = { x: 32.4, y: 0, z: 0, yaw: 0, width: 3.5 };
const pole: TrafficSignal = { ...lane, id: "test", groupId: "g", phase: 0, phaseCount: 2, lanes: [lane] };
const rules: PreviewRules = {
  collision: true, ttc: true, laneInvasion: true, redLight: true, routeIncomplete: true, freezing: true,
  ttcThresholdS: 2, freezingMaxStillS: 10, routeGoalToleranceM: 5,
};
const late = changeLight({}, [pole], pole, 2.85, "red", 15);
const stationary = { ...ego, speed: 0 };
const noContact = { ...rules, ttc: false, collision: false };
const oncoming: CanvasActor = {
  ...ego, kind: "vehicle", id: "npc", path: [{ x: 45, y: 0 }, { x: -100, y: 0 }],
};
function risk(content: TeamObject, duration = 25, signals: TrafficSignal[] = [], actors = [ego], checks = rules) {
  const simulation = scenarioSimulation(content, actors, [], [], signals, duration);
  return firstSimulationRisk(actors, duration, checks, simulation);
}

describe("editor Oracle timeline", () => {
  it("keeps later violations after a TTC warning and checks the route only at timeout", () => {
    const marks = new SolidMarkings([[[40, -5, 0], [40, 5, 0]]]);
    const actors = [ego, oncoming];
    const simulation = scenarioSimulation({}, actors, [], [], [], 6);
    const events = editorPlaybackRisks(actors, 6, rules, simulation, marks);
    expect(events.map(event => event.kind)).toEqual(["ttc", "collision", "lane_invasion", "route_incomplete"]);
    expect(events.at(-1)?.at).toBe(6);
    expect(editorPlaybackRisks(actors, 6, { ...rules, laneInvasion: false, routeIncomplete: false }, simulation, marks)
      .map(event => event.kind)).toEqual(["ttc", "collision"]);
  });

  it("respects the goal radius and avoids a route violation on an incomplete drawing", () => {
    const simulation = scenarioSimulation({}, [ego], [], [], [], 9);
    expect(editorPlaybackRisks([ego], 9, { ...rules, routeGoalToleranceM: 10 }, simulation)).toEqual([]);
    expect(editorPlaybackRisks([ego], 9, { ...rules, routeGoalToleranceM: 9 }, simulation))
      .toEqual([{ kind: "route_incomplete", at: 9, actorId: "ego" }]);
    expect(editorPlaybackRisks([{ ...ego, path: [ego.path[0]] }], 9, rules, simulation)).toEqual([]);
  });
});

describe("lane-invasion preview", () => {
  it("keeps the car within its lane through overlapping samples and the Town 3 roundabout exit", async () => {
    const planner = await loadScenarioRoads("Town03");
    const start = { x: -2.648, y: -50.371, z: 0.275 };
    const goal = { x: 44.424, y: 7.184, z: 0.275 };
    const path = planner.playbackPath(start, planner.trace([start, goal])!);
    const actors = [{ ...ego, path }];
    const simulation = scenarioSimulation({}, actors, [], [], scenarioSignals("Town03"), 25);
    expect(firstSimulationRisk(actors, 25, rules, simulation, planner.markings)).toBeNull();
  });

  it("detects a bus overhang across the solid marking on the Town 10 bend, but allows a shorter car", async () => {
    const planner = await loadScenarioRoads("Town10HD");
    const start = { index: 9, x: -114.589, y: 70.06, z: 0.6 };
    const goal = { index: 14, x: -56.866, y: 140.536, z: 0.6 };
    const path = planner.playbackPath(start, planner.trace([start, goal])!);
    const actor = { ...ego, path, blueprint: "vehicle.mitsubishi.fusorosa" };
    const evaluate = (vehicle: CanvasActor, checks = rules) => {
      const simulation = scenarioSimulation({}, [vehicle], [], [], scenarioSignals("Town10HD"), 60);
      return firstSimulationRisk([vehicle], 60, checks, simulation, planner.markings);
    };
    const hit = evaluate(actor);
    expect(hit).toMatchObject({ kind: "lane_invasion", actorId: "ego", at: 5.75 });
    expect(evaluate(actor, { ...rules, laneInvasion: false })).toBeNull();
    expect(evaluate({ ...ego, path })).toBeNull();
  });

  it("sweeps the ego corners and excludes markings above or outside the crossing", () => {
    const marks = new SolidMarkings([[[16, 0, 0], [16, 2, 0]]]);
    const from = { x: 13, y: 0, z: 0, yaw: 0 }, to = { ...from, x: 15 };
    expect(marks.crossing(from, to, 2, 1)?.point).toMatchObject({ x: 16, y: 1 });
    expect(marks.crossing({ ...from, z: 5 }, { ...to, z: 5 }, 2, 1)).toBeNull();
    expect(marks.crossing({ ...from, y: 4 }, { ...to, y: 4 }, 2, 1)).toBeNull();
  });

  it("respects warmup and does not displace an earlier collision", () => {
    const marks = new SolidMarkings([[[40, -5, 0], [40, 5, 0]]]);
    const early = scenarioSimulation({ execution: { warmup_s: 5 } }, [ego], [], [], [], 10);
    expect(firstSimulationRisk([ego], 10, rules, early, marks)).toBeNull();
    const actors = [ego, oncoming];
    const simulation = scenarioSimulation({}, actors, [], [], [], 10);
    expect(firstSimulationRisk(actors, 10, { ...rules, ttc: false }, simulation, marks)?.kind).toBe("collision");
  });
});

describe("CARLA traffic-light preview", () => {
  it("tracks Town03 signal 2020 from the first moving frame even if the bumper crosses before 2 s", async () => {
    const planner = await loadScenarioRoads("Town03");
    const route = [
      { index: 46, x: 9.185, y: -101.743, z: 0.275, yaw: -88.586 },
      { index: 238, x: 6.64, y: -156.769, z: 0.275, yaw: -88.586 },
      { index: 94, x: 42.847, y: -193.132, z: 0.275, yaw: 1.44 },
    ];
    const path = planner.playbackPath(route[0], planner.trace(route)!);
    const actors = [{ ...ego, speed: 60, path }];
    const override = (time_s: number, state: string, duration_s: number) => ({
      type: "traffic_light_override", trigger: { type: "simulation_time", time_s },
      params: { target: "next_on_route", state, duration_s },
    });
    const events = [override(0, "green", 10), override(0.874, "red", 47)];
    const simulation = scenarioSimulation({ events }, actors, [], [], scenarioSignals("Town03"), 15);
    const stop = simulation.stops.get("ego")![0];
    expect(stop.signal.id).toBe("2020");
    expect(simulation.stateAt(stop.signal, 0.8).color).toBe("green");
    expect(simulation.stateAt(stop.signal, 0.9).color).toBe("red");
    const motion = simulation.motions.get("ego")!;
    const front = (at: number) => motion.positionAt(at)!.distance + motion.segments[0].size[0];
    expect(front(1.4)).toBeLessThan(stop.distance);
    expect(front(1.45)).toBeGreaterThan(stop.distance);
    expect(firstSimulationRisk(actors, 2, rules, simulation, planner.markings)).toBeNull();
    expect(firstSimulationRisk(actors, 15, rules, simulation, planner.markings))
      .toMatchObject({ kind: "red_light", at: 2.1, stop: { signal: { id: "2020" } } });
    expect(firstSimulationRisk(actors, 15, { ...rules, redLight: false }, simulation, planner.markings)).toBeNull();
  });

  it("requires a red crossing and continued motion, even without any NPC", () => {
    expect(risk(late, 3.5, [pole])).toBeNull();
    const result = risk(late, 10, [pole]);
    expect(result).toMatchObject({ kind: "red_light", stop: { signal: { id: pole.id } } });
    expect(result!.at).toBeGreaterThan(3.8);
    expect(risk(late, 10, [pole], [ego], { ...rules, redLight: false })).toBeNull();
  });

  it("exempts a long red wait even when checking freezing independently", () => {
    const red = changeLight({}, [pole], pole, 0, "red", 90);
    expect(risk(red, 30, [pole])).toBeNull();
    expect(risk(red, 30, [pole], [ego], { ...rules, redLight: false })).toBeNull();
    const onLine = { ...pole, lanes: [{ ...lane, x: 0 }] };
    expect(risk(red, 30, [onLine])).toBeNull();
  });

  it("exempts the next controlling red up to 30 m along the route before reaching the trigger", () => {
    const red = changeLight({}, [pole], pole, 0, "red", 90);
    const checks = { ...rules, redLight: false };
    const stopped = [{ ...ego, speed: 0 }];
    const light = { ...pole, lanes: [{ ...lane, x: 30 }] };
    expect(risk(red, 30, [light], stopped, checks)).toBeNull();
    const closer = { ...pole, id: "green", groupId: "other", lanes: [{ ...lane, x: 10 }] };
    const green = changeLight(red, [closer], closer, 0, "green", 90);
    expect(risk(green, 30, [light, closer], stopped, checks)).toMatchObject({ kind: "freezing" });
  });

  it.each([{ ...lane, x: 30.01 }, { ...lane, x: 2.4, y: 3.5 }])("keeps counting a stop unrelated to the red signal at %o", line => {
    const red = changeLight({}, [pole], pole, 0, "red", 90);
    expect(risk(red, 30, [{ ...pole, lanes: [line] }], [{ ...ego, speed: 0 }]))
      .toMatchObject({ kind: "freezing" });
  });

  it("ignores a change after crossing or green before confirmation", () => {
    expect(risk(changeLight({}, [pole], pole, 3.05, "red", 90), 10, [pole])).toBeNull();
    expect(risk(changeLight(late, [pole], pole, 3.5, "green"), 10, [pole])).toBeNull();
    expect(risk(changeLight({}, [pole], pole, 2.8, "yellow", 4), 10, [pole])).toBeNull();
  });

  it("counts a standstill beyond a passed red light even while the crossing is unconfirmed", () => {
    const red = changeLight({}, [pole], pole, 2.65, "red", 90);
    const simulation = scenarioSimulation(red, [ego], [], [], [pole], 25);
    // Stop at 34 m, beyond the line but short of the 8 m confirmation distance.
    const motion = scriptedMotion(ego, 25, t => t < 3.4 ? { speed: 10, end: 3.4 } : { speed: 0, end: 25 });
    const motions = new Map([[ego.id, motion]]);
    for (const redLight of [true, false]) {
      expect(firstSimulationRisk([ego], 25, { ...rules, redLight }, { ...simulation, motions }))
        .toMatchObject({ kind: "freezing" });
    }
  });

  it.each([{ yaw: 180 }, { y: 3.5 }, { z: 6 }])("ignores a signal on another approach or deck %o", offset => {
    expect(risk(late, 15, [{ ...pole, lanes: [{ ...lane, ...offset }] }])).toBeNull();
  });

  it("stops at an earlier collision or TTC even when a red violation is predicted", () => {
    expect(risk(late, 10, [pole], [ego, oncoming])).toMatchObject({ kind: "ttc" });
    expect(risk(late, 10, [pole], [ego, oncoming], { ...rules, ttc: false })).toMatchObject({ kind: "collision" });
  });
});

describe("Ego approaching a queue", () => {
  const parked = (id: string, x: number, y = 0, z = 0): CanvasActor => ({
    ...stationary, kind: "vehicle", id, path: [{ x, y, z, yaw: 0 }],
  });

  it("brakes for the nearest stopped car on its lane, independent of the Oracle checks", () => {
    const actors = [ego, parked("far", 45), parked("behind", -9), parked("adjacent", 14, 3.5),
      parked("bridge", 16, 0, 6), parked("near", 30)];
    const simulation = scenarioSimulation({}, actors, [], [], [], 30);
    const stopped = simulation.motions.get("ego")!.positionAt(6)!;
    expect(stopped.speed).toBe(0);
    // At 36 km/h the first tick inside detection range is at x=16.
    expect(stopped.x).toBeCloseTo(16 + 10 ** 2 / (2 * 8));
    const checks = { ...rules, ttc: false, freezingMaxStillS: 20 };
    expect(firstSimulationRisk(actors, 30, checks, simulation)).toMatchObject({ kind: "freezing", stillFor: 20.05 });
    expect(firstSimulationRisk(actors, 30, { ...checks, freezing: false }, simulation)).toBeNull();
    const events = editorPlaybackRisks(actors, 30, { ...checks, ttc: true, routeIncomplete: false }, simulation);
    expect(events.map(event => event.kind)).toEqual(["ttc", "freezing"]);
    expect(playbackPauses(events, simulation.motions)).toEqual([events[1]]);
    const unrelated = [{ kind: "ttc" as const, at: events[0].at, actorId: "adjacent" }, events[1]];
    expect(playbackPauses(unrelated, simulation.motions)).toEqual(unrelated);
  });

  it("releases Ego when the lead car starts moving and resets the freezing clock", () => {
    const lead = { ...parked("delayed", 22), delay: 6, speed: 36, path: [{ x: 22, y: 0 }, { x: 180, y: 0 }] };
    const actors = [ego, lead];
    const simulation = scenarioSimulation({}, actors, [], [], [], 10);
    const motion = simulation.motions.get("ego")!;
    expect(motion.positionAt(5)!.speed).toBe(0);
    expect(motion.positionAt(8)!.speed).toBeGreaterThan(0);
    const periods: FreezingPeriod[] = [];
    editorPlaybackRisks(actors, 10, rules, simulation, undefined, periods);
    expect(freezingTimerAt(periods, 5)).toBeDefined();
    expect(freezingTimerAt(periods, 8)).toBeUndefined();
  });

  it("keeps an unavoidable rear-end collision when there is too little braking distance", () => {
    expect(risk({}, 8, [], [ego, parked("too-close", 7.82)], { ...rules, ttc: false }))
      .toMatchObject({ kind: "collision" });
  });

  it("distinguishes impact from a safe stop when only Ego speed changes", () => {
    const lead = parked("lead", 56);
    const checks = { ...rules, ttc: false, routeIncomplete: false, freezingMaxStillS: 20 };
    const run = (speed: number) => {
      const actors = [{ ...ego, speed }, lead];
      const sim = scenarioSimulation({}, actors, [], [], [], 32);
      const periods: FreezingPeriod[] = [];
      const events = editorPlaybackRisks(actors, 32, checks, sim, undefined, periods);
      return { motion: sim.motions.get("ego")!, events, periods };
    };
    const fast = run(95);
    expect(fast.motion.positionAt(0.5)?.speed).toBeCloseTo(95);
    expect(fast.motion.positionAt(1)?.speed).toBeLessThan(95);
    expect(fast.events).toMatchObject([{ kind: "collision", actorId: "lead" }]);
    expect(fast.periods).toEqual([]);
    const slow = run(30);
    expect(slow.events).toMatchObject([{ kind: "freezing", stillFor: 20.05 }]);
    expect(slow.motion.positionAt(10)!.x).toBeLessThan(56 - 4.8);
  });
});

describe("vehicle freezing preview", () => {
  it("counts from the first eligible tick, resets on red and rewinds across short stops", () => {
    const light = { ...pole, lanes: [{ ...lane, x: 2.4 }] };
    const red = changeLight({}, [light], light, 3, "red", 90);
    const input = changeLight(red, [light], light, 4, "green", 15);
    const simulation = scenarioSimulation(input, [stationary], [], [], [light], 8);
    const periods: FreezingPeriod[] = [];
    const events = editorPlaybackRisks([stationary], 8, { ...rules, freezingMaxStillS: 3 }, simulation, undefined, periods);
    expect(freezingTimerAt(periods, 1.99)).toBeUndefined();
    expect(freezingTimerAt(periods, 2)).toEqual({ since: 2, seconds: 0 });
    expect(freezingTimerAt(periods, 3)).toBeUndefined();
    expect(freezingTimerAt(periods, 4.07)).toEqual({ since: 4, seconds: 0.05 });
    expect(freezingTimerAt(periods, 7)).toEqual({ since: 4, seconds: 3 });
    expect(freezingTimerAt(periods, 7.05)).toBeUndefined();
    expect(events[0]).toMatchObject({ kind: "freezing", at: 7.05 });
    expect(freezingTimerAt(periods, 2.99)).toEqual({ since: 2, seconds: 0.95 });
  });

  it("tracks short stops even behind a stopped NPC and skips disabled timers", () => {
    const blocker: CanvasActor = { ...ego, id: "npc", kind: "vehicle", speed: 0, path: [{ x: 10, y: 0 }] };
    const timer = (actors: CanvasActor[], enabled = true) => {
      const periods: FreezingPeriod[] = [];
      const simulation = scenarioSimulation({}, actors, [], [], [], 5);
      editorPlaybackRisks(actors, 5, { ...rules, freezing: enabled }, simulation, undefined, periods);
      return periods;
    };
    expect(freezingTimerAt(timer([stationary]), 5)).toEqual({ since: 2, seconds: 3 });
    expect(freezingTimerAt(timer([stationary, blocker]), 5)).toEqual({ since: 2, seconds: 3 });
    expect(timer([stationary, blocker], false)).toEqual([]);
    expect(timer([stationary], false)).toEqual([]);
    expect(timer([ego])).toEqual([]);
  });

  it("counts continuous time strictly above the configured limit after warmup", () => {
    const input = { execution: { warmup_s: 5 } };
    const checks = { ...rules, freezingMaxStillS: 3 };
    expect(risk(input, 8, [], [stationary], checks)).toBeNull();
    expect(risk(input, 9, [], [stationary], checks)).toMatchObject({ kind: "freezing", at: 8.05 });
    expect(risk(input, 25, [], [stationary], { ...rules, freezing: false })).toBeNull();
  });

  it("resets on movement and ignores completed routes and stops inside the goal radius", () => {
    expect(risk({}, 25, [], [{ ...ego, delay: 9 }])).toBeNull();
    expect(risk({})).toBeNull();
    const nearGoal = { ...stationary, path: [ego.path[0], { x: 4, y: 0 }] };
    expect(risk({}, 25, [], [nearGoal])).toBeNull();
    expect(risk({}, 25, [], [nearGoal], { ...rules, routeGoalToleranceM: 1 }))
      .toMatchObject({ kind: "freezing" });
  });

  it("counts the initial stationary tick and never flags equality at a fractional limit", () => {
    const stopped = { ...ego, speed: 0 };
    const checks = { ...rules, freezingMaxStillS: 0.3 };
    expect(risk({ execution: { warmup_s: 0 } }, 0.35, [], [stopped], checks))
      .toMatchObject({ kind: "freezing", at: 0.35, stillFor: 0.35 });
    const input = { execution: { warmup_s: 4.05 } };
    expect(risk(input, 4.35, [], [stopped], checks)).toBeNull();
    expect(risk(input, 4.4, [], [stopped], checks))
      .toMatchObject({ kind: "freezing", at: 4.4, stillFor: 0.35 });
  });

  it("keeps counting when the lead vehicle pulls away while Ego stays stopped", () => {
    const blocker: CanvasActor = { ...ego, id: "npc", kind: "vehicle", speed: 0, path: [{ x: 9, y: 0 }, ego.path[1]] };
    const checks = { ...noContact, freezingMaxStillS: 3 };
    const departing = { ...blocker, delay: 4, speed: 36 };
    expect(risk({}, 5, [], [stationary, departing], checks)).toBeNull();
    expect(risk({}, 5.05, [], [stationary, departing], checks))
      .toMatchObject({ kind: "freezing", at: 5.05, stillFor: 3.05 });
  });

  it.each(["vehicle", "bicycle"] as const)("detects freezing even with a stationary %s ahead", kind => {
    const blocker: CanvasActor = { ...stationary, id: "npc", kind, path: [{ x: 7.82, y: 0 }] };
    const actors = [stationary, blocker];
    const input = { execution: { warmup_s: 0 } };
    const checks = { ...rules, freezingMaxStillS: 20 };
    expect(risk(input, 20, [], actors, checks)).toBeNull();
    expect(risk(input, 20.05, [], actors, checks)).toMatchObject({ kind: "freezing", at: 20.05, stillFor: 20.05 });
    expect(risk(input, 30, [], actors, { ...checks, freezing: false })).toBeNull();
  });

  it.each([
    { x: 15, y: 0, blocked: true },
    { x: 15.01, y: 0, blocked: false },
    { x: 15, y: 1, blocked: false },
    { x: 9, y: -1.75, blocked: true },
    { x: 9, y: 1.76, blocked: false },
    { x: -9, y: 0, blocked: false },
  ])("estimates the lane using the position of a stopped pedestrian at $x, $y", ({ x, y, blocked }) => {
    const actor: CanvasActor = { ...stationary, id: "npc", kind: "pedestrian", path: [{ x, y }] };
    const result = risk({}, 15, [], [stationary, actor], noContact);
    if (blocked) expect(result).toBeNull();
    else expect(result).toMatchObject({ kind: "freezing" });
  });

  it("uses ego heading and pedestrian speed in m/s when checking for a blocker", () => {
    const stopped = { ...stationary, path: [ego.path[0], { x: 0, y: 100 }] };
    const walker: CanvasActor = { ...stationary, id: "walker", kind: "pedestrian", path: [{ x: 1, y: 8 }, stopped.path[1]] };
    const car: CanvasActor = { ...stationary, id: "npc", kind: "vehicle", path: [{ x: 0, y: 10 }] };
    expect(risk({}, 15, [], [stopped, car, walker], noContact)).toBeNull();
    expect(risk({}, 15, [], [stopped, car, { ...walker, speed: 0.1 }], noContact)).toMatchObject({ kind: "freezing" });
  });

  it("discards time before and during red and starts a new interval at green", () => {
    const light = { ...pole, lanes: [{ ...lane, x: 2.4 }] };
    const red = changeLight({}, [light], light, 3, "red", 90);
    const input = changeLight(red, [light], light, 4, "green", 15);
    const blocker: CanvasActor = { ...stationary, id: "npc", kind: "vehicle", path: [{ x: 8, y: 0 }] };
    const stopped = [stationary, blocker];
    const checks = { ...rules, freezingMaxStillS: 3 };
    expect(risk(input, 7, [light], stopped, checks)).toBeNull();
    expect(risk(input, 7.05, [light], stopped, checks))
      .toMatchObject({ kind: "freezing", at: 7.05, stillFor: 3.05 });
  });
});

it("uses all 32 Admin switch combinations in editor, campaign and assigned 2D playback", async () => {
  const crossing = new SolidMarkings([[[40, -5, 0], [40, 5, 0]]]);
  const cases = [
    { content: {}, actors: [ego, oncoming], signals: [], duration: 6, marks: crossing,
      expected: ["ttc", "collision", "lane_invasion", "route_incomplete"] },
    { content: late, actors: [ego], signals: [pole], duration: 10, marks: undefined, expected: ["red_light", "route_incomplete"] },
    { content: {}, actors: [stationary], signals: [], duration: 25, marks: undefined,
      expected: ["freezing", "route_incomplete"] },
  ];
  for (let mask = 0; mask < 32; mask++) {
    const disabledChecks = ruleIds.filter((_, index) => mask & (1 << index));
    const draft = { ...newDraft(), name: "Selected", disabledChecks };
    const active = await createVersion({
      request: async <T>(_path: string, init?: RequestInit) => ({
        ...JSON.parse(String(init?.body)), id: "active", isActive: true, version: 3,
      }) as T,
      download: async () => { throw new Error("Unexpected download"); },
    }, draft);
    const inactive = { ...active, id: "next", version: 4, isActive: false, disabledChecks: [] };
    const { rules } = scenarioOracle([inactive, active]);
    expect(rules.ttc).toBe(rules.collision);
    expect(active.disabledChecks).toEqual(expect.arrayContaining(["speeding", "sync_missed"]));
    for (const { content, actors, signals, duration, marks, expected } of cases) {
      const sim = scenarioSimulation(content, actors, [], [], signals, duration);
      const enabled = expected.filter(name => !disabledChecks.some(rule => rule === (name === "ttc" ? "collision" : name)));
      const editor = editorPlaybackRisks(actors, duration, rules, sim, marks);
      const run = previewPredictions(content, { ...active, isActive: false }, actors, duration, sim, marks);
      expect(editor.map(event => event.kind)).toEqual(enabled);
      expect(run).toEqual(editor);
    }
  }
});
