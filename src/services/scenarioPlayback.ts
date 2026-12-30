import { teamObject, type TeamObject } from "./teamContracts";
import type { TrafficSignal } from "./scenarioSignals";
import type { CanvasActor } from "./scenarioRoutes";

export type Lamp = "green" | "yellow" | "red";
export type LightEdit = { id: string; at: number; color: Lamp; seconds: number; custom?: boolean };
type SpeedEdit = { id: string; at: number; speed: number };
type State = { color: Lamp; seconds: number };
type Phase = Pick<TrafficSignal, "id" | "phase" | "phaseCount" | "groupId">;

// Keep editor-only commands separate from CARLA scenario events. An edit at t
// replaces the command at t, without changing the initial speed or earlier frames.
function playback(content: TeamObject) {
  return teamObject(teamObject(content.extensions).canvasPlayback);
}

function commands(content: TeamObject, key: "speeds" | "lights") {
  const items = playback(content)[key];
  return Array.isArray(items) ? items.map(teamObject).filter(x => typeof x.id === "string"
    && typeof x.at === "number" && Number.isFinite(x.at) && x.at >= 0) : [];
}

function patchPlayback(content: TeamObject, patch: TeamObject): TeamObject {
  const extensions = { ...teamObject(content.extensions) };
  const next = { ...playback(content), ...patch };
  for (const key of ["speeds", "lights"]) if (Array.isArray(next[key]) && !next[key].length) delete next[key];
  if (Object.keys(next).length) extensions.canvasPlayback = next;
  else delete extensions.canvasPlayback;
  return { ...content, extensions };
}

// Zero is available for a stop on the preview timeline. The initial speed
// submitted to the scenario API retains its original limits.
export const egoSpeedSettings = { id: "ego", kind: "ego", min: 5, max: 130 } as const;
type SpeedTarget = Pick<CanvasActor, "id" | "kind" | "min" | "max">;
export const timedSpeedMin = (actor: SpeedTarget) => actor.kind === "ego" ? 0 : actor.min;

export function speedEdits(content: TeamObject, actor: SpeedTarget) {
  return (commands(content, "speeds").filter(x => x.id === actor.id && Number(x.at) > 0
    && typeof x.speed === "number" && x.speed >= timedSpeedMin(actor) && x.speed <= actor.max) as SpeedEdit[])
    .sort((a, b) => a.at - b.at);
}

export function setTimedSpeed(content: TeamObject, actor: CanvasActor, at: number, speed: number) {
  if (!Number.isFinite(at) || at <= 0 || !Number.isFinite(speed) || speed < timedSpeedMin(actor) || speed > actor.max) return content;
  const speeds = commands(content, "speeds").filter(x => x.id !== actor.id || x.at !== at);
  const prior = speedEdits(content, actor).findLast(x => x.at < at)?.speed ?? actor.speed;
  if (prior !== speed) speeds.push({ id: actor.id, at, speed });
  return patchPlayback(content, { speeds });
}

export function clearTimedSpeed(content: TeamObject, id: string) {
  const speeds = commands(content, "speeds");
  return speeds.some(x => x.id === id)
    ? patchPlayback(content, { speeds: speeds.filter(x => x.id !== id) }) : content;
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
  return commands(content, "lights").filter(x => isLamp(x.color) && validSeconds(x.seconds)) as LightEdit[];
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
