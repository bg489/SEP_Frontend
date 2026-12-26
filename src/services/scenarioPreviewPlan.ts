import { actorAppearance } from "./scenarioComposer";
import { speedEdits } from "./scenarioPlayback";
import type { ScenarioRoadPlanner } from "./scenarioRoadPlanner";
import type { CanvasActor } from "./scenarioRoutes";
import type { createWalkways } from "./scenarioWalkways";
import type { TeamApiClient, TeamObject } from "./teamContracts";
import { referenceApi, type TeamMapDetail } from "./teamReferenceData";
import { maxScenarioTimeout } from "./teamScenarioTime";
import { trajectoryDuration } from "./teamTrajectoryPreview";

// A campaign often contains many versions on one map. Share the reference
// points with the read-only canvas, without sharing data between API clients.
const maps = new WeakMap<TeamApiClient, Map<string, Promise<TeamMapDetail>>>();

export function previewMap(client: TeamApiClient, name: string) {
  const cache = maps.get(client) ?? new Map<string, Promise<TeamMapDetail>>();
  maps.set(client, cache);
  const hit = cache.get(name);
  if (hit) return hit;
  const request = referenceApi(client).map(name).then(map => {
    if (map.mapName !== name || !map.spawnPoints?.length) throw new Error("Map points unavailable");
    return map;
  }).catch(error => {
    cache.delete(name);
    throw error;
  });
  cache.set(name, request);
  return request;
}

/** The editor and campaign estimates must use the same dense lanes and elapsed time. */
export function previewPlan(content: TeamObject, routes: CanvasActor[], planner: ScenarioRoadPlanner,
  walkways: ReturnType<typeof createWalkways> | null | undefined, durationSeconds?: number) {
  const actors = routes.map(a => {
    // Some templates only place a walker. Their event chooses a direction at
    // runtime, so there is no start-to-target segment to check yet.
    const walker = a.kind === "pedestrian";
    const cruise = a.kind === "vehicle" && a.path.length === 1 && !a.unresolvedStop
      && (a.speed > 0 || speedEdits(content, a).some(edit => edit.speed > 0));
    const path = a.unresolvedStop ? null : walker ? (a.path.length > 1 ? walkways?.previewPath(a.path) : a.path) : cruise
      ? planner.followLane(a.path[0], 2000) : planner.trace(a.path);
    return { ...a, ...actorAppearance(content, a.id), stops: a.path, path: path ?? [], unavailable: !path };
  });
  const drivers = actors.map(a => a.kind === "pedestrian" || a.stops.length < 2
    ? a : { ...a, path: planner.playbackPath(a.stops[0], a.path) });
  const routeTime = Math.max(0, ...drivers.map(a => a.path.length > 1
    ? trajectoryDuration(a.path, a.kind === "pedestrian" ? a.speed * 3.6 : a.speed) + a.delay : 0));
  const duration = Math.min(maxScenarioTimeout, durationSeconds && Number.isFinite(durationSeconds) && durationSeconds > 0
    ? durationSeconds : routeTime);
  return { actors, drivers, duration, routeTime };
}
