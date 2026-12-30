import { useMemo, useState } from "react";
import { actorAppearance, removeActions } from "../services/scenarioComposer";
import { lightEventPlan, type LightPreview } from "../services/scenarioLightEvents";
import { eventSeconds, isVehicleAction, scenarioEvents, vehicleEventContext, vehicleEventIssue, type VehicleEventDraft } from "../services/scenarioVehicleEvents";
import { teamObject, teamString, type TeamObject } from "../services/teamContracts";
import { mapNumber } from "../services/teamMapGeometry";
import type { TeamSpawnPoint } from "../services/teamReferenceData";
import { Icon } from "./Icon";
import "./ScenarioMapEvents.css";

const tr = (vi: boolean) => (en: string, vn: string) => vi ? vn : en;
function actionLabel(type: unknown, vi: boolean) {
  const t = tr(vi);
  if (type === "lead_vehicle_brake") return t("Lead vehicle brake", "Xe trước phanh");
  if (type === "vehicle_cut_in") return t("Vehicle cut-in", "Xe chen làn");
  return t("Traffic light", "Đèn giao thông");
}

interface EditorProps {
  content: TeamObject;
  draft: VehicleEventDraft;
  points: TeamSpawnPoint[];
  vi: boolean;
  setDraft: (draft: VehicleEventDraft) => void;
  place: () => void;
  cancel: () => void;
  save: () => void;
}

export function VehicleEventEditor({ content, draft, points, vi, setDraft, place, cancel, save }: EditorProps) {
  const t = tr(vi);
  const { existing, actor, timed, crossing } = vehicleEventContext(content, draft);
  const issue = vehicleEventIssue(content, draft, points, vi);
  const spawn = draft.spawn ?? mapNumber(teamObject(actor?.spawn).spawn_point_index, teamObject(content.parameters));
  const label = actorAppearance(content, draft.actorId).label;
  const braking = draft.type === "lead_vehicle_brake";
  const input = (key: keyof VehicleEventDraft, title: string, unit: string, min: number, max: number) =>
    <label>{title}
      <span><input type="number" step="any" min={min} max={max} value={draft[key]} aria-label={title}
        placeholder={key === "timeGap" ? t("Optional", "Tùy chọn") : undefined}
        onChange={e => setDraft({ ...draft, [key]: e.target.value })} />{unit}</span>
    </label>;
  return <div className="rc-event-editor" role="group" aria-label={t("Vehicle event", "Sự kiện xe")}>
    <div className="rc-event-head">
      <strong><Icon name="car" size={16} />{label}</strong>
      {!crossing && <button type="button" onClick={place}><Icon name="map" size={14} />
        {t("Start", "Vị trí đầu")}{spawn != null && " #" + spawn}<Icon name="pencil" size={12} /></button>}
      <button type="button" onClick={cancel} aria-label={t("Cancel", "Hủy")}><Icon name="close" size={16} /></button>
    </div>
    <div className="rc-event-types">
      {(["lead_vehicle_brake", "vehicle_cut_in"] as const).map(type =>
        <button key={type} type="button" aria-pressed={type === draft.type}
          onClick={() => setDraft({ ...draft, type })}>{actionLabel(type, vi)}</button>)}
    </div>
    <div className="rc-event-fields">
      {timed ? input("at", t("Trigger time", "Thời điểm"), "s", 0, 3600)
        : <small>{t("Keep original trigger", "Giữ điều kiện gốc")} · {teamString(teamObject(existing?.trigger).type)}</small>}
      {!crossing && input("speed", t("Initial speed", "Tốc độ đầu"), "km/h", 0, 130)}
      {braking ? <>
        {input("deceleration", t("Deceleration", "Mức giảm tốc"), "m/s²", 1, 10)}
        {input("target", t("Target speed", "Tốc độ sau phanh"), "km/h", 0, 130)}
        {!crossing && input("timeGap", t("Time gap", "Thời gian bám xe"), "s", 0.3, 5)}
      </> : <>
        <label>{t("Approach from", "Chen từ phía")}
          <select aria-label={t("Approach from", "Chen từ phía")} value={draft.side}
            onChange={e => setDraft({ ...draft, side: e.target.value === "left" ? "left" : "right" })}>
            <option value="left">{t("Left", "Trái")}</option><option value="right">{t("Right", "Phải")}</option>
          </select>
        </label>
        {input("gap", t("Gap ahead", "Cách Ego"), "m", 2, 50)}
        {input("duration", t("Lane change", "Chuyển làn"), "s", 0.5, 10)}
      </>}
    </div>
    <p role={issue ? "alert" : undefined}>{issue || (braking
      ? t("Place the NPC ahead of Ego in the same lane.", "Đặt NPC cùng làn, phía trước Ego.")
      : t("Choose the side of Ego where this NPC starts the lane change.", "Chọn phía của NPC so với Ego khi bắt đầu chen làn."))}</p>
    <button type="button" className="rc-primary" disabled={!!issue} onClick={save}>
      <Icon name="check" size={15} />{existing ? t("Update event", "Cập nhật sự kiện") : t("Add event", "Thêm sự kiện")}
    </button>
  </div>;
}

interface ListProps {
  content: TeamObject;
  preview: LightPreview;
  vi: boolean;
  time: number;
  duration: number;
  disabled: boolean;
  issues?: Map<string, "side" | "ahead">;
  edit: (event: TeamObject) => void;
  seek: (at: number) => void;
  onChange: (next: TeamObject) => void;
}

export function ScenarioMapEvents({ content, preview, vi, time, duration, disabled, issues, edit, seek, onChange }: ListProps) {
  const [confirm, setConfirm] = useState("");
  const t = tr(vi);
  const parameters = teamObject(content.parameters);
  const events = useMemo(() => scenarioEvents(content)
    .filter(e => isVehicleAction(e.type) || e.type === "traffic_light_override")
    .map(e => {
      const light = preview.lightTriggers.get(teamString(e.id));
      const conversion = light && teamObject(e.trigger).type === "simulation_time"
        ? lightEventPlan(content, light.id, preview, light.at, vi) : undefined;
      return { e, light, conversion, at: light?.at ?? eventSeconds(content, e) };
    })
    .sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity)), [content, preview, vi]);
  if (!events.length) return null;
  const remove = (event: TeamObject) => {
    const next = removeActions(content, e => e.id === event.id);
    if (next.length + 1 < scenarioEvents(content).length && confirm !== event.id) return setConfirm(teamString(event.id));
    setConfirm("");
    onChange({ ...content, events: next });
  };
  return <section className="rc-event-list" aria-label={t("Map events", "Sự kiện trên bản đồ")}>
    <strong><Icon name="clock" size={15} />{t("Map events", "Sự kiện trên bản đồ")} · {events.length}</strong>
    {events.map(({ e, light, at, conversion }) => {
      const id = teamString(e.id);
      const p = teamObject(e.params);
      const value = (key: string, fallback = 0) => mapNumber(p[key], parameters) ?? fallback;
      const vehicle = isVehicleAction(e.type);
      const actor = vehicle && actorAppearance(content, teamString(e.actor_ref));
      const trigger = teamObject(e.trigger);
      const spatial = !vehicle && trigger.type === "ego_distance_to_location";
      const relative = !vehicle && trigger.type === "after_event";
      const distance = spatial ? mapNumber(trigger.distance_m, parameters) : undefined;
      const delay = relative ? mapNumber(trigger.delay_s, parameters) : undefined;
      const label = actionLabel(e.type, vi) + (actor ? " · " + actor.label : light ? " #" + light.id : "");
      const detail = e.type === "lead_vehicle_brake" ? value("deceleration_ms2") + " m/s² → " + value("target_speed_kmh") + " km/h"
        : e.type === "vehicle_cut_in" ? (p.side === "left" ? t("Left", "Trái") : t("Right", "Phải"))
          + " · " + value("cut_in_gap_m") + " m · " + value("lane_change_duration_s", 2) + " s"
        : (p.state === "green" ? t("Green", "Xanh") : p.state === "red" ? t("Red", "Đỏ") : t("Yellow", "Vàng")) + " · " + value("duration_s") + " s";
      const issue = issues?.get(id);
      return <div key={id} className="rc-event-row" data-reached={at != null && time >= at}>
        <button type="button" className="rc-event-time" disabled={disabled || at == null || at >= duration}
          title={t("Jump to trigger", "Tới thời điểm kích hoạt")} onClick={() => at != null && seek(at)}>
          {at != null ? (spatial || relative ? "≈ " : "") + Number(at.toFixed(3)) + " s" : t("Trigger", "Điều kiện")}
        </button>
        <span>{actor && <i style={{ background: actor.color }} />}{label}</span>
        <small>{detail}
          {distance != null && " · Ego ≤ " + distance.toFixed(1) + " m"}
          {delay != null && " · " + teamString(trigger.event_ref) + " + " + delay + " s"}
        </small>
        {conversion?.issue === null && conversion.current === e && conversion.trigger.type === "ego_distance_to_location" &&
          <button type="button" disabled={disabled} onClick={() => onChange({ ...content,
            events: scenarioEvents(content).map(item => item === e ? { ...item, trigger: conversion.trigger } : item),
          })}>{t("Use position", "Dùng vị trí")}</button>}
        {vehicle && <button type="button" aria-label={t("Edit", "Sửa") + " · " + label} disabled={disabled}
          onClick={() => edit(e)}><Icon name="pencil" size={15} /></button>}
        <button type="button" disabled={disabled} aria-label={t("Remove", "Xóa") + " · " + label}
          onClick={() => remove(e)}><Icon name="close" size={16} /></button>
        {confirm === id && <small role="alert">{t("Press remove again to delete dependent events too.", "Bấm xóa lần nữa để xóa cả sự kiện phụ thuộc.")}
          <button type="button" onClick={() => setConfirm("")}>{t("Cancel", "Hủy")}</button></small>}
        {at != null && at >= duration && <small role="alert">{t("This event starts too late. Adjust its time or extend the scenario.", "Sự kiện bắt đầu quá muộn. Chỉnh thời điểm hoặc tăng thời gian chạy.")}</small>}
        {(spatial || relative) && !light && <small role="alert">{t("This light event did not trigger in preview. Check the route and time limit.", "Lệnh đèn chưa kích hoạt trong bản xem trước. Kiểm tra tuyến đường và giới hạn thời gian.")}</small>}
        {issue && <small role="alert">{issue === "side"
          ? t("Preview places this NPC on the wrong side of Ego. Check the side or time.", "Trong bản xem trước, NPC ở sai phía Ego. Kiểm tra hướng hoặc thời điểm.")
          : t("This NPC is too far ahead in preview. Check its start point or gap.", "Trong bản xem trước, NPC ở quá xa phía trước. Kiểm tra vị trí đầu hoặc khoảng cách.")}</small>}
      </div>;
    })}
  </section>;
}
