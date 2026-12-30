import { describe, expect, it } from "vitest";
import { changeTown, chooseActor, completeScenario, newScenarioContent, removeActions } from "../services/scenarioComposer";
import { applyCanvasRoute, canvasActors, scenarioRouteIssue } from "../services/scenarioRoutes";
import { saveVehicleEvent, scenarioEvents, vehicleEventDraft, vehicleEventIssue } from "../services/scenarioVehicleEvents";
import { teamObject, type TeamObject } from "../services/teamContracts";

const points = [0, 100, 24, 64].map((x, index) => ({ index, x, y: 0, z: 0, yaw: 0 }));
const scene = chooseActor(newScenarioContent("Road test", "Town04", points.length), "npc_1", "vehicle.audi.a2");
const draft = { ...vehicleEventDraft(scene, "npc_1", 2.5), spawn: 2 };

describe("vehicle event payloads on the map", () => {
  it("places a scripted vehicle and submits a brake without a synthetic crossing or editor metadata", () => {
    const edit = saveVehicleEvent(scene, { ...draft, speed: "50", timeGap: "1.5" }, points);
    expect(completeScenario(edit, "Road test", "braking")).toMatchObject({
      actors: [{ id: "npc_1", behavior: "scripted", initial_speed_kmh: 50, spawn: { spawn_point_index: 2 } }],
      events: [{ id: "brake_1", type: "lead_vehicle_brake", actor_ref: "npc_1",
        trigger: { type: "simulation_time", time_s: 2.5 }, params: { deceleration_ms2: 6, target_speed_kmh: 0, time_gap_s: 1.5 } }],
    });
    expect(edit.extensions).toBeUndefined();
    expect(scenarioRouteIssue(edit)).toBeNull();
    expect(scenarioRouteIssue({ ...edit, execution: { timeout_s: 2.5 } })).toMatch(/time limit/);
    expect(scene.events).toEqual([]);
  });

  it("preserves a crossing and uses the correct API fields when a follow-up action is changed", () => {
    const placed = applyCanvasRoute(scene, canvasActors(scene, points)[1], points.slice(2));
    const added = saveVehicleEvent(placed, vehicleEventDraft(placed, "npc_1", 1), points);
    const change = vehicleEventDraft(added, "npc_1", 7, scenarioEvents(added)[1]);
    const updated = saveVehicleEvent(added, { ...change, type: "vehicle_cut_in", side: "right", duration: "1.5" }, points);
    expect(updated.actors).toEqual(placed.actors);
    expect(updated.events).toEqual([scenarioEvents(placed)[0], {
      id: "brake_1", type: "vehicle_cut_in", actor_ref: "npc_1", trigger: { type: "simulation_time", time_s: 1 },
      params: { side: "right", cut_in_gap_m: 12, lane_change_duration_s: 1.5 },
    }]);
    expect(chooseActor(updated, "npc_1", "").events).toEqual([]);
    expect(changeTown(updated, "Town05").events).toEqual([]);
  });

  it("preserves trigger, parameter references and dependencies when editing a template", () => {
    const first = saveVehicleEvent(scene, { ...draft, type: "vehicle_cut_in" }, points);
    const brake = { id: "b", type: "lead_vehicle_brake", actor_ref: "npc_1",
      trigger: { type: "after_event", event_ref: "cut_in_1", delay_s: 2 }, params: { deceleration_ms2: { $param: "d" } } };
    const template: TeamObject = { ...first, parameters: { d: { value: 5 } }, events: [...scenarioEvents(first), brake] };
    const edit = saveVehicleEvent(template, { ...vehicleEventDraft(template, "npc_1", 0, brake), target: "8" }, points);
    expect(scenarioEvents(edit)[1]).toMatchObject(brake);
    expect(teamObject(scenarioEvents(edit)[1].params).target_speed_kmh).toBe(8);
    expect(removeActions(edit, e => e.id === "cut_in_1")).toEqual([]);
  });

  it("rejects invalid numbers, occupied spawns, conflicting triggers and excess events", () => {
    for (const edit of [{ spawn: 0 }, { spawn: 80 }, { at: "15" }, { speed: "" }, { target: "131" },
      { deceleration: "0" }, { timeGap: "0.2" }]) {
      expect(saveVehicleEvent(scene, { ...draft, ...edit }, points)).toBe(scene);
    }
    for (const edit of [{ gap: "51" }, { duration: "0" }]) {
      expect(saveVehicleEvent(scene, { ...draft, type: "vehicle_cut_in", ...edit }, points)).toBe(scene);
    }
    const added = saveVehicleEvent(scene, draft, points);
    expect(vehicleEventIssue(added, draft, points, false)).toMatch(/already/);
    const almostFull = { ...scene, events: Array.from({ length: 19 }, (_, i) => ({ id: "event_" + i })) };
    const full = saveVehicleEvent(almostFull, draft, points);
    expect(scenarioEvents(full)).toHaveLength(20);
    expect(saveVehicleEvent(full, { ...draft, at: "8" }, points)).toBe(full);
    expect(vehicleEventIssue(full, { ...draft, eventId: "brake_1" }, points, false)).toBeNull();
  });
});
