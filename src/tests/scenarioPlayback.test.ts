import { describe, expect, it } from "vitest";
import { changeTown, chooseActor } from "../services/scenarioComposer";
import { changeLight, setTimedSpeed, signalProgram, speedEdits } from "../services/scenarioPlayback";
import { applyCanvasRoute, canvasActors } from "../services/scenarioRoutes";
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

describe("2D-only draft commands", () => {
  it("persists speed edits per actor and handles rewind, replacement and reusing an NPC id", () => {
    let value = setTimedSpeed(draft, ego, 8.2, 45);
    value = setTimedSpeed(value, npc, 4.125, 60);
    value = setTimedSpeed(value, ego, 1, 72);
    value = setTimedSpeed(value, ego, 8.2, 55);
    expect(value.ego_vehicle).toEqual(draft.ego_vehicle);
    expect(value.actors).toEqual(draft.actors);
    expect(speedEdits(JSON.parse(JSON.stringify(value)), ego).map(e => [e.at, e.speed])).toEqual([[1, 72], [8.2, 55]]);
    expect(speedEdits(value, npc)).toEqual([{ id: "npc_1", at: 4.125, speed: 60 }]);
    expect(speedEdits(chooseActor(value, "npc_1", ""), npc)).toEqual([]);
    expect(speedEdits(applyCanvasRoute(value, ego, [{ x: 10, y: 20 }, { x: 40, y: 20 }]), ego)).toEqual([]);
    expect(changeTown(changeLight(value, signals, a, 4, "red"), "Town02").extensions).toEqual({ unrelated: true });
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
