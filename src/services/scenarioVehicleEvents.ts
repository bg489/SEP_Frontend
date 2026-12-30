import { castMembers, eventCapacityIssue } from "./scenarioComposer";
import { mapDistance, mapLocation, mapNumber } from "./teamMapGeometry";
import { teamObject, teamString, type TeamObject } from "./teamContracts";
import type { TeamSpawnPoint } from "./teamReferenceData";

export type VehicleAction = "lead_vehicle_brake" | "vehicle_cut_in";
export interface VehicleEventDraft {
  actorId: string;
  eventId?: string;
  type: VehicleAction;
  spawn?: number;
  at: string;
  speed: string;
  deceleration: string;
  target: string;
  timeGap: string;
  side: "left" | "right";
  gap: string;
  duration: string;
}

export const scenarioEvents = (content: TeamObject) => Array.isArray(content.events) ? content.events.map(teamObject) : [];
export const isVehicleAction = (type: unknown): type is VehicleAction => type === "lead_vehicle_brake" || type === "vehicle_cut_in";

export function eventSeconds(content: TeamObject, event: TeamObject) {
  const trigger = teamObject(event.trigger);
  return trigger.type === "simulation_time" ? mapNumber(trigger.time_s, teamObject(content.parameters)) : undefined;
}

export function vehicleEventDraft(content: TeamObject, actorId: string, time: number, event?: TeamObject): VehicleEventDraft {
  const actor = castMembers(content).find(a => a.id === actorId);
  const p = teamObject(event?.params), parameters = teamObject(content.parameters);
  return {
    actorId, eventId: event && teamString(event.id),
    type: isVehicleAction(event?.type) ? event.type : "lead_vehicle_brake",
    at: String(event ? eventSeconds(content, event) ?? 0 : time > 0 ? Number(time.toFixed(2)) : 2),
    speed: String(mapNumber(actor?.initial_speed_kmh, parameters) ?? 30),
    deceleration: String(mapNumber(p.deceleration_ms2, parameters) ?? 6),
    target: String(mapNumber(p.target_speed_kmh, parameters) ?? 0),
    timeGap: String(mapNumber(p.time_gap_s, parameters) ?? ""),
    side: p.side === "right" ? "right" : "left",
    gap: String(mapNumber(p.cut_in_gap_m, parameters) ?? 12),
    duration: String(mapNumber(p.lane_change_duration_s, parameters) ?? 2),
  };
}

export function vehicleEventContext(content: TeamObject, draft: VehicleEventDraft) {
  const own = scenarioEvents(content).filter(event => event.actor_ref === draft.actorId);
  const existing = draft.eventId ? own.find(event => event.id === draft.eventId && isVehicleAction(event.type)) : undefined;
  const crossing = own.find(event => event.type === "vehicle_crossing");
  const timed = !existing || teamObject(existing.trigger).type === "simulation_time";
  const actor = castMembers(content).find(a => a.id === draft.actorId && a.type === "vehicle");
  return { existing, crossing, timed, actor };
}

const within = (str: string, min: number, max: number) => str.trim() !== "" && Number(str) >= min && Number(str) <= max;

export function vehicleEventIssue(content: TeamObject, draft: VehicleEventDraft, points: TeamSpawnPoint[], vi: boolean) {
  const { actor, existing, timed, crossing } = vehicleEventContext(content, draft);
  const t = (en: string, vn: string) => vi ? vn : en;
  if (!actor || (draft.eventId && !existing)) return t("Select a vehicle NPC.", "Chọn một xe NPC.");
  const parameters = teamObject(content.parameters);
  const start = draft.spawn !== undefined ? points.find(point => point.index === draft.spawn) : mapLocation(actor.spawn, points, parameters);
  if (!start) return t("Choose a starting point on the map.", "Chọn điểm xuất phát trên bản đồ.");
  if (draft.spawn !== undefined) {
    const others = [teamObject(content.route).start, ...castMembers(content).filter(a => a.id !== actor.id).map(a => a.spawn)];
    if (others.some(location => {
      const at = mapLocation(location, points, parameters);
      return at && Math.hypot(mapDistance(start, at), (start.z ?? 0) - (at.z ?? 0)) < 1;
    })) return t("This starting point is occupied.", "Điểm xuất phát này đã có xe hoặc người.");
  }
  const timeout = mapNumber(teamObject(content.execution).timeout_s, parameters) ?? 15;
  const at = Number(draft.at);
  if (timed && (!within(draft.at, 0, 3600) || at >= timeout)) {
    return t(`Start at or after 0 s and before ${timeout} s.`, `Chọn thời điểm từ 0 giây đến trước giây ${timeout}.`);
  }
  if (timed && scenarioEvents(content).some(e => (!existing || e.id !== existing.id) && e.actor_ref === actor.id && eventSeconds(content, e) === at)) {
    return t("This NPC already has an event at that time.", "NPC này đã có sự kiện tại thời điểm đó.");
  }
  if (crossing && timed && at < (eventSeconds(content, crossing) ?? 0)) {
    return t("Start after the vehicle begins its route.", "Chọn thời điểm sau khi xe bắt đầu chạy.");
  }
  if (!crossing && !within(draft.speed, 0, 130)) return t("Initial speed must be 0–130 km/h.", "Tốc độ ban đầu phải từ 0–130 km/h.");
  if (draft.type === "lead_vehicle_brake") {
    if (!within(draft.deceleration, 1, 10) || !within(draft.target, 0, 130)) {
      return t("Use 1–10 m/s² and 0–130 km/h.", "Dùng mức giảm tốc 1–10 m/s² và tốc độ 0–130 km/h.");
    }
    if (!crossing && draft.timeGap !== "" && !within(draft.timeGap, 0.3, 5)) {
      return t("Time gap must be 0.3–5 s.", "Khoảng cách thời gian phải từ 0,3–5 giây.");
    }
  } else if (!["left", "right"].includes(draft.side) || !within(draft.gap, 2, 50) || !within(draft.duration, 0.5, 10)) {
    return t("Use a 2–50 m gap and a 0.5–10 s lane change.", "Khoảng cách từ 2–50 m, thời gian chuyển làn từ 0,5–10 giây.");
  }
  if (!existing) {
    // Reserve one event for each other NPC whose route has not yet been drawn.
    return eventCapacityIssue(content, vi, true, draft.actorId);
  }
  return null;
}

export function saveVehicleEvent(content: TeamObject, draft: VehicleEventDraft, points: TeamSpawnPoint[]): TeamObject {
  if (vehicleEventIssue(content, draft, points, false)) return content;
  const { actor, existing, timed, crossing } = vehicleEventContext(content, draft);
  if (!actor) return content;
  const events = scenarioEvents(content);
  const prefix = draft.type === "vehicle_cut_in" ? "cut_in_" : "brake_";
  let index = 1;
  while (events.some(e => e.id === prefix + index)) index++;
  const params: TeamObject = draft.type === "vehicle_cut_in"
    ? { side: draft.side, cut_in_gap_m: Number(draft.gap), lane_change_duration_s: Number(draft.duration) }
    : { deceleration_ms2: Number(draft.deceleration), target_speed_kmh: Number(draft.target),
        ...(!crossing && draft.timeGap !== "" ? { time_gap_s: Number(draft.timeGap) } : {}) };
  // Keep template parameter bindings for fields the user did not change.
  const parameters = teamObject(content.parameters);
  const old = teamObject(existing?.params);
  for (const key of Object.keys(params)) {
    if (typeof params[key] === "number" && mapNumber(old[key], parameters) === params[key]) params[key] = old[key];
  }
  const event: TeamObject = {
    ...existing, id: existing?.id ?? prefix + index, type: draft.type, actor_ref: draft.actorId, params,
    trigger: existing && (!timed || eventSeconds(content, existing) === Number(draft.at)) ? existing.trigger
      : { type: "simulation_time", time_s: Number(draft.at) },
  };
  const updated: TeamObject = { ...actor, behavior: "scripted" };
  if (draft.spawn !== undefined) updated.spawn = { spawn_point_index: draft.spawn };
  if (!crossing && mapNumber(actor.initial_speed_kmh, parameters) !== Number(draft.speed)) updated.initial_speed_kmh = Number(draft.speed);
  return {
    ...content,
    actors: castMembers(content).map(a => a.id === draft.actorId ? updated : a),
    events: existing ? events.map(e => e.id === existing.id ? event : e) : [...events, event],
  };
}
