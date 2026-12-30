import type { CanvasActor } from "./scenarioRoutes";
import { vehicleEventMotions } from "./scenarioEventMotion";
import { buildMotion, buildMotions, previewHz, type ActorMotion } from "./scenarioMotion";
import { signalStops, type SignalStop, type TrafficSignal } from "./scenarioSignals";
import { signalProgram, speedEdits, type LightEdit } from "./scenarioPlayback";
import { teamObject, type TeamObject } from "./teamContracts";
import { mapLocation, mapNumber } from "./teamMapGeometry";
import type { TeamSpawnPoint } from "./teamReferenceData";

function controls(stops: SignalStop[], stateAt: ReturnType<typeof signalProgram>) {
  return stops.map(({ signal, distance, lane }) => ({
    distance, lane, stateAt: (at: number) => stateAt(signal, at).color,
  }));
}

// Resolve the template's "next_on_route" at its trigger, not once at page load.
// Use a real stop line ahead. Never invent a light at an unregulated crossing.
function scriptedLights(content: TeamObject, events: TeamObject[], points: TeamSpawnPoint[], stops: SignalStop[],
  ego: () => ActorMotion, duration: number) {
  const result: LightEdit[] = [];
  const parameters = teamObject(content.parameters);
  for (const event of events) {
    if (event.type !== "traffic_light_override" || !stops.length) continue;
    const params = teamObject(event.params), trigger = teamObject(event.trigger);
    const seconds = mapNumber(params.duration_s, parameters), color = params.state;
    if (!seconds || seconds < 0 || (color !== "red" && color !== "yellow" && color !== "green")) continue;
    const motion = ego();
    let at: number | undefined;
    if (trigger.type === "simulation_time") at = mapNumber(trigger.time_s, parameters);
    if (trigger.type === "ego_distance_to_location") {
      const location = mapLocation(trigger.location, points, parameters);
      const radius = mapNumber(trigger.distance_m, parameters);
      if (location && radius != null) {
        for (let tick = 0; tick <= duration * previewHz; tick++) {
          const pos = motion.positionAt(tick / previewHz);
          if (!pos) break;
          if (Math.hypot(pos.x - location.x, pos.y - location.y, pos.z - (location.z ?? pos.z)) <= radius) {
            at = tick / previewHz;
            break;
          }
        }
      }
    }
    if (at == null || at < 0 || at > duration) continue;
    const pose = motion.positionAt(at);
    const next = pose && stops.find(s => s.distance > pose.distance);
    if (next) result.push({ at, color, seconds, id: next.signal.id });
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
  const speeds = new Map(actors.map(a => [a.id, speedEdits(content, a)]));
  const ego = actors[0];
  const ahead = stops.get(ego.id) ?? [];
  let base: ActorMotion | undefined;
  const edits = scriptedLights(content, events, points, ahead, () =>
    base ??= buildMotion(ego, duration, speeds.get(ego.id), controls(ahead, signalProgram(content, signals))), duration);
  const stateAt = signalProgram(content, signals, edits);
  const initial = buildMotions(actors, duration, a => speeds.get(a.id) ?? [], a => controls(stops.get(a.id) ?? [], stateAt));
  const { motions, vehicleEventIssues } = vehicleEventMotions(content, events, actors, points, duration, initial);
  // The random spawns are illustrative. They must not block an authored route
  // or cause a false collision/TTC stop in a deterministic preview.
  const ambient = buildMotions(traffic, duration, undefined,
    a => a.kind === "pedestrian" ? [] : controls(signalStops(a.path, signals), stateAt));
  const warmup = mapNumber(teamObject(content.execution).warmup_s, teamObject(content.parameters)) ?? 2;
  return { motions, ambient, stateAt, stops, speeds, warmup, vehicleEventIssues };
}
