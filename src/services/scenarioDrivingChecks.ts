import { previewHz, type ActorMotion } from "./scenarioMotion";
import type { CanvasActor } from "./scenarioRoutes";
import type { LaneCrossing, SolidMarkings } from "./scenarioLaneMarkings";
import type { SignalStop } from "./scenarioSignals";
import type { scenarioSimulation } from "./scenarioSimulation";
import { mapDistance } from "./teamMapGeometry";
import { stillSpeedMs, stoppedAhead } from "./vehicleFreezing";

export interface DrivingRules {
  laneInvasion: boolean;
  redLight: boolean;
  freezing: boolean;
  freezingMaxStillS: number;
  routeGoalToleranceM: number;
}

export type DrivingRisk =
  | { kind: "lane_invasion"; actorId: string; at: number; crossing: LaneCrossing }
  | { kind: "red_light"; actorId: string; at: number; stop: SignalStop }
  | { kind: "freezing"; actorId: string; at: number; stillFor: number };

type Pose = NonNullable<ReturnType<ActorMotion["positionAt"]>>;
type Simulation = Pick<ReturnType<typeof scenarioSimulation>, "motions" | "stateAt" | "stops" | "warmup">;
const facingLightM = 30; // carla_recorder.py checks the next light along the route
const epsilon = 1e-7;

/** Inclusive runs of eligible ticks before the first freezing violation. */
export interface FreezingPeriod { startTick: number; endTick: number }

export function freezingTimerAt(periods: readonly FreezingPeriod[], time: number) {
  const tick = Math.floor(time * previewHz + epsilon);
  const period = periods.findLast(item => item.startTick <= tick);
  if (!period || tick > period.endTick) return;
  return { since: period.startTick / previewHz, seconds: (tick - period.startTick) / previewHz };
}

function blockedAt(ego: Pose, at: number, actors: readonly CanvasActor[], simulation: Simulation) {
  return actors.some(actor => {
    if (actor.kind === "ego") return false;
    const pose = simulation.motions.get(actor.id)?.positionAt(at);
    if (!pose) return false;
    const speedMs = actor.kind === "pedestrian" ? pose.speed : pose.speed / 3.6;
    return stoppedAhead(ego, pose, speedMs, "preview");
  });
}

// CARLA ScenarioRunner's RunningRedLightTest checks the vehicle tail against
// a directed stop line. signalStops already intersects the route with the
// correct lane at its elevation. Sweep the tail interval between physics ticks
// so even a fast car cannot jump across the line in a single tick.
function tailCrosses(previous: Pose, current: Pose, stop: SignalStop, extent: number) {
  return previous.distance - extent - 1 <= stop.distance &&
    current.distance - 0.8 * extent >= stop.distance;
}

// Limit yaw per metre using an estimated wheelbase (60% of length) and
// 35° steering. Wrap at ±180° to follow the shorter turn.
function boundedYaw(from: number, to: number, limit: number) {
  const delta = ((to - from) % 360 + 540) % 360 - 180;
  return from + Math.max(-limit, Math.min(limit, delta));
}

/** Run once per timeline edit, independent of frame rate, scrubbing or pauses. */
export function firstDrivingRisk(actors: readonly CanvasActor[], duration: number, rules: DrivingRules,
  simulation: Simulation, markings?: SolidMarkings, freezingPeriods?: FreezingPeriod[]): DrivingRisk | null {
  const ego = actors.find(actor => actor.kind === "ego");
  if (!ego || ego.path.length < 2 || duration <= 0) return null;
  const motion = simulation.motions.get(ego.id);
  const stops = simulation.stops.get(ego.id) ?? [];
  const stripes = rules.laneInvasion ? markings : undefined;
  if (!motion?.segments.length || (!stripes && !rules.freezing && (!rules.redLight || !stops.length))) return null;

  const extent = motion.segments[0].size[0];
  const yawPerMetre = Math.tan(35 * Math.PI / 180) * 180 / (Math.PI * 1.2 * extent);
  const goal = ego.path[ego.path.length - 1];
  const end = Math.min(duration, motion.arrival ?? duration);
  const warmupTicks = Math.max(0, Math.ceil(simulation.warmup * previewHz - epsilon));
  // The worker holds Ego still during warm-up. The map's clock starts at
  // release, so both signal overrides and stop-line crossings start at t=0.
  // Keep the existing grace period for lane invasion and freezing.
  const startTick = rules.redLight && stops.length ? 0 : warmupTicks;
  const endTick = Math.floor(end * previewHz + epsilon);
  let previous = motion.positionAt(Math.max(0, startTick - 1) / previewHz);
  let footprint = previous;
  let next = 0;
  let pending: { stop: SignalStop; entry: Pose; crossed: boolean } | undefined;
  let still: FreezingPeriod | undefined;

  for (let tick = startTick; previous && tick <= endTick; tick++) {
    const at = tick / previewHz;
    const pose = motion.positionAt(at);
    if (!pose) break;
    if (tick < warmupTicks) footprint = pose;
    else if (stripes && footprint && pose.distance > footprint.distance) {
      // GRP joins can change bearing by 35° in a single frame. Anticipate
      // the next two ticks when the turn would otherwise be too sharp, then
      // enforce the same steering limit from the previous pose.
      const ahead = motion.positionAt(at + 2 / previewHz) ?? pose;
      const target = boundedYaw(ahead.yaw, pose.yaw, (ahead.distance - pose.distance) * yawPerMetre);
      const yaw = boundedYaw(footprint.yaw, target, (pose.distance - footprint.distance) * yawPerMetre);
      const current = { ...pose, yaw };
      const crossing = stripes.crossing(footprint, current, extent, motion.segments[0].size[1]);
      if (crossing) return { kind: "lane_invasion", at, actorId: ego.id, crossing };
      footprint = current;
    }
    const speed = pose.speed / 3.6;
    const front = pose.distance + extent;
    while (next < stops.length && stops[next].distance < front - epsilon) {
      const stop = stops[next++];
      const before = previous.distance + extent;
      if (!rules.redLight || pending || before > stop.distance + epsilon) continue;
      // An override after the bumper has passed must not retroactively
      // turn a green crossing into a violation.
      const crossing = at - (front - stop.distance) / (front - before) / previewHz;
      if (simulation.stateAt(stop.signal, crossing).color === "red") {
        pending = { stop, entry: pose, crossed: false };
      }
    }
    if (pending) {
      // Match AutoScenarioX tools/carla_recorder.py judge_red_light. A car
      // creeping over the line and waiting there is not a confirmed run.
      if (simulation.stateAt(pending.stop.signal, at).color !== "red") pending = undefined;
      else {
        pending.crossed ||= tailCrosses(previous, pose, pending.stop, extent);
        if (pending.crossed && speed >= 0.5 && mapDistance(pose, pending.entry) >= 8) {
          if (rules.redLight) return { kind: "red_light", at, actorId: ego.id, stop: pending.stop };
          pending = undefined;
        }
      }
    }

    // An unconfirmed crossing can outlive the signal that controls Ego.
    // A spawn can place the bumper over the line while Ego's centre is still on it.
    const passed = stops[next - 1];
    const stop = passed && passed.distance >= pose.distance - epsilon ? passed : stops[next];
    if (tick >= warmupTicks && rules.freezing && speed < stillSpeedMs && mapDistance(pose, goal) > rules.routeGoalToleranceM &&
        !(stop && stop.distance - pose.distance <= facingLightM && simulation.stateAt(stop.signal, at).color === "red") &&
        !blockedAt(pose, at, actors, simulation)) {
      // Record short stops too, even when they never reach the failure threshold.
      if (!still) {
        still = { startTick: tick, endTick: tick };
        freezingPeriods?.push(still);
      }
      const stillFor = (tick - still.startTick) / previewHz;
      if (stillFor > rules.freezingMaxStillS) {
        return { kind: "freezing", at, actorId: ego.id, stillFor };
      }
      still.endTick = tick;
    } else still = undefined;
    previous = pose;
  }
  return null;
}
