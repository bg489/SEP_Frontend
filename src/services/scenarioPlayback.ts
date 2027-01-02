import { teamObject, type TeamObject } from "./teamContracts";
import type { TrafficSignal } from "./scenarioSignals";

export type Lamp = "green" | "yellow" | "red";
export type LightEdit = { id: string; at: number; color: Lamp; seconds: number; custom?: boolean };
type State = { color: Lamp; seconds: number };
type Phase = Pick<TrafficSignal, "id" | "phase" | "phaseCount" | "groupId">;

// Older drafts store preview-only commands here. New signals use CARLA events.
function playback(content: TeamObject) {
  return teamObject(teamObject(content.extensions).canvasPlayback);
}

function patchPlayback(content: TeamObject, patch: TeamObject): TeamObject {
  const extensions = { ...teamObject(content.extensions) };
  const next = { ...playback(content), ...patch };
  if (Array.isArray(next.lights) && !next.lights.length) delete next.lights;
  if (Array.isArray(next.speeds) && !next.speeds.length) delete next.speeds;
  if (Object.keys(next).length) extensions.canvasPlayback = next;
  else delete extensions.canvasPlayback;
  return { ...content, extensions };
}

export const egoSpeedSettings = { id: "ego", kind: "ego", min: 5, max: 130 } as const;

// Some saved 2D scenarios use a single stop to model a frozen Ego. A stop
// inside a discarded speed profile might have a later restart, so never
// replay just that part of a multi-command profile.
export function previewEgoBrakeAt(content: TeamObject): number | undefined {
  const speeds = playback(content).speeds;
  if (!Array.isArray(speeds) || speeds.length !== 1) return;
  const { id, at, speed } = teamObject(speeds[0]);
  if (id === "ego" && speed === 0 && typeof at === "number" && Number.isFinite(at) && at > 0) return at;
}

export function clearPreviewEgoStop(content: TeamObject) {
  return previewEgoBrakeAt(content) === undefined ? content : patchPlayback(content, { speeds: [] });
}

// CARLA 0.9.16 TrafficLightController.h and TrafficLightGroup.cpp.
// One approach at a time, with a brief all-red clearance between controllers.
const GREEN = 10, YELLOW = 3, CLEARANCE = 2;
const SLOT = GREEN + YELLOW + CLEARANCE;
const mod = (x: number, n: number) => ((x % n) + n) % n;
const secondsLeft = (value: number) => Math.max(1, Math.ceil(value - 1e-9));
const isLamp = (v: unknown): v is Lamp => v === "red" || v === "yellow" || v === "green";
const validSeconds = (v: unknown) => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 999;

function lightEdits(content: TeamObject) {
  const items = playback(content).lights;
  if (!Array.isArray(items)) return [];
  return items.map(teamObject).filter(x => typeof x.id === "string" && typeof x.at === "number"
    && Number.isFinite(x.at) && x.at >= 0 && isLamp(x.color) && validSeconds(x.seconds)) as LightEdit[];
}

function normalCycle(t: number, period: number): State {
  const elapsed = mod(t, period);
  if (elapsed < GREEN) return { color: "green", seconds: secondsLeft(GREEN - elapsed) };
  if (elapsed < GREEN + YELLOW) return { color: "yellow", seconds: secondsLeft(GREEN + YELLOW - elapsed) };
  return { color: "red", seconds: secondsLeft(period - elapsed) };
}

function previewProgram(content: TeamObject, signals: readonly Phase[]) {
  const byId = new Map(signals.map(signal => [signal.id, signal]));
  const groups = new Map<string, (LightEdit & { phase: number })[]>();
  for (const edit of lightEdits(content).sort((a, b) => a.at - b.at)) {
    const pole = byId.get(edit.id);
    if (!pole) continue;
    const group = groups.get(pole.groupId) ?? [];
    group.push({ ...edit, phase: pole.phase });
    groups.set(pole.groupId, group);
  }
  return (pole: Phase, time: number): State => {
    const edit = groups.get(pole.groupId)?.findLast(x => x.at <= time);
    const period = pole.phaseCount * SLOT;
    if (!edit) return normalCycle(time - pole.phase * SLOT, period);
    const left = edit.at + edit.seconds - time;
    const offset = mod(pole.phase - edit.phase, pole.phaseCount) * SLOT;
    if (edit.color === "red") {
      // A forced red ends at the chosen second. Give other approaches complete
      // turns if time permits, reserving the clearance before the edited green.
      if (left > 0) {
        if (offset === 0) return { color: "red", seconds: secondsLeft(left) };
        const otherPeriod = period - SLOT;
        // Reserve at most one incomplete slot at the beginning. Count
        // backwards from the requested green to choose the preceding turn.
        const start = edit.seconds % SLOT;
        const elapsed = edit.seconds - left;
        const untilGreen = mod(left + offset - SLOT, otherPeriod);
        if (elapsed < start && untilGreen < left) return { color: "red", seconds: secondsLeft(untilGreen) };
        const next = normalCycle(-left - (offset - SLOT), otherPeriod);
        if (elapsed < start || (next.color === "red" && next.seconds >= secondsLeft(left)))
          return { color: "red", seconds: secondsLeft(left + offset) };
        return next;
      }
      return normalCycle(-left - offset, period);
    }
    const end = edit.color === "green" ? GREEN : GREEN + YELLOW;
    if (left > 0) return offset === 0 ? { color: edit.color, seconds: secondsLeft(left) }
      : { color: "red", seconds: secondsLeft(left + offset - end) };
    return normalCycle(end - left - offset, period);
  };
}

// CARLA freezes the group during an override and restores the previous state
// on expiry. A shorter overlapping override can end before the first one.
export function signalProgram(content: TeamObject, signals: readonly Phase[], scenarioEdits: LightEdit[] = []) {
  const base = previewProgram(content, signals);
  if (!scenarioEdits.length) return base;
  const byId = new Map(signals.map(signal => [signal.id, signal]));
  const groups = new Map<string, LightEdit[]>();
  for (const edit of [...scenarioEdits].sort((a, b) => a.at - b.at)) {
    const pole = byId.get(edit.id);
    if (!pole) continue;
    const group = groups.get(pole.groupId) ?? [];
    group.push(edit);
    groups.set(pole.groupId, group);
  }
  return (pole: Phase, time: number): State => {
    const group = groups.get(pole.groupId);
    if (!group) return base(pole, time);
    let frozen = 0, until = 0;
    let active: LightEdit | undefined;
    for (const edit of group) {
      if (edit.at > time) break;
      const end = edit.at + edit.seconds;
      frozen += Math.max(0, Math.min(time, end) - Math.max(until, edit.at));
      until = Math.max(until, end);
      // For a forced green the worker turns every other approach red.
      if (end > time && (edit.id === pole.id || edit.color === "green")) active = edit;
    }
    if (active) return {
      color: active.id === pole.id ? active.color : "red",
      seconds: secondsLeft(active.at + active.seconds - time),
    };
    return base(pole, time - frozen);
  };
}

export function clearPreviewLight(content: TeamObject, signals: readonly Phase[], pole: Phase, at: number) {
  const group = new Set(signals.filter(s => s.groupId === pole.groupId).map(s => s.id));
  const edits = lightEdits(content);
  const lights = edits.filter(e => e.at !== at || !group.has(e.id));
  return lights.length === edits.length ? content : patchPlayback(content, { lights });
}

// Retained for old 2D-only scenarios. Never use this to author a CARLA event.
export function changeLight(content: TeamObject, signals: readonly Phase[], pole: Phase,
  at: number, color: Lamp, seconds?: number) {
  if (!Number.isFinite(at) || at < 0 || !isLamp(color) || (seconds !== undefined && !validSeconds(seconds))) return content;
  const group = new Set(signals.filter(s => s.groupId === pole.groupId).map(s => s.id));
  const edits = lightEdits(content);
  const sameTime = edits.findLast(e => e.id === pole.id && e.at === at && e.custom);
  const custom = seconds ?? sameTime?.seconds;
  const fallback = color === "green" ? GREEN : color === "yellow" ? YELLOW : (pole.phaseCount - 1) * SLOT + CLEARANCE;
  const lights = edits.filter(e => e.at !== at || !group.has(e.id));
  lights.push({ id: pole.id, at, color, seconds: custom ?? fallback, ...(custom ? { custom: true } : {}) });
  return patchPlayback(content, { lights });
}
