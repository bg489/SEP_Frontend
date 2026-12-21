import { describe, expect, it } from "vitest";
import town04 from "../data/roads/Town04.json?raw";
import { loadScenarioRoads } from "../services/loadScenarioRoads";
import { backgroundActors } from "../services/scenarioBackground";
import type { RoadData } from "../services/scenarioRoadPlanner";
import { routeProjection } from "../services/scenarioRouteMap";
import { scenarioTemplatePreview } from "../services/scenarioTemplatePreview";
import { createWalkways, loadWalkways } from "../services/scenarioWalkways";
import { mapDistance } from "../services/teamMapGeometry";

const points = (JSON.parse(town04) as RoadData).spawns.map(([x, y, z], index) => ({ index, x, y, z, yaw: 0 }));
const openRoad = scenarioTemplatePreview({
  key: "open_road", title: "Open road speed limit", category: "free_driving",
  summary: "", mapName: "Town04", eventTypes: [], reference: null,
});

describe("estimated background traffic", () => {
  it("repeats the seeded open-road placements on real lanes without editing scenario data", async () => {
    const planner = await loadScenarioRoads("Town04");
    const source = structuredClone(openRoad);
    const spawns = structuredClone(points);
    const traffic = backgroundActors(source, spawns, planner, null, 60);
    expect(traffic).toHaveLength(20);
    expect(new Set(traffic.map(actor => actor.id)).size).toBe(20);
    for (const vehicle of traffic) {
      expect(vehicle).toMatchObject({ kind: "vehicle", speed: 60 });
      expect(vehicle.path.length).toBeGreaterThan(1);
      expect(mapDistance(vehicle.path[0], points[76])).toBeGreaterThan(10);
      expect(vehicle.path.slice(1).every((p, i) => mapDistance(p, vehicle.path[i]) <= 5)).toBe(true);
    }
    const starts = traffic.map(a => a.path[0]);
    expect(backgroundActors(source, spawns, planner, null, 60).map(a => a.path[0])).toEqual(starts);
    const changed = { ...source, execution: { seed: 123 } };
    expect(backgroundActors(changed, spawns, planner, null, 60).map(a => a.path[0])).not.toEqual(starts);
    expect(source).toEqual(openRoad);
    expect(spawns).toEqual(points);
  });

  it("reserves authored positions and IDs, applies the speed offset and never invents extra spawns", async () => {
    const planner = await loadScenarioRoads("Town04");
    const content = {
      route: { start: { spawn_point_index: 75 }, speed_limit_kmh: 90 },
      traffic: { npc_vehicles: { count: 5, speed_difference_percent: -10 } },
      actors: [{ id: "background_1", type: "vehicle", spawn: { spawn_point_index: 100 } }],
    };
    // #76 is within 10 m of the ego. Only #92 is free.
    const actors = backgroundActors(content, [points[75], points[76], points[92], points[100]], planner, undefined, 600);
    expect(actors).toHaveLength(1);
    const [car] = actors;
    expect(car.id).not.toBe("background_1");
    expect(car.speed).toBeCloseTo(99);
    expect(mapDistance(car.path[0], points[92])).toBeLessThan(1);
    const length = car.path.slice(1).reduce((sum, p, i) => sum + mapDistance(p, car.path[i]), 0);
    expect(length).toBeLessThanOrEqual(1200.001);
  });

  it("waits for navigation data and keeps walkers inside sidewalk polygons", async () => {
    const planner = await loadScenarioRoads("Town05");
    const content = { traffic: { pedestrians: { count: 5, running_probability: 1 } } };
    expect(backgroundActors(content, [], planner, undefined, 60)).toEqual([]);
    const nav = await loadWalkways("Town05");
    const sidewalks = nav.polygons.filter(([area]) => area === 1);
    const walkways = createWalkways({ ...nav, polygons: sidewalks }, routeProjection("Town05", []));
    const actors = backgroundActors(content, [], planner, nav, 60);
    expect(actors).toHaveLength(5);
    for (const person of actors) {
      expect(person).toMatchObject({ kind: "pedestrian", speed: 3 });
      expect(person.path).toHaveLength(2);
      expect(walkways.validPath(person.path)).toBe(true);
    }
  });
});
