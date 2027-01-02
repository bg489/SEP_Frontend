import { mapChoiceIds } from "../data/mapNames";
import { egoSpeedSettings, previewEgoBrakeAt } from "./scenarioPlayback";
import { mapNumber } from "./teamMapGeometry";
import { fallbackEgoSpeedKmh } from "./teamTrajectoryDraft";
import { defaultWeatherPreset, scenarioWeather } from "./teamScenarioWeather";
import { teamObject, teamString, type TeamDraft, type TeamJson, type TeamMap, type TeamObject, type TeamValidation } from "./teamContracts";

// PostgreSQL jsonb can return object keys in a different order. Array order matters for routes.
export function sameScenario(left: TeamJson, right: TeamJson): boolean {
  if (left === right) return true;
  if (!left || !right || typeof left !== "object" || typeof right !== "object") return false;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length
      && left.every((value, i) => sameScenario(value, right[i]));
  }
  return Object.keys(left).length === Object.keys(right).length
    && Object.keys(left).every(key => Object.hasOwn(right, key) && sameScenario(left[key], right[key]));
}

export function matchesValidation(saved: TeamDraft, current: TeamDraft, report: TeamValidation) {
  return saved.scenarioId === current.scenarioId && current.scenarioId === report.scenarioId
    && current.lastValidationReportId === report.id && saved.rowVersion === current.rowVersion
    && saved.baseVersionId === current.baseVersionId && sameScenario(saved.content, current.content);
}

export const fallbackVehicle = "vehicle.tesla.model3";
export const supportedVehicle = /^vehicle\.[a-z0-9_]+\.[a-z0-9_]+$/;
export const supportedWalker = /^walker\.pedestrian\.[0-9]{4}$/;

export function initialTown(maps: TeamMap[]) {
  const choices = mapChoiceIds(maps.map(item => item.mapName));
  return choices.includes("Town03") ? "Town03" : choices[0] ?? "Town03";
}

// The profile POST has no map or vehicle fields. Apply these to the revisioned draft.
// Straight stretches on the installed CARLA maps. On Town04 and Town10HD
// spawn points 0 and 1 are inside the five-metre goal radius.
export function defaultRoute(name: string, count?: number) {
  const routes: Record<string, [number, number]> = {
    Town01: [50, 243], Town02: [93, 43], Town03: [125, 104],
    Town04: [78, 89], Town05: [76, 239], Town10HD: [121, 48],
    Town01_Opt: [49, 242], Town02_Opt: [93, 43], Town03_Opt: [0, 181],
    Town04_Opt: [266, 277], Town05_Opt: [192, 152], Town10HD_Opt: [105, 52],
  };
  const pair = routes[name];
  const [start, goal] = pair && (count === undefined || Math.max(...pair) < count) ? pair : [0, 1];
  return { start: { spawn_point_index: start }, goal: { spawn_point_index: goal } };
}

export function newScenarioContent(name: string, mapName: string, count?: number): TeamObject {
  const speed = 60;
  return {
    schema_version: "1.0",
    metadata: { name, category: "free_driving" },
    source: { type: "manual" },
    map: { name: mapName },
    route: { ...defaultRoute(mapName, count), speed_limit_kmh: speed },
    ego_vehicle: { blueprint: fallbackVehicle, target_speed_kmh: speed },
    traffic: {}, actors: [], events: [], parameters: {},
    weather: { preset: defaultWeatherPreset },
    execution: { seed: 42, timeout_s: 15 },
  };
}

// Flow 2 reads route.speed_limit_kmh. A lowered speed must replace a stale peak.
export function highestEgoSpeedKmh(content: TeamObject): number | undefined {
  const ego = teamObject(content.ego_vehicle);
  const parameters = teamObject(content.parameters);
  const { min, max } = egoSpeedSettings;
  let peak = 0;
  for (const setting of [ego.initial_speed_kmh, ego.target_speed_kmh]) {
    const speed = mapNumber(setting, parameters);
    if (speed !== undefined && speed <= max) peak = Math.max(peak, speed);
  }
  return peak >= min ? peak : undefined;
}

// Remove only discontinued map settings. Existing light overrides, Oracle
// selection and other extension data must survive a draft edit.
function withoutLegacyMotion(content: TeamObject): TeamObject {
  const extensions = { ...teamObject(content.extensions) };
  const playback = { ...teamObject(extensions.canvasPlayback) };
  if (!("canvasRoutes" in extensions) && !("speeds" in playback)) return content;
  delete extensions.canvasRoutes;
  if ("speeds" in playback && previewEgoBrakeAt(content) === undefined) {
    delete playback.speeds;
    if (Object.keys(playback).length) extensions.canvasPlayback = playback;
    else delete extensions.canvasPlayback;
  }
  const result = { ...content };
  if (Object.keys(extensions).length) result.extensions = extensions;
  else delete result.extensions;
  return result;
}

// Preserve hidden template, import and parameter data when completing the editor payload.
export function completeScenario(content: TeamObject, name: string, category: string): TeamObject {
  const metadata = teamObject(content.metadata);
  const route = teamObject(content.route);
  // Legacy drafts without Ego speed settings keep their explicit route limit.
  // If both are missing use the same default as the 2D preview.
  const limit = highestEgoSpeedKmh(content) ?? route.speed_limit_kmh ?? fallbackEgoSpeedKmh;
  return {
    ...withoutLegacyMotion(content),
    ...(content.route ? { route: { ...route, speed_limit_kmh: limit } } : {}),
    schema_version: content.schema_version ?? "1.0",
    metadata: { ...metadata, name: teamString(metadata.name).trim() || name, category: metadata.category || category },
    source: content.source ?? { type: "manual" },
    weather: scenarioWeather(content),
    ego_vehicle: { blueprint: fallbackVehicle, ...teamObject(content.ego_vehicle) },
    execution: { seed: 42, timeout_s: 15, ...teamObject(content.execution) },
  };
}

export function castMembers(content: TeamObject) {
  return Array.isArray(content.actors) ? content.actors.map(teamObject) : [];
}

export function editableActors(content: TeamObject) {
  return castMembers(content).filter(actor => ["vehicle", "pedestrian", "bicycle"].includes(teamString(actor.type)));
}

// Keep a generated NPC's label and colour stable when another NPC is deleted.
// Imported actors keep their original names in the picker and on the map.
const npcColors = ["#ee750b", "#8c49cc", "#008677", "#cf366f", "#4454b6", "#719915", "#bd5028", "#147f9c"];

export function actorAppearance(content: TeamObject, id: string) {
  if (id === "ego") return { label: "Ego", color: "#0876e4" };
  const serial = /^npc_([1-9]\d*)$/.exec(id)?.[1];
  // Imported actors can coexist with generated npc_1 ... npc_50. Assign them
  // a separate set of hues even when they appear first in the array.
  const index = serial ? Number(serial) - 1
    : 50 + editableActors(content).filter(actor => !/^npc_[1-9]\d*$/.test(teamString(actor.id))).findIndex(actor => actor.id === id);
  return {
    label: serial ? `NPC ${serial}` : id,
    color: npcColors[index] ?? `hsl(${Math.round(index * 137.5) % 360} 75% 42%)`,
  };
}

// The schema permits 50 actors and 20 events. Each newly drawn NPC needs a
// crossing event, including those whose model is selected but not yet placed.
export function npcCapacityIssue(content: TeamObject, vi: boolean, adding = true) {
  const actors = castMembers(content);
  if (actors.length + Number(adding) > 50) {
    return vi ? "Kịch bản đã có đủ 50 đối tượng." : "The scenario has reached its limit of 50 actors.";
  }
  return eventCapacityIssue(content, vi, adding);
}

export function eventCapacityIssue(content: TeamObject, vi: boolean, adding = true, placingId?: string) {
  const events = Array.isArray(content.events) ? content.events.map(teamObject) : [];
  const unplaced = castMembers(content).filter(actor => actor.id !== placingId &&
    (actor.type === "vehicle" || actor.type === "pedestrian") && !actor.spawn
    && !events.some(event => event.actor_ref === actor.id
      && event.type === (actor.type === "vehicle" ? "vehicle_crossing" : "pedestrian_crossing")));
  if (events.length + unplaced.length + Number(adding) > 20) {
    return vi ? "Mỗi tuyến NPC cần một sự kiện. Kịch bản chỉ cho phép 20 sự kiện."
      : "Each NPC route needs an event. A scenario can have up to 20 events.";
  }
  return null;
}

export function nextNpcId(content: TeamObject) {
  const taken = new Set(castMembers(content).map(actor => actor.id));
  let n = 1;
  while (taken.has("npc_" + n)) n++;
  return "npc_" + n;
}

// Removing a crossing or actor also invalidates actions triggered by that event.
export function removeActions(content: TeamObject, shouldRemove: (action: TeamObject) => boolean) {
  const actions = Array.isArray(content.events) ? content.events.map(teamObject) : [];
  const removed = new Set(actions.filter(shouldRemove));
  let previousSize = -1;
  while (removed.size !== previousSize) {
    previousSize = removed.size;
    const ids = new Set([...removed].map(item => item.id).filter(Boolean));
    for (const action of actions) {
      if (ids.has(teamObject(action.trigger).event_ref)) removed.add(action);
    }
  }
  return actions.filter(action => !removed.has(action));
}

export function chooseActor(content: TeamObject, id: string, blueprint: string): TeamObject {
  if (id === "ego") {
    if (!supportedVehicle.test(blueprint)) return content;
    return { ...content, ego_vehicle: { ...teamObject(content.ego_vehicle), blueprint } };
  }
  const actors = castMembers(content);
  const actor = actors.find(item => item.id === id);
  if (!actor && (!blueprint || npcCapacityIssue(content, false))) return content;
  if (blueprint && !supportedVehicle.test(blueprint) && !supportedWalker.test(blueprint)) return content;
  const type = supportedWalker.test(blueprint) ? "pedestrian" : "vehicle";
  if (actor && blueprint && (actor.type === type || (actor.type === "bicycle" && type === "vehicle"))) {
    return { ...content, actors: actors.map(item => item.id === id ? { ...item, blueprint, type } : item) };
  }
  // A new type cannot reuse the previous actor's crossing event or coordinates.
  const replacement = { id, type, blueprint };
  const updated = !blueprint ? actors.filter(item => item.id !== id)
    : actor ? actors.map(item => item.id === id ? replacement : item) : [...actors, replacement];
  const next = { ...withoutLegacyMotion(content), actors: updated };
  if (actor && Array.isArray(content.events)) {
    return { ...next, events: removeActions(content, event =>
      event.actor_ref === id || teamObject(event.trigger).actor_ref === id) };
  }
  return next;
}

export function changeTown(content: TeamObject, name: string, count?: number): TeamObject {
  if (name === teamObject(content.map).name) return content;
  const { waypoints: _waypoints, ...route } = teamObject(content.route);
  const extensions = { ...teamObject(content.extensions) };
  delete extensions.canvasRoutes;
  delete extensions.canvasPlayback;
  return {
    ...content, map: { name },
    route: { ...route, ...defaultRoute(name, count) },
    ...(content.extensions ? { extensions } : {}),
    actors: castMembers(content).map(actor => {
      if (actor.type === "static_obstacle") return actor;
      const { spawn: _spawn, ...unplaced } = actor;
      return unplaced;
    }),
    events: removeActions(content, event =>
      ["vehicle_crossing", "pedestrian_crossing", "lead_vehicle_brake", "vehicle_cut_in", "traffic_light_override"].includes(teamString(event.type))),
  };
}
