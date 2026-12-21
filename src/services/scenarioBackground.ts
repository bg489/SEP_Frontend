import { carlaCarBlueprints, carlaPedestrians } from "../data/carlaVehicles";
import { castMembers } from "./scenarioComposer";
import { scenarioNpcCounts } from "./scenarioNpcCounts";
import type { ScenarioRoadPlanner } from "./scenarioRoadPlanner";
import type { CanvasActor } from "./scenarioRoutes";
import type { WalkwayData } from "./scenarioWalkways";
import { teamNumber, teamObject, teamString, type TeamObject } from "./teamContracts";
import { mapDistance, mapLocation, mapNumber, type MapPoint } from "./teamMapGeometry";
import type { TeamSpawnPoint } from "./teamReferenceData";

function shuffle<T>(items: T[], random: () => number) {
  for (let end = items.length - 1; end > 0; end--) {
    const i = Math.floor(random() * (end + 1));
    [items[i], items[end]] = [items[end], items[i]];
  }
  return items;
}

// Detour polygons are convex. Inset the longest diagonal so both endpoints
// and every step between them stay inside this one sidewalk, even on a bridge.
function sidewalkPath(nav: WalkwayData, polygon: number[]) {
  const corners = polygon.slice(1).map(index => {
    const [x, y, z] = nav.vertices[index];
    return { x, y, z: z + 0.5 };
  });
  let a = corners[0], b = corners[0], length = 0;
  const center = { x: 0, y: 0, z: 0 };
  for (const p of corners) {
    center.x += p.x / corners.length;
    center.y += p.y / corners.length;
    center.z += p.z / corners.length;
    for (const q of corners) {
      const d = mapDistance(p, q);
      if (d > length) { a = p; b = q; length = d; }
    }
  }
  if (length < 1) return null;
  return [a, b].map(p => ({
    x: p.x * 0.8 + center.x * 0.2, y: p.y * 0.8 + center.y * 0.2, z: p.z * 0.8 + center.z * 0.2,
  }));
}

/** Preview only. CARLA chooses the actual free spawns, routes and speeds at runtime. */
export function backgroundActors(content: TeamObject, points: TeamSpawnPoint[], planner: ScenarioRoadPlanner,
  nav: WalkwayData | null | undefined, duration: number): CanvasActor[] {
  const { vehicles, pedestrians } = scenarioNpcCounts(content);
  if (!vehicles && (!pedestrians || !nav)) return [];
  const actors = castMembers(content);
  const ids = new Set(actors.map(actor => teamString(actor.id)));
  const route = teamObject(content.route), parameters = teamObject(content.parameters);
  const occupied = [route.start, ...actors.map(actor => actor.spawn)]
    .map(spawn => mapLocation(spawn, points, parameters)).filter(point => point !== null);
  const traffic = teamObject(content.traffic), cars = teamObject(traffic.npc_vehicles);
  const limit = mapNumber(route.speed_limit_kmh, parameters) ?? 30;
  const difference = mapNumber(cars.speed_difference_percent, parameters) ?? 0;
  const speed = Math.max(0, limit * (1 - difference / 100));
  // Bound long runs and large imports. Never join a lane ending to a random point.
  const metres = Math.min(1200, Math.max(0, duration * speed / 3.6));
  let seed = mapNumber(teamObject(content.execution).seed, parameters) ?? 42;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const result: CanvasActor[] = [];
  let serial = 0;
  const add = (kind: "vehicle" | "pedestrian", blueprint: string, path: MapPoint[], speed: number) => {
    let id: string;
    do { id = "background_" + ++serial; } while (ids.has(id));
    result.push({ id, kind, blueprint, path, speed, crossing: -1, delay: 0, min: 0, max: speed });
  };

  if (vehicles) {
    // The recorder excludes a 10 m radius around the ego and every authored actor.
    const free = points.filter(p => occupied.every(o => Math.hypot(p.x - o.x, p.y - o.y, p.z - (o.z ?? p.z)) > 10));
    const filter = teamString(cars.blueprint_filter, "vehicle.*");
    const models = carlaCarBlueprints.filter(id => filter.endsWith("*") ? id.startsWith(filter.slice(0, -1)) : id === filter);
    for (const start of shuffle(free, random)) {
      if (result.length >= Math.min(vehicles, 300)) break;
      const path = metres ? planner.followLane(start, metres) : [start];
      if (!path.length) continue;
      const model = models[Math.floor(random() * models.length)] ?? carlaCarBlueprints[0];
      add("vehicle", model, path, speed);
    }
  }
  if (pedestrians && nav) {
    const running = teamNumber(teamObject(traffic.pedestrians).running_probability, content);
    const sidewalks = nav.polygons.filter(p => p[0] === 1 && p.length >= 4);
    const target = result.length + Math.min(pedestrians, 300);
    for (const polygon of shuffle(sidewalks, random)) {
      if (result.length >= target) break;
      const path = sidewalkPath(nav, polygon);
      if (!path) continue;
      if (random() < 0.5) path.reverse();
      if (occupied.some(p => mapDistance(p, path[0]) < 1)) continue;
      const model = carlaPedestrians[Math.floor(random() * carlaPedestrians.length)];
      add("pedestrian", model.blueprint, path, random() < running ? 3 : 1.4);
    }
  }
  return result;
}
