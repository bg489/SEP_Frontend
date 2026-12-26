import { loadScenarioRoads } from "./loadScenarioRoads";
import { collisionTime } from "./runTelemetry";
import { castMembers } from "./scenarioComposer";
import { firstDrivingRisk } from "./scenarioDrivingChecks";
import type { SolidMarkings } from "./scenarioLaneMarkings";
import { previewHz, type ActorMotion } from "./scenarioMotion";
import { scenarioNpcCounts } from "./scenarioNpcCounts";
import { previewMap, previewPlan } from "./scenarioPreviewPlan";
import { firstPreviewRisk, type PreviewRisk } from "./scenarioPreviewRisk";
import { routeProjection } from "./scenarioRouteMap";
import { canvasActors, type CanvasActor } from "./scenarioRoutes";
import { scenarioSignals } from "./scenarioSignals";
import { scenarioSimulation } from "./scenarioSimulation";
import { createWalkways, loadWalkways } from "./scenarioWalkways";
import { teamNumber, teamObject, teamString, type TeamApiClient, type TeamExecutionPackage, type TeamObject } from "./teamContracts";
import { mapNumber } from "./teamMapGeometry";
import type { OracleConfig } from "./teamOperations";
import { isOracleCheckEnabled, scenarioOracle } from "./teamScenarioOracle";
import { TeamScenarioService } from "./teamScenarios";

export interface PreviewSummary {
  objects?: number;
  timeoutSeconds?: number;
  publishedAt?: string;
  risks?: string[];
  error?: string;
}

const packages = new WeakMap<TeamApiClient, Map<string, Promise<TeamExecutionPackage>>>();
const estimates = new WeakMap<TeamExecutionPackage, { client: TeamApiClient; key: string; risks: Promise<string[]> }>();

/** Fetch the selected immutable version, never a newer draft or latest version. */
export function previewPackage(client: TeamApiClient, versionId: string) {
  const cache = packages.get(client) ?? new Map<string, Promise<TeamExecutionPackage>>();
  packages.set(client, cache);
  const hit = cache.get(versionId);
  if (hit) return hit;
  const request = new TeamScenarioService(client).executionPackage(versionId).then(data => {
    if (data.scenarioVersionId !== versionId || !data.resolvedContent) throw new Error("Version unavailable");
    if (!data.runnable) cache.delete(versionId);
    return data;
  }).catch(error => {
    cache.delete(versionId);
    throw error;
  });
  if (cache.size >= 200) cache.delete(cache.keys().next().value!);
  cache.set(versionId, request);
  return request;
}

export function previewObjects(content: TeamObject) {
  const { vehicles, pedestrians } = scenarioNpcCounts(content);
  return 1 + castMembers(content).length + vehicles + pedestrians;
}

export function speedThreshold(content: TeamObject, oracle?: OracleConfig) {
  const limit = mapNumber(teamObject(content.route).speed_limit_kmh, teamObject(content.parameters));
  if (!oracle || !limit || limit < 0 || !Number.isFinite(oracle.speedingToleranceKmh)
    || !Number.isFinite(oracle.speedingMinDurationS)) return undefined;
  return limit + oracle.speedingToleranceKmh;
}

// OracleEvaluator requires one continuous interval strictly over the threshold.
function speedingAt(motion: ActorMotion, limit: number, seconds: number, duration: number) {
  let start: number | undefined;
  const end = Math.min(duration, motion.arrival ?? duration);
  for (let tick = 0; tick <= end * previewHz; tick++) {
    const time = tick / previewHz;
    if ((motion.positionAt(time)?.speed ?? 0) <= limit) start = undefined;
    else {
      start ??= time;
      if (time - start > seconds + 1e-8) return time;
    }
  }
}

type Simulation = ReturnType<typeof scenarioSimulation>;
type Prediction = PreviewRisk | { kind: "speeding"; at: number };

/** Check each enabled rule independently. A TTC warning must not mask a collision. */
export function previewPredictions(content: TeamObject, oracle: OracleConfig | undefined, drivers: readonly CanvasActor[],
  duration: number, simulation: Simulation, markings?: SolidMarkings) {
  const rules = scenarioOracle(oracle ? [oracle] : []).rules;
  const events: Prediction[] = [];
  if (rules.ttc) {
    const ttc = firstPreviewRisk(drivers, duration, { ...rules, collision: false }, simulation.motions);
    if (ttc) events.push(ttc);
  }
  if (rules.collision) {
    const contact = firstPreviewRisk(drivers, duration, { ...rules, ttc: false }, simulation.motions);
    if (contact) events.push(contact);
  }
  for (const key of ["redLight", "freezing", "laneInvasion"] as const) {
    if (!rules[key]) continue;
    const risk = firstDrivingRisk(drivers, duration,
      { ...rules, redLight: false, freezing: false, laneInvasion: false, [key]: true }, simulation, markings);
    if (risk) events.push(risk);
  }
  const limit = speedThreshold(content, oracle);
  const ego = simulation.motions.get("ego");
  if (ego && oracle && limit !== undefined && isOracleCheckEnabled(oracle, "speeding")) {
    const at = speedingAt(ego, limit, oracle.speedingMinDurationS, duration);
    if (at !== undefined) events.push({ kind: "speeding", at });
  }
  return events.sort((a, b) => a.at - b.at);
}

export function previewTelemetry(drivers: readonly CanvasActor[], simulation: Simulation, time: number) {
  const motion = simulation.motions.get("ego");
  const ego = motion?.positionAt(time);
  if (!motion || !ego) return {};
  const segment = motion.segments.find(s => s.end > time);
  const velocity = (pose: typeof ego, speed: number) => {
    const rad = pose.yaw * Math.PI / 180;
    return { ...pose, vx: speed * Math.cos(rad), vy: speed * Math.sin(rad) };
  };
  const main = velocity(ego, ego.speed / 3.6);
  let ttc: number | undefined;
  for (const driver of drivers) {
    if (driver.kind === "ego" || !segment) continue;
    const other = simulation.motions.get(driver.id);
    const at = other?.positionAt(time);
    const size = other?.segments[0]?.size;
    if (!size || !at || Math.abs(at.z - ego.z) > (size[2] + segment.size[2]) / 2) continue;
    const npc = velocity(at, driver.kind === "pedestrian" ? at.speed : at.speed / 3.6);
    const seconds = collisionTime(main, npc, segment.size[0] + size[0]);
    if (seconds !== null && (ttc === undefined || seconds < ttc)) ttc = seconds;
  }
  return { speed: ego.speed, acceleration: segment?.acceleration ?? 0, ttc };
}

async function campaignRisks(client: TeamApiClient, data: TeamExecutionPackage, oracle?: OracleConfig) {
  const content = data.resolvedContent;
  const name = teamString(teamObject(content.map).name);
  if (!data.runnable || !name) throw new Error("Scenario unavailable");
  const [map, planner] = await Promise.all([previewMap(client, name), loadScenarioRoads(name)]);
  const points = map.spawnPoints;
  const routes = canvasActors(content, points);
  const walkways = routes.some(a => a.kind === "pedestrian" && a.path.length > 1)
    ? createWalkways(await loadWalkways(name), routeProjection(name, points)) : undefined;
  const plan = previewPlan(content, routes, planner, walkways, teamNumber(teamObject(content.execution).timeout_s));
  if (plan.actors.some(a => a.unavailable) || plan.drivers[0].path.length < 2 || !plan.duration) {
    throw new Error("Route unavailable");
  }
  // Background traffic has random spawns. The canvas also excludes these
  // illustrative vehicles from deterministic checks.
  const simulation = scenarioSimulation(content, plan.drivers, [], points, scenarioSignals(name), plan.duration);
  return previewPredictions(content, oracle, plan.drivers, plan.duration, simulation, planner.markings).map(r => r.kind);
}

export async function previewSummary(client: TeamApiClient, versionId: string, oracle?: OracleConfig,
  metrics = true): Promise<PreviewSummary> {
  const row: PreviewSummary = {};
  try {
    const data = await previewPackage(client, versionId);
    const content = data.resolvedContent;
    row.objects = previewObjects(content);
    row.timeoutSeconds = mapNumber(teamObject(content.execution).timeout_s, teamObject(content.parameters));
    row.publishedAt = data.publishedAt;
    if (!metrics) return row;
    const key = JSON.stringify(oracle ?? null);
    let cached = estimates.get(data);
    if (!cached || cached.client !== client || cached.key !== key) {
      const risks = campaignRisks(client, data, oracle).catch(error => {
        if (estimates.get(data)?.risks === risks) estimates.delete(data);
        throw error;
      });
      cached = { client, key, risks };
      estimates.set(data, cached);
    }
    row.risks = await cached.risks;
  } catch {
    row.error = "unavailable";
  }
  return row;
}
