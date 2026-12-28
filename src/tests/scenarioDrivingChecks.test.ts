import { describe, expect, it } from "vitest";
import { changeLight, setTimedSpeed } from "../services/scenarioPlayback";
import { firstSimulationRisk } from "../services/scenarioPreviewRisk";
import type { CanvasActor } from "../services/scenarioRoutes";
import { scenarioSignals, type TrafficSignal } from "../services/scenarioSignals";
import { scenarioSimulation } from "../services/scenarioSimulation";
import { scenarioOracle } from "../services/teamScenarioOracle";
import type { TeamObject } from "../services/teamContracts";
import { loadScenarioRoads } from "../services/loadScenarioRoads";
import { SolidMarkings } from "../services/scenarioLaneMarkings";

const ego: CanvasActor = {
  id: "ego", kind: "ego", blueprint: "vehicle.tesla.model3", speed: 36, min: 5, max: 130,
  delay: 0, crossing: -1, path: [{ x: 0, y: 0, z: 0 }, { x: 100, y: 0, z: 0 }],
};
const lane = { x: 32.4, y: 0, z: 0, yaw: 0, width: 3.5 };
const pole: TrafficSignal = { ...lane, id: "test", groupId: "g", phase: 0, phaseCount: 2, lanes: [lane] };
const { rules } = scenarioOracle([]);
const late = changeLight({}, [pole], pole, 2.85, "red", 15);
const stationary = setTimedSpeed({}, ego, 1, 0);
const noContact = { ...rules, ttc: false, collision: false };
function risk(content: TeamObject, duration = 25, signals: TrafficSignal[] = [], actors = [ego], checks = rules) {
  const simulation = scenarioSimulation(content, actors, [], [], signals, duration);
  return firstSimulationRisk(actors, duration, checks, simulation);
}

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
    const npc: CanvasActor = { ...ego, kind: "vehicle", id: "npc", speed: 0, path: [{ x: 30, y: 0 }] };
    const actors = [ego, npc];
    const simulation = scenarioSimulation({}, actors, [], [], [], 10);
    expect(firstSimulationRisk(actors, 10, { ...rules, ttc: false }, simulation, marks)?.kind).toBe("collision");
  });
});

describe("CARLA traffic-light preview", () => {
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
    const input = setTimedSpeed(red, ego, 2.65, 0);
    for (const redLight of [true, false]) {
      expect(risk(input, 25, [pole], [ego], { ...rules, redLight })).toMatchObject({ kind: "freezing" });
    }
  });

  it.each([{ yaw: 180 }, { y: 3.5 }, { z: 6 }])("ignores a signal on another approach or deck %o", offset => {
    expect(risk(late, 15, [{ ...pole, lanes: [{ ...lane, ...offset }] }])).toBeNull();
  });

  it("stops at an earlier collision or TTC even when a red violation is predicted", () => {
    const npc: CanvasActor = { ...ego, kind: "vehicle", id: "npc", speed: 0, path: [{ x: 30, y: 0 }] };
    expect(risk(late, 10, [pole], [ego, npc])).toMatchObject({ kind: "ttc" });
    expect(risk(late, 10, [pole], [ego, npc], { ...rules, ttc: false })).toMatchObject({ kind: "collision" });
  });
});

describe("vehicle freezing preview", () => {
  it("counts continuous time strictly above the configured limit after warmup", () => {
    const input = { ...stationary, execution: { warmup_s: 5 } };
    const checks = { ...rules, freezingMaxStillS: 3 };
    expect(risk(input, 8, [], [ego], checks)).toBeNull();
    expect(risk(input, 9, [], [ego], checks)).toMatchObject({ kind: "freezing", at: 8.05 });
    expect(risk(input, 25, [], [ego], { ...rules, freezing: false })).toBeNull();
  });

  it("resets on movement and ignores completed routes and stops inside the goal radius", () => {
    const restart = setTimedSpeed(stationary, ego, 9, 36);
    expect(risk(restart)).toBeNull();
    expect(risk({})).toBeNull();
    const nearGoal = { ...ego, path: [ego.path[0], { x: 28, y: 0 }] };
    expect(risk(stationary, 25, [], [nearGoal])).toBeNull();
    expect(risk(stationary, 25, [], [nearGoal], { ...rules, routeGoalToleranceM: 1 }))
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

  it("resets the timer while blocked and starts a fresh interval when the blocker drives away", () => {
    const stopped = { ...ego, speed: 0 };
    const blocker: CanvasActor = { ...ego, id: "npc", kind: "vehicle", speed: 3.6, min: 0, path: [{ x: 6, y: 0 }, ego.path[1]] };
    const checks = { ...noContact, freezingMaxStillS: 3 };
    const blocked = setTimedSpeed({}, blocker, 3, 0);
    expect(risk(blocked, 15, [], [stopped, blocker], checks)).toBeNull();
    const clear = setTimedSpeed(blocked, blocker, 4, 36);
    // The blocker first reaches 0.1 m/s at the 4.05 s tick.
    expect(risk(clear, 7.05, [], [stopped, blocker], checks)).toBeNull();
    expect(risk(clear, 7.1, [], [stopped, blocker], checks))
      .toMatchObject({ kind: "freezing", at: 7.1, stillFor: 3.05 });
  });

  it.each([
    { x: 15, y: 0, blocked: true },
    { x: 15.01, y: 0, blocked: false },
    { x: 15, y: 1, blocked: false },
    { x: 9, y: -1.75, blocked: true },
    { x: 9, y: 1.76, blocked: false },
    { x: -9, y: 0, blocked: false },
  ])("estimates the lane using the position of a stopped actor at $x, $y", ({ x, y, blocked }) => {
    const actor: CanvasActor = { ...ego, id: "npc", kind: "vehicle", speed: 0, path: [{ x, y }] };
    const result = risk({}, 15, [], [{ ...ego, speed: 0 }, actor], noContact);
    if (blocked) expect(result).toBeNull();
    else expect(result).toMatchObject({ kind: "freezing" });
  });

  it("uses ego heading and pedestrian speed in m/s when checking for a blocker", () => {
    const stopped = { ...ego, speed: 0, path: [ego.path[0], { x: 0, y: 100 }] };
    const walker: CanvasActor = { ...ego, id: "walker", kind: "pedestrian", speed: 0, path: [{ x: 1, y: 8 }, stopped.path[1]] };
    expect(risk({}, 15, [], [stopped, walker], noContact)).toBeNull();
    expect(risk({}, 15, [], [stopped, { ...walker, speed: 0.1 }], noContact)).toMatchObject({ kind: "freezing" });
  });

  it("discards time before and during red and starts a new interval at green", () => {
    const light = { ...pole, lanes: [{ ...lane, x: 2.4 }] };
    const red = changeLight({}, [light], light, 3, "red", 90);
    const input = changeLight(red, [light], light, 4, "green", 15);
    const stopped = [{ ...ego, speed: 0 }];
    const checks = { ...rules, freezingMaxStillS: 3 };
    expect(risk(input, 7, [light], stopped, checks)).toBeNull();
    expect(risk(input, 7.05, [light], stopped, checks))
      .toMatchObject({ kind: "freezing", at: 7.05, stillFor: 3.05 });
  });
});
