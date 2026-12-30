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

  it.each([lane, { ...lane, x: 2.4, y: 3.5 }])("keeps counting a stop unrelated to the red signal at %o", line => {
    const red = changeLight({}, [pole], pole, 0, "red", 90);
    expect(risk(red, 30, [{ ...pole, lanes: [line] }], [{ ...ego, speed: 0 }]))
      .toMatchObject({ kind: "freezing" });
  });

  it("ignores a change after crossing or green before confirmation", () => {
    expect(risk(changeLight({}, [pole], pole, 3.05, "red", 90), 10, [pole])).toBeNull();
    expect(risk(changeLight(late, [pole], pole, 3.5, "green"), 10, [pole])).toBeNull();
    expect(risk(changeLight({}, [pole], pole, 2.8, "yellow", 4), 10, [pole])).toBeNull();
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

  it("counts the same continuous standstill whether a blocker remains or drives away", () => {
    const stopped = { ...ego, speed: 0 };
    const blocker: CanvasActor = { ...ego, id: "npc", kind: "vehicle", speed: 0, path: [{ x: 9, y: 0 }, ego.path[1]] };
    const checks = { ...noContact, freezingMaxStillS: 3 };
    for (const input of [{}, setTimedSpeed({}, blocker, 4, 36)]) {
      expect(risk(input, 5.05, [], [stopped, blocker], checks))
        .toMatchObject({ kind: "freezing", at: 5.05, stillFor: 3.05 });
    }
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
