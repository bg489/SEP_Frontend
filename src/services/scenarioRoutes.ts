import { teamObject, teamString, type TeamObject, type TeamJson } from "./teamContracts";
import { mapDistance, mapLocation, mapNumber, type MapPoint } from "./teamMapGeometry";
import type { TeamSpawnPoint } from "./teamReferenceData";
import { maxTrajectoryPoints, readTrajectorySpeed, defaultEgoBlueprint } from "./teamTrajectoryDraft";
import { clearTimedSpeed } from "./scenarioPlayback";

const list = (value: TeamJson | undefined) => Array.isArray(value) ? value : [];
const actors = (content: TeamObject) => list(content.actors).map(teamObject);
const events = (content: TeamObject) => list(content.events).map(teamObject);

function validLocation(value: TeamJson | undefined) {
  const loc = teamObject(value);
  return (typeof loc.spawn_point_index === "number" && Number.isInteger(loc.spawn_point_index) && loc.spawn_point_index >= 0)
    || (typeof loc.x === "number" && typeof loc.y === "number" && Number.isFinite(loc.x) && Number.isFinite(loc.y));
}

export function scenarioRouteIssue(content: TeamObject, vi = false): string | null {
  const { start, goal } = teamObject(content.route);
  if (!validLocation(start) || !validLocation(goal)) {
    return vi ? "Vẽ tuyến cho xe chính với điểm đầu và điểm cuối." : "Draw the main vehicle’s route with a start and an end point.";
  }
  const missing = actors(content).find(actor => !validLocation(actor.spawn));
  if (missing) {
    const name = teamString(missing.id, "NPC");
    return vi ? `Vẽ tuyến cho ${name} để đặt điểm xuất phát.` : `Draw a route for ${name} to set its starting position.`;
  }
  const legacy = actors(content).find(actor => "route" in actor);
  if (legacy) {
    const id = teamString(legacy.id, "NPC");
    return vi ? `Chọn ${id} và vẽ lại tuyến cũ để lưu theo định dạng mới.`
      : `Select ${id} and redraw its old route to save it in the new format.`;
  }
  return null;
}

export interface CanvasActor {
  id: string;
  blueprint: string;
  kind: "ego" | "vehicle" | "pedestrian" | "bicycle";
  path: MapPoint[];
  unresolvedStop?: boolean;
  speed: number;
  min: number;
  max: number;
  crossing: number;
  delay: number;
}

/** Ego routes use waypoints. The simulator takes NPC destinations from crossing events. */
export function canvasActors(content: TeamObject, points: TeamSpawnPoint[]): CanvasActor[] {
  const parameters = teamObject(content.parameters);
  const resolve = (locations: (TeamJson | undefined)[]) => {
    const path: MapPoint[] = [];
    for (const location of locations) {
      const point = mapLocation(location, points, parameters);
      // Newly added actors do not have a spawn yet. An explicit location
      // absent from this map, however, must not truncate a route silently.
      if (!point) return { path, unresolvedStop: location != null };
      path.push(point);
    }
    return { path };
  };
  const route = teamObject(content.route);
  const result: CanvasActor[] = [{
    id: "ego", kind: "ego", blueprint: teamString(teamObject(content.ego_vehicle).blueprint) || defaultEgoBlueprint,
    ...resolve([route.start, ...list(route.waypoints), route.goal]),
    speed: readTrajectorySpeed(content, "ego"), min: 5, max: 130, crossing: -1, delay: 0,
  }];
  const allEvents = events(content);
  const previews = teamObject(teamObject(content.extensions).canvasRoutes);
  for (const actor of actors(content)) {
    const id = teamString(actor.id), kind = actor.type;
    if (!id || (kind !== "vehicle" && kind !== "pedestrian" && kind !== "bicycle")) continue;
    const pedestrian = kind === "pedestrian";
    const crossing = allEvents.findIndex(event => event.actor_ref === id
      && event.type === (pedestrian ? "pedestrian_crossing" : "vehicle_crossing"));
    const params = teamObject(allEvents[crossing]?.params);
    const trigger = teamObject(allEvents[crossing]?.trigger);
    const destination = pedestrian ? teamObject(params.sync).point : params.destination;
    const speed = pedestrian ? mapNumber(params.speed_ms, parameters) ?? 1.4
      : mapNumber(params.speed_kmh, parameters) ?? mapNumber(actor.initial_speed_kmh, parameters) ?? (actor.behavior === "idle" ? 0 : 30);
    result.push({
      id, kind, blueprint: teamString(actor.blueprint), crossing, speed,
      ...resolve([actor.spawn, ...(destination ? [...list(previews[id]), destination] : list(actor.route))]),
      min: pedestrian ? 0.3 : crossing >= 0 ? 5 : 0, max: pedestrian ? 6 : crossing >= 0 ? 100 : 130,
      delay: trigger.type === "simulation_time" ? mapNumber(trigger.time_s, parameters) ?? 0 : 0,
    });
  }
  return result;
}

export function changeCanvasSpeed(content: TeamObject, actor: CanvasActor, speed: number): TeamObject {
  if (!Number.isFinite(speed) || speed < actor.min || speed > actor.max || speed === actor.speed) return content;
  if (actor.kind === "ego") {
    return { ...content, ego_vehicle: { ...teamObject(content.ego_vehicle), target_speed_kmh: speed } };
  }
  if (actor.crossing >= 0) {
    const field = actor.kind === "pedestrian" ? "speed_ms" : "speed_kmh";
    return { ...content, events: events(content).map((event, index) => index === actor.crossing
      ? { ...event, params: { ...teamObject(event.params), [field]: speed } } : event) };
  }
  if (actor.kind === "pedestrian") return content;
  return { ...content, actors: actors(content).map(entry => entry.id === actor.id
    ? { ...entry, initial_speed_kmh: speed } : entry) };
}

function toLocation(point: MapPoint): TeamObject {
  if (point.index !== undefined) return { spawn_point_index: point.index };
  return { x: point.x, y: point.y, z: point.z ?? 0.5 };
}

function nextEventId(existing: TeamObject[]) {
  const ids = new Set(existing.map(event => event.id));
  let index = 1;
  while (ids.has("crossing_" + index)) index++;
  return "crossing_" + index;
}

export function routeProblem(content: TeamObject, actor: CanvasActor, path: MapPoint[], points: TeamSpawnPoint[], vi: boolean) {
  if (path.length < 2) return vi ? "Chọn điểm đầu và điểm cuối." : "Choose a start and an end point.";
  const start = path[0], goal = path[path.length - 1];
  if (mapDistance(start, goal) < 0.1) return vi ? "Chọn điểm cuối khác điểm đầu." : "Choose an end point different from the start.";
  const route = teamObject(content.route);
  const tolerance = mapNumber(route.goal_tolerance_m) ?? 5;
  if (actor.kind === "ego" && path.length === 2 && Math.hypot(mapDistance(start, goal), (start.z ?? 0) - (goal.z ?? 0)) <= tolerance) {
    return vi ? `Chọn điểm cuối cách điểm đầu hơn ${tolerance} m.` : `Choose an end point more than ${tolerance} m from the start.`;
  }
  const others = actors(content).filter(entry => entry.id !== actor.id).map(entry => entry.spawn);
  if (actor.kind !== "ego") others.push(route.start);
  if (others.some(location => {
    const at = mapLocation(location, points, teamObject(content.parameters));
    return at && Math.hypot(mapDistance(at, start), (at.z ?? 0) - (start.z ?? 0)) < 1;
  })) return vi ? "Điểm xuất phát trùng với xe hoặc người khác." : "Another vehicle or pedestrian already starts here.";
  if (actor.kind !== "ego" && actor.crossing < 0 && events(content).length >= 20) {
    return vi ? "Kịch bản đã có đủ 20 sự kiện." : "This scenario already contains 20 events.";
  }
  return null;
}

export function applyCanvasRoute(content: TeamObject, actor: CanvasActor, path: MapPoint[]): TeamObject {
  if (path.length < 2 || path.length > maxTrajectoryPoints) return content;
  const start = toLocation(path[0]);
  const waypoints = path.slice(1, -1).map(toLocation);
  const goal = toLocation(path[path.length - 1]);
  if (actor.kind === "ego") return { ...clearTimedSpeed(content, actor.id), route: { ...teamObject(content.route), start, waypoints, goal } };
  const allActors = actors(content);
  const index = allActors.findIndex(entry => entry.id === actor.id);
  if (index < 0 || actor.kind === "bicycle") return content;
  const updatedActor: TeamObject = { ...allActors[index], spawn: start };
  // Older frontend drafts used actor.route, which the backend schema rejects.
  delete updatedActor.route;
  if (updatedActor.behavior === "autopilot" || !updatedActor.behavior) updatedActor.behavior = "scripted";
  allActors[index] = updatedActor;
  const allEvents = events(content);
  const pedestrian = actor.kind === "pedestrian";
  const existing = allEvents[actor.crossing];
  const params = { ...teamObject(existing?.params) };
  if (pedestrian) {
    params.speed_ms ??= actor.speed;
    params.sync = { ...teamObject(params.sync), point: goal };
  } else {
    params.speed_kmh ??= Math.min(100, Math.max(5, actor.speed || 30));
    params.destination = goal;
  }
  if (existing) allEvents[actor.crossing] = { ...existing, params };
  else {
    if (allEvents.length >= 20) return content;
    allEvents.push({
      id: nextEventId(allEvents), type: pedestrian ? "pedestrian_crossing" : "vehicle_crossing",
      actor_ref: actor.id, trigger: { type: "simulation_time", time_s: 0 }, params,
    });
  }
  // CARLA computes its own path to the crossing destination. Keep intermediate
  // sketch points exclusively as editor metadata, outside the executable data.
  const next: TeamObject = { ...content, actors: allActors, events: allEvents };
  const extensions = { ...teamObject(content.extensions) };
  const preview = { ...teamObject(extensions.canvasRoutes) };
  if (waypoints.length) preview[actor.id] = waypoints;
  else delete preview[actor.id];
  if (Object.keys(preview).length) extensions.canvasRoutes = preview;
  else delete extensions.canvasRoutes;
  if (Object.keys(extensions).length) next.extensions = extensions;
  else delete next.extensions;
  return clearTimedSpeed(next, actor.id);
}
