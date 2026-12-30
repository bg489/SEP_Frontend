import { teamObject, type TeamJson, type TeamObject } from "./teamContracts";
import { mapDistance, mapLocation, mapNumber, type MapPoint } from "./teamMapGeometry";
import type { TeamSpawnPoint } from "./teamReferenceData";
import { schemaUpdate } from "./teamSchemaEditor";

export type TrajectoryVehicle = "ego" | "npc";
export const maxTrajectoryPoints = 52;
export const defaultEgoBlueprint = "vehicle.tesla.model3";
export const fallbackEgoSpeedKmh = 30;

export function trajectoryNpcIndex(content: TeamObject) {
  const actors = Array.isArray(content.actors) ? content.actors.map(teamObject) : [];
  const routed = actors.findIndex(actor => actor.type === "vehicle" && Array.isArray(actor.route) && actor.route.length > 0);
  return routed >= 0 ? routed : actors.findIndex(actor => actor.type === "vehicle");
}

const locationRef = (point: TeamSpawnPoint) => ({ spawn_point_index: point.index });
const entries = (value: TeamJson | undefined) => Array.isArray(value) ? value : [];

export function readTrajectory(content: TeamObject, vehicle: TrajectoryVehicle, mapPoints: TeamSpawnPoint[]): MapPoint[] {
  const route = teamObject(content.route);
  const npc = teamObject(entries(content.actors)[trajectoryNpcIndex(content)]);
  // Older NPC sketches may include intermediate points. Only Ego uses waypoints.
  const locations = vehicle === "ego" ? [route.start, ...entries(route.waypoints), route.goal] : [npc.spawn, ...entries(npc.route).slice(-1)];
  const parameters = teamObject(content.parameters);
  const resolved = locations.map(location => mapLocation(location, mapPoints, parameters));
  if (locations.length > 1 && resolved.some(point => !point)) return [];
  return resolved.filter((point): point is MapPoint => point !== null);
}

export function readTrajectorySpeed(content: TeamObject, vehicle: TrajectoryVehicle) {
  const parameters = teamObject(content.parameters);
  if (vehicle === "ego") {
    const ego = teamObject(content.ego_vehicle);
    const speed = mapNumber(ego.target_speed_kmh, parameters) ?? mapNumber(ego.initial_speed_kmh, parameters);
    return speed && speed >= 5 ? speed : fallbackEgoSpeedKmh;
  }
  return mapNumber(teamObject(entries(content.actors)[trajectoryNpcIndex(content)]).initial_speed_kmh, parameters) ?? 0;
}

export function setTrajectorySpeed(content: TeamObject, vehicle: TrajectoryVehicle, speed: number) {
  if (vehicle === "ego") {
    const ego = { ...teamObject(content.ego_vehicle), target_speed_kmh: speed, initial_speed_kmh: speed };
    return { ...content, ego_vehicle: ego };
  }
  const index = trajectoryNpcIndex(content);
  return index < 0 ? content : schemaUpdate(content, ["actors", index, "initial_speed_kmh"], speed);
}

export function saveTrajectory(content: TeamObject, vehicle: TrajectoryVehicle, points: TeamSpawnPoint[]) {
  if (points.length < 2 || points.length > maxTrajectoryPoints) return content;
  const [start, ...rest] = points.map(locationRef);
  if (vehicle === "ego") {
    const goal = rest[rest.length - 1];
    return { ...content, route: { ...teamObject(content.route), start, waypoints: rest.slice(0, -1), goal } };
  }
  const index = trajectoryNpcIndex(content);
  if (index < 0) return content;
  const actor = teamObject(entries(content.actors)[index]);
  return schemaUpdate(content, ["actors", index], { ...actor, spawn: start, route: rest.slice(-1) });
}

export function setNpcBlueprint(content: TeamObject, blueprint: string, mapPoints: TeamSpawnPoint[]) {
  const index = trajectoryNpcIndex(content);
  if (index >= 0) return schemaUpdate(content, ["actors", index, "blueprint"], blueprint);
  const actors = entries(content.actors);
  const parameters = teamObject(content.parameters);
  const egoStart = teamObject(content.route).start;
  const occupied = [egoStart, ...actors.map(actor => teamObject(actor).spawn)]
    .map(value => mapLocation(value, mapPoints, parameters)).filter((point): point is MapPoint => point !== null);
  const spawn = mapPoints.find(point => occupied.every(position => mapDistance(position, point) >= 5));
  if (!spawn) return content;
  const ids = new Set(actors.map(actor => teamObject(actor).id));
  let suffix = 1;
  while (ids.has(suffix === 1 ? "npc" : `npc_${suffix}`)) suffix++;
  return {
    ...content,
    actors: [...actors, { id: suffix === 1 ? "npc" : `npc_${suffix}`, type: "vehicle", blueprint, spawn: locationRef(spawn), behavior: "idle", initial_speed_kmh: 30 }],
  };
}
