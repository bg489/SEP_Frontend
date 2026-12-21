import { assert, describe, expect, it } from "vitest";
import { firstPreviewRisk } from "../services/scenarioPreviewRisk";
import type { CanvasActor } from "../services/scenarioRoutes";

// Paths are in CARLA world metres. Vehicle speeds are km/h and delays are seconds.
function car(id: string, speed: number, path: CanvasActor["path"], delay = 0): CanvasActor {
  return {
    id, kind: id === "ego" ? "ego" : "vehicle", blueprint: "vehicle.tesla.model3",
    path, speed, delay, crossing: -1, min: 0, max: 130,
  };
}

const checks = { collision: true, ttc: true, ttcThresholdS: 2 };
const collisionOnly = { ...checks, ttc: false };
const ego = car("ego", 54, [{ x: 0, y: 0 }, { x: 120, y: 0 }]);
const stopped = car("npc_1", 0, [{ x: 40, y: 0 }]);
const approaching = [ego, stopped];
const crossroads = car("ego", 36, [{ x: 0, y: 0 }, { x: 70, y: 0 }]);

describe("2D scenario risk preview", () => {
  it("warns about low TTC before the ego reaches a stationary vehicle", () => {
    // At 15 m/s the initial gap of about 35 m closes in about 2.35 s.
    const risk = firstPreviewRisk(approaching, 6, checks);
    assert(risk && risk.kind === "ttc" && risk.ttc != null);
    expect(risk.actorId).toBe("npc_1");
    expect(risk.at).toBeGreaterThan(0.2);
    expect(risk.at).toBeLessThan(0.55);
    expect(risk.ttc).toBeGreaterThan(1.8);
    expect(risk.ttc).toBeLessThan(checks.ttcThresholdS);
  });

  it("uses the selected threshold even if collision checking is disabled", () => {
    const rules = { ...checks, collision: false, ttcThresholdS: 1 };
    expect(firstPreviewRisk(approaching, 1, rules)).toBeNull();
    const risk = firstPreviewRisk(approaching, 6, rules);
    assert(risk && risk.kind === "ttc");
    expect(risk.at).toBeGreaterThan(1.2);
    expect(risk.at).toBeLessThan(1.55);
  });

  it("detects physical contact with TTC disabled, and respects the preview duration", () => {
    expect(firstPreviewRisk(approaching, 2, collisionOnly)).toBeNull();
    const risk = firstPreviewRisk(approaching, 6, collisionOnly);
    assert(risk && risk.kind === "collision");
    expect(risk.at).toBeGreaterThan(2.2);
    expect(risk.at).toBeLessThan(2.5);
    expect(firstPreviewRisk(approaching, 6, { ...collisionOnly, collision: false })).toBeNull();
  });

  it("only detects a crossing when the vehicles arrive together, including the NPC delay", () => {
    // Ego reaches x=30 at t=3. The NPC needs one second to reach the junction.
    const path = [{ x: 30, y: -10 }, { x: 30, y: 50 }];
    expect(firstPreviewRisk([crossroads, car("npc_1", 36, path)], 6, checks)).toBeNull();
    const delayed = car("npc_1", 36, path, 2);
    const risk = firstPreviewRisk([crossroads, delayed], 6, collisionOnly);
    assert(risk && risk.kind === "collision");
    expect(risk.at).toBeGreaterThan(2.4);
    expect(risk.at).toBeLessThan(3);
  });

  it("warns on a close crossing even if the vehicle bodies miss each other", () => {
    const near = car("npc_1", 18, [{ x: 20, y: -4.8 }, { x: 20, y: 50 }]);
    expect(firstPreviewRisk([crossroads, near], 6, collisionOnly)).toBeNull();
    const risk = firstPreviewRisk([crossroads, near], 6, checks);
    expect(risk).toMatchObject({ kind: "ttc", at: 0 });
    expect(risk?.ttc).toBeCloseTo(1.686, 2);
  });

  it("does not flag an overpass despite matching XY positions and arrival times", () => {
    const lower = car("ego", 36, [{ x: 0, y: 0, z: 0 }, { x: 70, y: 0, z: 0 }]);
    const upper = car("npc_1", 36, [{ x: 30, y: -30, z: 8 }, { x: 30, y: 30, z: 8 }]);
    expect(firstPreviewRisk([lower, upper], 6, checks)).toBeNull();
  });

  it("does not mistake two cars driving side by side in adjacent lanes for contact", () => {
    const neighbor = car("npc_1", 54, [{ x: 0, y: 3.5 }, { x: 120, y: 3.5 }]);
    expect(firstPreviewRisk([ego, neighbor], 6, checks)).toBeNull();
  });

  it("finds the earliest ego risk even when that NPC is last in the list", () => {
    const closer = car("npc_2", 0, [{ x: 20, y: 0 }]);
    const risk = firstPreviewRisk([ego, stopped, closer], 6, collisionOnly);
    assert(risk && risk.actorId === "npc_2");
    expect(risk.at).toBeGreaterThan(0.8);
    expect(risk.at).toBeLessThan(1.2);
  });

  it("ignores a collision between two NPCs far away from ego", () => {
    const east = car("npc_1", 36, [{ x: 0, y: 40 }, { x: 60, y: 40 }]);
    const north = car("npc_2", 36, [{ x: 30, y: 10 }, { x: 30, y: 70 }]);
    expect(firstPreviewRisk([crossroads, east, north], 6, checks)).toBeNull();
  });

  it("catches a short head-on pass even though both ends of the interval are clear", () => {
    // Relative speed is about 64 m/s. The cars meet 0.125 s into the interval.
    const fast = car("ego", 130, [{ x: 0, y: 0 }, { x: 80, y: 0 }]);
    const incoming = car("npc_1", 100, [{ x: 8, y: 0 }, { x: -50, y: 0 }]);
    const risk = firstPreviewRisk([fast, incoming], 0.25, collisionOnly);
    assert(risk && risk.kind === "collision");
    expect(risk.at).toBeGreaterThan(0);
    expect(risk.at).toBeLessThan(0.13);
  });
});
