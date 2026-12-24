import type { TeamObject } from "../services/teamContracts";
import { describe, expect, it } from "vitest";
import { changeTown, chooseActor, completeScenario, defaultRoute, highestEgoSpeedKmh, newScenarioContent, sameScenario } from "../services/scenarioComposer";
import { canvasActors, changeCanvasSpeed } from "../services/scenarioRoutes";
import { setTimedSpeed } from "../services/scenarioPlayback";

describe("Scenario editor payload", () => {
  it("uses a compatible route and hidden defaults for a new profile", () => {
    expect(newScenarioContent("Demo", "Town04", 300)).toMatchObject({
      metadata: { name: "Demo", category: "free_driving" },
      map: { name: "Town04" }, source: { type: "manual" },
      execution: { seed: 42, timeout_s: 15 },
      route: { start: { spawn_point_index: 78 }, goal: { spawn_point_index: 89 }, speed_limit_kmh: 60 },
      ego_vehicle: { blueprint: "vehicle.tesla.model3", target_speed_kmh: 60 },
      weather: { preset: "ClearNoon" },
    });
    expect(defaultRoute("Town04", 2)).toEqual({ start: { spawn_point_index: 0 }, goal: { spawn_point_index: 1 } });
  });

  it("saves the highest Ego setting and recalculates it when a speed is lowered", () => {
    const scene = newScenarioContent("Demo", "Town03");
    const [ego] = canvasActors(scene, []);
    const slower = changeCanvasSpeed(scene, ego, 35);
    const faster = setTimedSpeed(slower, ego, 3, 80);
    const saved = completeScenario(setTimedSpeed(faster, ego, 7, 0), "Demo", "free_driving");
    expect(saved.route).toEqual({ ...defaultRoute("Town03"), speed_limit_kmh: 80 });
    expect(saved.ego_vehicle).toMatchObject({ target_speed_kmh: 35 });
    const edited = setTimedSpeed(saved, ego, 3, 20);
    expect(completeScenario(edited, "Demo", "free_driving").route).toMatchObject({ speed_limit_kmh: 35 });
    expect(saved.route).toMatchObject({ speed_limit_kmh: 80 });
  });

  it("resolves Ego parameters and ignores NPC speeds, malformed edits and commands outside the run", () => {
    const draft = {
      route: defaultRoute("Town03"), execution: { timeout_s: 15 },
      parameters: { start: { value: 55 }, target: { value: 40 } },
      ego_vehicle: { initial_speed_kmh: { $param: "start" }, target_speed_kmh: { $param: "target" } },
      actors: [{ id: "npc_1", type: "vehicle", initial_speed_kmh: 120 }],
      extensions: { canvasPlayback: { speeds: [
        { id: "npc_1", at: 2, speed: 130 }, { id: "ego", at: 4, speed: 131 },
        { id: "ego", at: 15, speed: 110 }, { id: "ego", at: 1, speed: 0 },
      ] } },
    };
    expect(completeScenario(draft, "Demo", "free_driving")).toMatchObject({
      route: { speed_limit_kmh: 55 }, ego_vehicle: draft.ego_vehicle, extensions: draft.extensions,
    });
    expect(draft.route).not.toHaveProperty("speed_limit_kmh");
  });

  it("uses the preview default only when a legacy draft has no Ego speed or route limit", () => {
    const draft = { route: defaultRoute("Town03"), ego_vehicle: { initial_speed_kmh: 0 } };
    expect(highestEgoSpeedKmh(draft)).toBeUndefined();
    expect(completeScenario(draft, "Demo", "free_driving").route).toEqual({ ...draft.route, speed_limit_kmh: 30 });
    const route = { ...draft.route, speed_limit_kmh: 70 };
    expect(completeScenario({ ...draft, route }, "Demo", "free_driving").route).toEqual(route);
  });

  it("defaults missing or invalid hidden weather fields without replacing valid settings", () => {
    const savedWeather = (body: TeamObject) => completeScenario(body, "Demo", "braking").weather;
    expect(savedWeather({})).toEqual({ preset: "ClearNoon" });
    expect(savedWeather({ weather: { preset: "Custom", sun_azimuth_angle: -1, wind_intensity: 101,
      fog_distance: -1, invalid: 1, wetness: 0 } })).toEqual({ preset: "ClearNoon", wetness: 0 });
    const legacy = { preset: "WetNight", cloudiness: 25, precipitation: 0, precipitation_deposits: 15,
      wind_intensity: 100, sun_azimuth_angle: 360, sun_altitude_angle: -90, fog_density: 4, fog_distance: 0.75, wetness: 74 };
    expect(savedWeather({ weather: legacy })).toEqual(legacy);
  });

  it("retains the parameters, event triggers and hidden fields in an imported scenario", () => {
    const sample = {
      metadata: { name: "Rain", tags: ["test"] }, source: { type: "import" },
      parameters: { speed: { value: 40 } }, ego_vehicle: { target_speed_kmh: { $param: "speed" } },
      events: [{ id: "brake", trigger: { type: "simulation_time", time_s: 4 } }],
      execution: { seed: 0, timeout_s: 80 }, extensions: { other: { keep: true } },
    };
    const completed = completeScenario(sample, "Demo", "braking");
    expect(completed).toMatchObject(sample);
    expect(completed.metadata).toMatchObject({ category: "braking" });
    expect(sample.metadata).not.toHaveProperty("category");
  });

  it("clears only the events that rely on a removed NPC or crossing", () => {
    const other = { id: "weather", type: "weather_change" };
    const scene: TeamObject & { events: TeamObject[] } = {
      actors: [{ id: "car", type: "vehicle", spawn: { spawn_point_index: 0 } }],
      events: [
        { id: "wait", trigger: { event_ref: "first" } },
        { id: "first", trigger: { event_ref: "cross" } },
        { id: "cross", type: "vehicle_crossing", actor_ref: "car" },
        { id: "watch", trigger: { actor_ref: "car" } }, other,
      ],
      extensions: { canvasRoutes: { car: [1, 2] }, oracle_config_id: "config" },
    };
    expect(chooseActor(scene, "car", "")).toMatchObject({ actors: [], events: [other], extensions: { oracle_config_id: "config" } });
    expect(changeTown(scene, "Town03").events).toEqual([scene.events[3], other]);
    expect(scene.events).toHaveLength(5);
  });

  it("ignores JSON key order but retains the order of the route", () => {
    const a = { waypoints: [{ x: 1, y: 2 }, { x: 3, y: 4 }], seed: 0 };
    const b = { seed: 0, waypoints: [{ y: 2, x: 1 }, { y: 4, x: 3 }] };
    expect(sameScenario(a, b)).toBe(true);
    expect(sameScenario(a, { ...b, waypoints: b.waypoints.reverse() })).toBe(false);
    expect(sameScenario(a, { ...a, seed: 12 })).toBe(false);
  });
});
