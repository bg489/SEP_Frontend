import { describe, expect, it } from "vitest";
import { changeLight, setTimedSpeed } from "../services/scenarioPlayback";
import { firstSimulationRisk } from "../services/scenarioPreviewRisk";
import type { CanvasActor } from "../services/scenarioRoutes";
import type { TrafficSignal } from "../services/scenarioSignals";
import { scenarioSimulation } from "../services/scenarioSimulation";
import { scenarioOracle } from "../services/teamScenarioOracle";
import type { TeamObject } from "../services/teamContracts";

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

describe("CARLA traffic-light preview", () => {
  it("requires a red crossing and continued motion, even without any NPC", () => {
    expect(risk(late, 3.5, [pole])).toBeNull();
    const result = risk(late, 10, [pole]);
    expect(result).toMatchObject({ kind: "red_light", stop: { signal: { id: pole.id } } });
    expect(result!.at).toBeGreaterThan(3.8);
    expect(risk(late, 10, [pole], [ego], { ...rules, redLight: false })).toBeNull();
  });

  it("does not flag legal red waits, a change after crossing, or green before confirmation", () => {
    expect(risk(changeLight({}, [pole], pole, 0, "red", 90), 30, [pole])).toBeNull();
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

  it("excludes a stationary blocker ahead only in Ego's lane on the same level", () => {
    const check = (x: number, y = 0, z = 0) => risk(stationary, 25, [], [ego,
      { ...ego, id: "npc", kind: "vehicle", speed: 0, path: [{ x, y, z }] }], noContact);
    expect(check(34)).toBeNull();
    expect(check(34, 3.5)?.kind).toBe("freezing");
    expect(check(34, 0, 7)?.kind).toBe("freezing");
    expect(check(45)?.kind).toBe("freezing");
    expect(check(15)?.kind).toBe("freezing");
  });
});
