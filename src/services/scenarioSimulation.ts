import type { CanvasActor } from "./scenarioRoutes";
import { vehicleEventMotions } from "./scenarioEventMotion";
import { buildMotions, previewHz, queueStops, type ActorMotion } from "./scenarioMotion";
import { signalStops, type SignalStop, type TrafficSignal } from "./scenarioSignals";
import { signalProgram, type LightEdit } from "./scenarioPlayback";
import { teamObject, teamString, type TeamObject } from "./teamContracts";
import { mapLocation, mapNumber, type MapPoint } from "./teamMapGeometry";
import type { TeamSpawnPoint } from "./teamReferenceData";

function controls(stops: SignalStop[], stateAt: ReturnType<typeof signalProgram>) {
  return stops.map(({ signal, distance, lane }) => ({
    distance, lane, stateAt: (at: number) => stateAt(signal, at).color,
  }));
}

export type LightTrigger = LightEdit & { eventId: string };

// CARLA measures a sphere around the trigger location, not distance along the route.
export function firstApproach(motion: ActorMotion, location: MapPoint, radius: number, until: number) {
  for (let tick = 0; tick <= until * previewHz; tick++) {
    const pos = motion.positionAt(tick / previewHz);
    if (!pos) break;
    if (Math.hypot(pos.x - location.x, pos.y - location.y, pos.z - (location.z ?? 0.5)) <= radius) {
      return tick / previewHz;
    }
  }
}

// Resolve "next_on_route" at its trigger, not once at page load.
// Use a real stop line ahead. Never invent a light at an unregulated crossing.
function scriptedLights(content: TeamObject, events: TeamObject[], points: TeamSpawnPoint[], stops: SignalStop[],
  motion: ActorMotion, duration: number, previous: LightTrigger[]) {
  const result: LightTrigger[] = [];
  const parameters = teamObject(content.parameters);
  for (const event of events) {
    if (event.type !== "traffic_light_override" || !stops.length) continue;
    const params = teamObject(event.params), trigger = teamObject(event.trigger);
    const seconds = mapNumber(params.duration_s, parameters), color = params.state;
    if (!seconds || seconds < 0 || (color !== "red" && color !== "yellow" && color !== "green")) continue;
    let at: number | undefined;
    if (trigger.type === "simulation_time") at = mapNumber(trigger.time_s, parameters);
    if (trigger.type === "after_event") {
      const prior = previous.find(edit => edit.eventId === trigger.event_ref);
      const delay = mapNumber(trigger.delay_s, parameters);
      if (prior && delay != null) at = prior.at + delay;
    }
    if (trigger.type === "ego_distance_to_location") {
      const location = mapLocation(trigger.location, points, parameters);
      const radius = mapNumber(trigger.distance_m, parameters);
      if (location && radius != null) at = firstApproach(motion, location, radius, duration);
    }
    if (at == null || at < 0 || at > duration) continue;
    const pose = motion.positionAt(at);
    const next = pose && stops.find(s => s.distance > pose.distance);
    if (next) result.push({ at, color, seconds, id: next.signal.id, eventId: teamString(event.id) });
  }
  return result;
}

export function scenarioSimulation(content: TeamObject, actors: readonly CanvasActor[], traffic: CanvasActor[],
  points: TeamSpawnPoint[], signals: TrafficSignal[], duration: number) {
  const events = Array.isArray(content.events) ? content.events.map(teamObject) : [];
  const stops = new Map(actors.map(a => {
    const ignore = a.kind === "pedestrian" || teamObject(events[a.crossing]?.params).ignore_traffic_lights === true;
    return [a.id, ignore ? [] : signalStops(a.path, signals)];
  }));
  const ego = actors[0];
  const ahead = stops.get(ego.id) ?? [];
  function drive(program: ReturnType<typeof signalProgram>) {
    const signalsOf = (a: CanvasActor) => controls(stops.get(a.id) ?? [], program);
    const initial = buildMotions(actors, duration, signalsOf);
    const scripted = vehicleEventMotions(content, events, actors, points, duration, initial);
    const queue = queueStops(actors, scripted.motions);
    if (!queue.length) return scripted;
    const yielding = buildMotions(actors, duration, signalsOf, queue);
    return vehicleEventMotions(content, events, actors, points, duration, yielding);
  }
  // A previous red may hold Ego at the same signal for a later green. Resolve
  // again with the earlier overrides until targets and trigger times agree.
  // Each pass settles at least one more event in chronological order.
  const lights = events.filter(e => e.type === "traffic_light_override");
  let edits: LightTrigger[] = [];
  for (let i = 0; i < lights.length && ahead.length; i++) {
    const program = signalProgram(content, signals, edits);
    const base = drive(program).motions.get(ego.id)!;
    const resolved = scriptedLights(content, lights, points, ahead, base, duration, edits);
    if (resolved.length === edits.length && resolved.every((e, j) => e.eventId === edits[j].eventId && e.id === edits[j].id
      && e.at === edits[j].at && e.color === edits[j].color && e.seconds === edits[j].seconds)) break;
    edits = resolved;
  }
  const stateAt = signalProgram(content, signals, edits);
  const { motions, vehicleEventIssues } = drive(stateAt);
  // The random spawns are illustrative. They must not block an authored route
  // or cause a false collision/TTC stop in a deterministic preview.
  const ambient = buildMotions(traffic, duration,
    a => a.kind === "pedestrian" ? [] : controls(signalStops(a.path, signals), stateAt));
  const warmup = mapNumber(teamObject(content.execution).warmup_s, teamObject(content.parameters)) ?? 2;
  const lightTriggers = new Map(edits.map(edit => [edit.eventId, edit]));
  return { motions, ambient, stateAt, stops, warmup, vehicleEventIssues, lightTriggers };
}
