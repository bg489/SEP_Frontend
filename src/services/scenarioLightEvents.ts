import { eventCapacityIssue } from "./scenarioComposer";
import { previewHz } from "./scenarioMotion";
import { clearPreviewLight, type Lamp } from "./scenarioPlayback";
import type { TrafficSignal } from "./scenarioSignals";
import { firstApproach, type scenarioSimulation } from "./scenarioSimulation";
import { scenarioEvents } from "./scenarioVehicleEvents";
import { teamObject, teamString, type TeamObject } from "./teamContracts";
import { mapNumber } from "./teamMapGeometry";

export type LightPreview = Pick<ReturnType<typeof scenarioSimulation>, "motions" | "stops" | "lightTriggers">;
type LightPlan = { issue: string } | { issue: null; trigger: TeamObject; current?: TeamObject };

export function lightEventPlan(content: TeamObject, selected: string, preview: LightPreview,
  time: number, vi: boolean): LightPlan {
  const timeout = mapNumber(teamObject(content.execution).timeout_s, teamObject(content.parameters)) ?? 15;
  if (!Number.isFinite(time) || time < 0 || time >= timeout || time > 3600) {
    return { issue: vi ? "Chọn thời điểm trước khi hết giờ." : "Choose a time before the scenario ends." };
  }
  const ego = preview.motions.get("ego"), pose = ego?.positionAt(time);
  const stops = preview.stops.get("ego") ?? [];
  const next = pose && stops.find(s => s.distance > pose.distance);
  if (!ego || !pose || !next) return { issue: vi ? "Không còn đèn nào trên đường Ego." : "No signal ahead on Ego’s route." };
  if (selected !== next.signal.id) return { issue: vi ? "CARLA chỉ điều khiển đèn kế tiếp của Ego, #" + next.signal.id + "."
    : "CARLA can only set Ego’s next light, #" + next.signal.id + "." };

  // Match the last preview tick already visible, including after a seek between ticks.
  const at = Math.floor(time * previewHz + 1e-8) / previewHz;
  const current = scenarioEvents(content).findLast(event => {
    const hit = preview.lightTriggers.get(teamString(event.id));
    return hit?.id === selected && (Math.abs(hit.at - time) < 1e-8 ||
      (teamObject(event.trigger).type !== "simulation_time" && Math.abs(hit.at - at) < 1e-8));
  });
  const issue = !current && eventCapacityIssue(content, vi);
  if (issue) return { issue };
  const saved = teamObject(current?.trigger);
  if (current && saved.type !== "simulation_time") return { issue: null, current, trigger: saved };

  // Reaching a stationary position does not encode a later release. Count from
  // the command that stopped Ego so a slower approach also shifts the release.
  const sample = ego.positionAt(at)!;
  if (at > 0 && sample.speed === 0) {
    const prior = [...preview.lightTriggers.values()].filter(hit => hit.id === selected &&
      hit.at < time && hit.at + hit.seconds >= time && hit.color === "red").sort((a, b) => b.at - a.at)[0];
    if (prior) return { issue: null, current, trigger: {
      type: "after_event", event_ref: prior.eventId, delay_s: Math.max(0, Number((at - prior.at).toFixed(6))),
    } };
    // A car spawned at the first red has no approach or preceding event.
    // A distance condition here would release it immediately at spawn.
    if (sample.distance === 0) return { issue: null, current, trigger: { type: "simulation_time", time_s: time } };
    return { issue: vi ? "Tua về lúc Ego còn đang tới đèn." : "Rewind to when Ego is approaching." };
  }

  // The worker chooses the next light when the sphere is first entered.
  // Use the controlled lane's stop line, never the pole across the junction.
  const { x, y, z } = next.lane;
  const location = { x, y, z };
  const radius = Math.hypot(sample.x - x, sample.y - y, sample.z - z);
  // Allow for a small offset between the preview and CARLA's spawn transform.
  const distance_m = Math.max(0.5, Math.ceil((radius + (at === 0 ? 0.5 : 0)) * 1000) / 1000);
  const previous = stops[stops.indexOf(next) - 1];
  if (distance_m > 200 || (previous && sample.distance - previous.distance < 2)
    || firstApproach(ego, location, distance_m, at) !== at) {
    return { issue: vi ? "Chọn lúc Ego gần đèn hơn, trước vạch dừng." : "Choose a closer approach before the stop line." };
  }
  return { issue: null, current, trigger: { type: "ego_distance_to_location", location, distance_m } };
}

export function setLightEvent(content: TeamObject, signals: readonly TrafficSignal[], pole: TrafficSignal,
  preview: LightPreview, time: number, color: Lamp, seconds?: number): TeamObject {
  const plan = lightEventPlan(content, pole.id, preview, time, false);
  if (plan.issue !== null) return content;
  if (seconds !== undefined && (!Number.isFinite(seconds) || seconds < 1 || seconds > 120)) return content;
  const events = scenarioEvents(content);
  const { current, trigger } = plan;
  const previous = teamObject(current?.params);
  const defaultSeconds = color === "green" ? 10 : color === "yellow" ? 3 : Math.min(120, (pole.phaseCount - 1) * 15 + 2);
  const params = {
    target: "next_on_route", state: color, duration_s: seconds ?? previous.duration_s ?? defaultSeconds,
  };
  if (current) {
    events[events.indexOf(current)] = { ...current, trigger, params };
  } else {
    let index = 1;
    while (events.some(e => e.id === "light_" + index)) index++;
    events.push({
      id: "light_" + index, type: "traffic_light_override",
      trigger, params,
    });
  }
  // Replace a legacy command at this instant without altering unrelated edits.
  return { ...clearPreviewLight(content, signals, pole, time), events };
}
