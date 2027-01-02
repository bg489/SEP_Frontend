import { collisionTime } from "./runTelemetry";
import type { CanvasActor } from "./scenarioRoutes";
import { buildMotion, type ActorMotion, type MotionSegment } from "./scenarioMotion";
import { firstDrivingRisk, type DrivingRisk, type DrivingRules, type FreezingPeriod } from "./scenarioDrivingChecks";
import type { SolidMarkings } from "./scenarioLaneMarkings";
import type { scenarioSimulation } from "./scenarioSimulation";
import { mapDistance } from "./teamMapGeometry";
import { stillSpeedMs, stoppedAhead } from "./vehicleFreezing";

interface ContactRules {
  collision: boolean;
  ttc: boolean;
  ttcThresholdS: number;
  estimated?: boolean;
}

export type PreviewRules = ContactRules & DrivingRules & { routeIncomplete?: boolean };

interface ContactRisk {
  at: number;
  actorId: string;
  kind: "collision" | "ttc";
  ttc?: number;
}

export type PreviewRisk = ContactRisk | DrivingRisk;
export type PlaybackRisk = PreviewRisk | { kind: "route_incomplete"; at: number; actorId: "ego" };

/** Keep TTC in the estimates, but play through braking into a queue so the
 * clock can reach freezing. Other near misses still pause playback. */
export function playbackPauses(events: PlaybackRisk[], motions: ReadonlyMap<string, ActorMotion>) {
  const [warning, violation] = events;
  if (warning?.kind !== "ttc" || violation?.kind !== "freezing") return events;
  const stoppedAt = violation.at - violation.stillFor;
  const ego = motions.get(violation.actorId)?.positionAt(stoppedAt);
  const lead = motions.get(warning.actorId)?.positionAt(stoppedAt);
  return ego && lead && stoppedAhead(ego, lead, lead.speed / 3.6, "preview") ? events.slice(1) : events;
}

type Segment = MotionSegment & { vx: number; vy: number; vz: number };

// Sweep the chord over the common interval. Cruise and stops are exact.
// Accelerating intervals are at most 50 ms (about 1 mm at normal braking).
function pose(segment: MotionSegment, time: number, end: number): Segment {
  const dt = time - segment.start;
  const ds = (segment.speed + segment.acceleration * dt / 2) * dt;
  const speed = segment.speed + segment.acceleration * (dt + (end - time) / 2);
  return { ...segment,
    x: segment.x + segment.cos * ds, y: segment.y + segment.sin * ds, z: segment.z + segment.slope * ds,
    vx: segment.cos * speed, vy: segment.sin * speed, vz: segment.slope * speed };
}

function extent(body: Segment, x: number, y: number) {
  return Math.abs(body.cos * x + body.sin * y) * body.size[0]
    + Math.abs(body.cos * y - body.sin * x) * body.size[1];
}

// Swept separating-axis test. Intersect the time intervals of overlap on
// both vehicles' axes and height, so fast passes cannot slip between frames.
function contactTime(a: Segment, b: Segment) {
  const dx = b.x - a.x, dy = b.y - a.y, vx = b.vx - a.vx, vy = b.vy - a.vy;
  let enter = 0, leave = Infinity;
  function overlap(distance: number, speed: number, limit: number) {
    if (Math.abs(speed) < 1e-9) return Math.abs(distance) <= limit;
    const t1 = (-limit - distance) / speed, t2 = (limit - distance) / speed;
    enter = Math.max(enter, Math.min(t1, t2));
    leave = Math.min(leave, Math.max(t1, t2));
    return enter <= leave;
  }
  function axis(x: number, y: number) {
    return overlap(dx * x + dy * y, vx * x + vy * y, extent(a, x, y) + extent(b, x, y));
  }
  if (!overlap(b.z - a.z, b.vz - a.vz, (a.size[2] + b.size[2]) / 2)
    || !axis(a.cos, a.sin) || !axis(-a.sin, a.cos)
    || !axis(b.cos, b.sin) || !axis(-b.sin, b.cos)) return null;
  return enter;
}

// The Oracle uses bounding circles for TTC, so a close crossing can trigger a
// warning even when the rectangular bodies just miss. Exclude separate lanes,
// actors moving apart and crossings on different decks from that extra case.
function closeCrossing(a: Segment, b: Segment, ttc: number) {
  const cross = a.vx * b.vy - a.vy * b.vx;
  if (Math.abs(cross) < 1e-9) return false;
  const dx = b.x - a.x, dy = b.y - a.y;
  if (dx * (b.vx - a.vx) + dy * (b.vy - a.vy) >= 0) return false;
  // Both vehicles must be approaching the same crossing, not following a
  // slight bend in neighbouring lanes that only intersect far in the future.
  const ta = (dx * b.vy - dy * b.vx) / cross;
  const tb = (dx * a.vy - dy * a.vx) / cross;
  if (ta < 0 || tb < 0) return false;
  const radius = a.size[0] + b.size[0];
  if (Math.abs(ta - ttc) * Math.hypot(a.vx, a.vy) > radius ||
      Math.abs(tb - ttc) * Math.hypot(b.vx, b.vy) > radius) return false;
  const dz = b.z - a.z + (b.vz - a.vz) * ttc;
  return Math.abs(dz) <= (a.size[2] + b.size[2]) / 2;
}

function checkInterval(ego: MotionSegment, other: MotionSegment, id: string, rules: ContactRules, duration: number): ContactRisk | null {
  const start = Math.max(ego.start, other.start), end = Math.min(duration, ego.end, other.end);
  if (end <= start) return null;
  const a = pose(ego, start, end), b = pose(other, start, end);
  const contact = contactTime(a, b);
  const collision = rules.collision && contact !== null && start + contact <= end ? start + contact : Infinity;
  if (rules.ttc && rules.ttcThresholdS > 0) {
    const ttc = collisionTime(a, b, a.size[0] + b.size[0]);
    if (ttc !== null && (contact !== null || closeCrossing(a, b, ttc))) {
      // The Oracle uses a strict threshold. Step just inside the warning
      // interval, bounded by the next direction change and any physical contact.
      const boundary = ttc - rules.ttcThresholdS;
      const limit = Math.min(end, collision) - start;
      const offset = boundary < 0 ? 0 : boundary + Math.min(0.01, (limit - boundary) / 2);
      if (boundary < limit && offset < limit) {
        return { kind: "ttc", at: start + offset, actorId: id, ttc: Math.max(0, ttc - offset) };
      }
    }
  }
  return Number.isFinite(collision) ? { kind: "collision", at: collision, actorId: id } : null;
}

/** Merge each NPC timeline with the ego's, stopping at the first predicted violation. */
export function firstPreviewRisk(actors: readonly CanvasActor[], duration: number, rules: ContactRules,
  motions?: ReadonlyMap<string, ActorMotion>): ContactRisk | null {
  const main = actors.find(actor => actor.kind === "ego");
  if (!main || !main.path.length || actors.length < 2 || duration <= 0 || (!rules.ttc && !rules.collision)) return null;
  const segments = (actor: CanvasActor) => (motions?.get(actor.id) ?? buildMotion(actor, duration)).segments;
  const ego = segments(main);
  let first: ContactRisk | null = null;
  for (const actor of actors) {
    if (actor === main) continue;
    const other = segments(actor);
    for (let i = 0, j = 0; i < ego.length && j < other.length;) {
      const a = ego[i], b = other[j];
      if (a.start >= duration || b.start >= duration || (first && Math.max(a.start, b.start) > first.at)) break;
      const risk = checkInterval(a, b, actor.id, rules, duration);
      if (risk) {
        if (!first || risk.at < first.at || (risk.at === first.at && risk.kind === "collision")) first = risk;
        break;
      }
      if (a.end <= b.end) i++;
      if (b.end <= a.end) j++;
    }
  }
  return first;
}

/** The same motion, light program and simulation clock drive both maps. */
export function firstSimulationRisk(actors: readonly CanvasActor[], duration: number, rules: PreviewRules,
  simulation: ReturnType<typeof scenarioSimulation>, markings?: SolidMarkings): PreviewRisk | null {
  const contact = firstPreviewRisk(actors, duration, rules, simulation.motions);
  const driving = firstDrivingRisk(actors, contact?.at ?? duration, rules, simulation, markings);
  return contact && (!driving || contact.at <= driving.at) ? contact : driving;
}

/** Evaluate each rule independently so an earlier warning cannot mask another rule. */
export function simulationRisksByRule(drivers: readonly CanvasActor[], duration: number, rules: PreviewRules,
  simulation: ReturnType<typeof scenarioSimulation>, markings?: SolidMarkings, freezingPeriods?: FreezingPeriod[]) {
  const events: PreviewRisk[] = [];
  if (rules.ttc) {
    const ttc = firstPreviewRisk(drivers, duration, { ...rules, collision: false }, simulation.motions);
    if (ttc) events.push(ttc);
  }
  const contact = rules.collision
    ? firstPreviewRisk(drivers, duration, { ...rules, ttc: false }, simulation.motions) : null;
  if (contact) events.push(contact);
  for (const key of ["redLight", "freezing", "laneInvasion"] as const) {
    if (!rules[key]) continue;
    // A stop caused by a recorded impact is not a second freezing fault.
    const until = key === "freezing" && contact ? contact.at : duration;
    const risk = firstDrivingRisk(drivers, until,
      { ...rules, redLight: false, freezing: false, laneInvasion: false, [key]: true }, simulation, markings, freezingPeriods);
    if (risk) events.push(risk);
  }
  return events.sort((a, b) => a.at - b.at);
}

/** All previews judge distance to the goal only at timeout. */
export function editorPlaybackRisks(drivers: readonly CanvasActor[], duration: number, rules: PreviewRules,
  simulation: ReturnType<typeof scenarioSimulation>, markings?: SolidMarkings, freezingPeriods?: FreezingPeriod[]): PlaybackRisk[] {
  const events: PlaybackRisk[] = simulationRisksByRule(drivers, duration, rules, simulation, markings, freezingPeriods);
  const ego = drivers.find(actor => actor.kind === "ego");
  if (rules.routeIncomplete && duration > 0 && ego && ego.path.length >= 2) {
    const end = simulation.motions.get(ego.id)?.positionAt(duration);
    if (end && mapDistance(end, ego.path[ego.path.length - 1]) > rules.routeGoalToleranceM) {
      // A scripted actor blocking a stationary Ego is a route warning in
      // CARLA, not a failing prediction. Freezing is checked independently.
      const blocked = end.speed / 3.6 < stillSpeedMs && drivers.some(actor => {
        if (actor === ego) return false;
        const pose = simulation.motions.get(actor.id)?.positionAt(duration);
        return pose && stoppedAhead(end, pose, actor.kind === "pedestrian" ? pose.speed : pose.speed / 3.6, "preview");
      });
      if (!blocked) events.push({ kind: "route_incomplete", at: duration, actorId: "ego" });
    }
  }
  return events;
}
