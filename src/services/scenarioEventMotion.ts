import { motionFromSegments, previewHz, scriptedMotion, type ActorMotion } from "./scenarioMotion";
import type { CanvasActor } from "./scenarioRoutes";
import { teamObject, teamString, type TeamObject } from "./teamContracts";
import { mapDistance, mapLocation, mapNumber, type MapPoint } from "./teamMapGeometry";
import type { TeamSpawnPoint } from "./teamReferenceData";
import { maxScenarioTimeout } from "./teamScenarioTime";

type Pose = NonNullable<ReturnType<ActorMotion["positionAt"]>>;
type CutInIssue = "side" | "ahead";
const rad = Math.PI / 180;
const isAction = (event: TeamObject) => event.type === "vehicle_cut_in" || event.type === "lead_vehicle_brake";

// Sample a dense lane in increasing distance order, even when it loops back on itself.
function laneCursor(path: MapPoint[]) {
  let i = 1, start = 0;
  return (distance: number) => {
    while (i < path.length) {
      const a = path[i - 1], b = path[i], length = mapDistance(a, b);
      if (distance < start + length) {
        const f = (distance - start) / length;
        return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, next: i };
      }
      start += length;
      i++;
    }
    return { ...path[path.length - 1], next: i };
  };
}

// Before its first action the scripted car can hold a gap from Ego. Mirror the
// worker's longitudinal projection and speed bounds (m/s, centre to centre).
function holdGap(actor: CanvasActor, ego: ActorMotion, duration: number, gap: number, cutting: boolean) {
  const locate = laneCursor(actor.path);
  return scriptedMotion(actor, duration, (at, distance) => {
    const main = ego.positionAt(at);
    if (!main) return { speed: actor.speed / 3.6 };
    const npc = locate(distance);
    const delta = (npc.x - main.x) * Math.cos(main.yaw * rad) + (npc.y - main.y) * Math.sin(main.yaw * rad);
    const speed = main.speed / 3.6, reference = Math.max(speed, actor.speed / 3.6);
    const desired = cutting ? gap : gap * speed;
    return { speed: Math.min(1.1 * reference, Math.max(cutting ? 0 : 0.7 * reference, speed - 0.5 * (delta - desired))) };
  });
}

function brake(actor: CanvasActor, pose: Pose, duration: number, params: TeamObject, parameters: TeamObject) {
  const decel = mapNumber(params.deceleration_ms2, parameters);
  if (!decel || decel < 0) return;
  const initial = pose.speed / 3.6;
  const target = Math.min(initial, Math.max(0, mapNumber(params.target_speed_kmh, parameters) ?? 0) / 3.6);
  const end = (initial - target) / decel;
  return scriptedMotion(actor, duration, at => at < end
    ? { speed: initial - at * decel, acceleration: -decel, end }
    : { speed: target, end: duration });
}

function cutIn(actor: CanvasActor, pose: Pose, main: Pose, route: MapPoint[], duration: number,
  params: TeamObject, parameters: TeamObject) {
  const gap = mapNumber(params.cut_in_gap_m, parameters);
  const seconds = mapNumber(params.lane_change_duration_s, parameters) ?? 2;
  if (!gap || gap < 0 || seconds <= 0) return;
  const cos = Math.cos(main.yaw * rad), sin = Math.sin(main.yaw * rad);
  const dx = pose.x - main.x, dy = pose.y - main.y;
  // CARLA's positive Y points right. "side" refers to the source lane.
  const side = dy * cos - dx * sin;
  if (params.side === "left" ? side >= 0 : side <= 0) return "side";
  const forward = gap + main.speed / 3.6 * seconds;
  if (dx * cos + dy * sin >= forward) return "ahead";
  const destination = { x: main.x + cos * forward, y: main.y + sin * forward, z: main.z };
  const next = laneCursor(route)(main.distance + forward).next;
  const path = [pose, destination, ...route.slice(next)];
  const speed = mapDistance(pose, destination) / seconds;
  const motion = scriptedMotion({ ...actor, path }, duration, at => at < seconds
    ? { speed, end: seconds } : { speed: Math.max(5, main.speed) / 3.6, end: duration });
  return { path, motion };
}

// Replace only the future. Frame rendering, scrubbing, collision and TTC all
// consume these same segments, including earlier actions on the same vehicle.
function spliceMotion(actor: CanvasActor, duration: number, prior: ActorMotion, at: number, distance: number, next: ActorMotion) {
  const segments = prior.segments.filter(s => s.start < at).map(s => s.end > at ? { ...s, end: at } : s);
  for (const s of next.segments) segments.push({ ...s, start: s.start + at, end: s.end + at, distance: s.distance + distance });
  return motionFromSegments(actor, duration, segments, next.arrival === null ? null : next.arrival + at);
}

function triggerTime(trigger: TeamObject, parameters: TeamObject, points: TeamSpawnPoint[], ego: ActorMotion,
  actors: readonly CanvasActor[], motions: ReadonlyMap<string, ActorMotion>, times: Map<string, number>, from: number, duration: number) {
  if (trigger.type === "simulation_time") return mapNumber(trigger.time_s, parameters);
  if (trigger.type === "after_event") {
    const prior = times.get(teamString(trigger.event_ref));
    return prior == null ? undefined : prior + (mapNumber(trigger.delay_s, parameters) ?? 0);
  }
  const location = trigger.type === "ego_distance_to_location" && mapLocation(trigger.location, points, parameters);
  const ref = teamString(trigger.actor_ref), target = motions.get(ref);
  const ttc = trigger.type === "time_to_collision";
  const threshold = mapNumber(ttc ? trigger.ttc_s : trigger.distance_m, parameters);
  if (threshold == null || (!location && !target)) return;
  const units = actors.find(a => a.id === ref)?.kind === "pedestrian" ? 1 : 3.6;
  for (let tick = Math.ceil(from * previewHz); tick <= duration * previewHz; tick++) {
    const at = tick / previewHz, main = ego.positionAt(at), other = target?.positionAt(at);
    const p = location || other;
    if (!main || !p) break;
    const dx = p.x - main.x, dy = p.y - main.y;
    const distance = Math.hypot(dx, dy, (p.z ?? main.z) - main.z);
    if (!ttc) {
      if (distance <= threshold) return at;
    } else if (other) {
      const vx = main.speed / 3.6 * Math.cos(main.yaw * rad) - other.speed / units * Math.cos(other.yaw * rad);
      const vy = main.speed / 3.6 * Math.sin(main.yaw * rad) - other.speed / units * Math.sin(other.yaw * rad);
      const closing = vx * dx + vy * dy;
      if (distance <= 1e-6 || (closing > 0 && distance * distance <= threshold * closing)) return at;
    }
  }
}

export function vehicleEventMotions(content: TeamObject, events: TeamObject[], actors: readonly CanvasActor[],
  points: TeamSpawnPoint[], duration: number, original: ReadonlyMap<string, ActorMotion>) {
  const vehicleEventIssues = new Map<string, CutInIssue>();
  const main = actors[0], ego = original.get(main.id);
  if (!ego || !events.some(isAction)) return { motions: original, vehicleEventIssues };
  duration = Math.min(maxScenarioTimeout, duration);
  const parameters = teamObject(content.parameters);
  const motions = new Map(original);
  const configs = Array.isArray(content.actors) ? content.actors.map(teamObject) : [];
  const routes = new Map<string, { path: MapPoint[]; offset: number }>();
  for (const actor of actors) {
    if (actor.kind !== "vehicle" || actor.crossing >= 0 || actor.path.length < 2) continue;
    const event = events.find(e => e.actor_ref === actor.id && isAction(e));
    if (!event) continue;
    const cutting = event.type === "vehicle_cut_in", trigger = teamObject(event.trigger);
    const gap = mapNumber(teamObject(event.params)[cutting ? "cut_in_gap_m" : "time_gap_s"], parameters);
    const config = configs.find(a => a.id === actor.id);
    if (cutting && (config?.behavior !== "scripted" || !mapNumber(config.initial_speed_kmh, parameters)
      || trigger.type === "ego_distance_to_actor" || trigger.type === "time_to_collision")) continue;
    if (gap && gap > 0) motions.set(actor.id, holdGap(actor, ego, duration, gap, cutting));
  }

  // Resolve in trigger order, including templates that brake after a cut-in.
  // A change to an actor's motion can change later distance and TTC triggers.
  const pending = new Set(events);
  const times = new Map<string, number>();
  let from = 0;
  while (pending.size) {
    let event: TeamObject | undefined, at = duration;
    for (const candidate of pending) {
      const time = triggerTime(teamObject(candidate.trigger), parameters, points, ego, actors, motions, times, from, at);
      if (time != null && time >= from && time < at) { at = time; event = candidate; }
    }
    if (!event) break;
    pending.delete(event);
    from = at;
    const id = teamString(event.id);
    const actor = actors.find(a => a.kind === "vehicle" && a.id === event.actor_ref);
    const head = ego.positionAt(at), prior = actor && motions.get(actor.id), pose = prior?.positionAt(at);
    if (actor && prior && pose && head && isAction(event)) {
      const params = teamObject(event.params);
      let path: MapPoint[], motion: ActorMotion | undefined;
      if (event.type === "vehicle_cut_in") {
        const cut = cutIn(actor, pose, head, main.path, duration - at, params, parameters);
        if (!cut) continue;
        if (typeof cut === "string") { vehicleEventIssues.set(id, cut); continue; }
        ({ path, motion } = cut);
      } else {
        const route = routes.get(actor.id) ?? { path: actor.path, offset: 0 };
        const next = laneCursor(route.path)(pose.distance - route.offset).next;
        path = [pose, ...route.path.slice(next)];
        motion = brake({ ...actor, path }, pose, duration - at, params, parameters);
        if (!motion) continue;
      }
      routes.set(actor.id, { path, offset: pose.distance });
      motions.set(actor.id, spliceMotion(actor, duration, prior, at, pose.distance, motion));
    }
    if (id) times.set(id, at);
  }
  return { motions, vehicleEventIssues };
}
