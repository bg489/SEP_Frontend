import { describe, expect, it } from "vitest";
import { changeTown } from "../services/scenarioComposer";
import { changeLight, signalProgram } from "../services/scenarioPlayback";
import { canvasActors, changeCanvasSpeed } from "../services/scenarioRoutes";
import { scenarioSignals } from "../services/scenarioSignals";
import { scenarioSimulation } from "../services/scenarioSimulation";
import { loadScenarioRoads } from "../services/loadScenarioRoads";
import type { TeamObject } from "../services/teamContracts";

const signals = scenarioSignals("Town01");
const [a, b, c, other] = signals;
const draft: TeamObject = {
  map: { name: "Town01" }, ego_vehicle: { target_speed_kmh: 36 },
  actors: [{ id: "npc_1", type: "vehicle", initial_speed_kmh: 24 }],
  extensions: { unrelated: true },
};
const [ego, npc] = canvasActors(draft, []);

describe("signal phases on the preview timeline", () => {
  it("alternates controllers in a junction with an all-red interval", () => {
    const state = signalProgram({}, signals);
    expect(state(a, 0)).toEqual({ color: "green", seconds: 10 });
    expect(state(b, 0)).toEqual({ color: "red", seconds: 15 });
    expect(state(a, 10)).toEqual({ color: "yellow", seconds: 3 });
    expect(state(a, 12.9)).toEqual({ color: "yellow", seconds: 1 });
    for (const p of [a, b, c]) expect(state(p, 13.9).color).toBe("red");
    expect(state(b, 15).color).toBe("green");
    expect(state(c, 30).color).toBe("green");
    expect(state(a, 45).color).toBe("green");
  });

  it("interrupts a long red at a paused instant, keeping other groups and earlier frames intact", () => {
    const red = changeLight(draft, signals, a, 3.125, "red", 999);
    const green = changeLight(red, signals, a, 20.125, "green", 6);
    const state = signalProgram(green, signals);
    expect(state(a, 3)).toEqual({ color: "green", seconds: 7 });
    expect(state(a, 3.125)).toEqual({ color: "red", seconds: 999 });
    expect(state(a, 20)).toEqual({ color: "red", seconds: 983 });
    expect(state(a, 20.125)).toEqual({ color: "green", seconds: 6 });
    expect(state(b, 20.125).color).toBe("red");
    expect(state(a, 26.125)).toEqual({ color: "yellow", seconds: 3 });
    expect(state(other, 26.125)).toEqual(signalProgram({}, signals)(other, 26.125));
  });

  it("maintains exclusive green throughout a manually lengthened red, and across cycles", () => {
    const state = signalProgram(changeLight({}, signals, b, 4, "red", 80), signals);
    for (let t = 4; t < 140; t += .25) {
      const colors = [a, b, c].map(p => state(p, t).color);
      expect(colors.filter(v => v !== "red").length).toBeLessThanOrEqual(1);
      if (t < 84) expect(colors[1]).toBe("red");
    }
    expect(state(b, 84)).toEqual({ color: "green", seconds: 10 });
  });

  it("accepts a duration before the color and keeps only the last command per junction and time", () => {
    const yellow = changeLight(draft, signals, a, 9, "yellow", 12);
    const green = changeLight(yellow, signals, a, 9, "green");
    expect(signalProgram(green, signals)(a, 9)).toEqual({ color: "green", seconds: 12 });
    for (const value of [0, 1000, 4.5, NaN]) expect(changeLight(green, signals, a, 9, "red", value)).toBe(green);
    const replace = changeLight(green, signals, b, 9, "green");
    expect(signalProgram(replace, signals)(a, 9).color).toBe("red");
    expect(replace.extensions).toMatchObject({ canvasPlayback: { lights: [{ id: b.id, at: 9, color: "green", seconds: 10 }] } });
  });
});

describe("scenario speeds and signals", () => {
  it("ignores timed speeds from old scenarios and applies a single setting per actor in both directions", () => {
    const start = { x: 0, y: 0 }, goal = { x: 300, y: 0 };
    const old: TeamObject = {
      ...draft, route: { start, goal },
      actors: [{ id: "car", type: "vehicle", spawn: start }, { id: "walker", type: "pedestrian", spawn: start }],
      events: [
        { type: "vehicle_crossing", actor_ref: "car", params: { destination: goal, speed_kmh: 45 } },
        { type: "pedestrian_crossing", actor_ref: "walker", params: { sync: { point: goal }, speed_ms: 1.2 } },
      ],
      extensions: { canvasPlayback: { speeds: ["ego", "car", "walker"].map(id => ({ id, at: 2, speed: 5 })) } },
    };
    const edited = canvasActors(old, []).reduce((body, actor, i) =>
      changeCanvasSpeed(body, actor, [54, 18, 2.1][i]), old);
    const { motions } = scenarioSimulation(edited, canvasActors(edited, []), [], [], [], 10);
    for (const time of [8, 0, 2, 4]) {
      expect(motions.get("ego")!.positionAt(time)?.speed).toBeCloseTo(54);
      expect(motions.get("car")!.positionAt(time)?.speed).toBeCloseTo(18);
      expect(motions.get("walker")!.positionAt(time)?.speed).toBeCloseTo(2.1);
    }
    expect(changeTown(changeLight(draft, signals, a, 4, "red"), "Town02").extensions).toEqual({ unrelated: true });
  });

  it("an explicit ignore_traffic_lights applies to the correct crossing vehicle only", async () => {
    const roads = await loadScenarioRoads("Town01");
    const path = roads.trace([{ x: 299.4, y: 133.24, z: .3 }, { x: 335.49, y: 273.743, z: .3 }])!;
    const pole = signals.find(s => s.id === "387")!;
    const input = changeLight({ events: [{ type: "vehicle_crossing", params: { ignore_traffic_lights: true } }] },
      signals, pole, 0, "red", 15);
    const { motions } = scenarioSimulation(input, [{ ...ego, path }, { ...npc, path, crossing: 0 }], [], [], signals, 10);
    expect(motions.get("ego")!.positionAt(8)!.speed).toBe(0);
    expect(motions.get("npc_1")!.positionAt(8)!.distance).toBeGreaterThan(30);
  });
});
