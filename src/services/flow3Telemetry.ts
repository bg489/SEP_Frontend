import { collisionTime, RunTelemetryIdentityError } from "./runTelemetry";
import type { TeamApiClient } from "./teamContracts";
import { mapDistance, type MapPoint } from "./teamMapGeometry";
import { operationsApi, type OracleConfig, type RunProgress, type RunResult } from "./teamOperations";
import { isOracleCheckEnabled } from "./teamScenarioOracle";
import { stillSpeedMs, stoppedAhead } from "./vehicleFreezing";

type Motion = MapPoint & { vx: number; vy: number; lane_id?: number; road_id?: number };
type Actor = Motion & { id: number; type: string; extent: MapPoint };
type Ego = Motion & { ax?: number; ay?: number; speed_limit_kmh?: number };
type Header = {
  kind: "header"; format: string; run_id: string; synthetic?: boolean; simulated?: boolean;
  ego_extent?: MapPoint; goal?: MapPoint; route_speed_limit_kmh?: number; warmup_s?: number;
  scripted_actors?: Record<string, number>; fixed_delta_seconds?: number;
};
type Signals = Record<string, "red" | "yellow" | "green" | "off" | "unknown">;
type Tick = { kind: "tick"; t: number; post_stop: boolean; ego: Ego; traffic_light?: string; actors?: Actor[];
  signals?: Signals; signal_id?: string };
type Event = { kind: "event"; t: number; post_stop: boolean; type: string; markings?: string[] };
type End = { kind: "end"; t: number; outcome: string };
type WireRecord = Header | Tick | Event | End;
export interface LivePage { records: WireRecord[]; next: number }

export interface Frame {
  t: number;
  ego: MapPoint;
  speed: number;
  acceleration?: number;
  actors?: Actor[];
  light?: string;
  signals?: Signals;
  signalId?: string;
  limit?: number;
  distance?: number;
  ttc?: number;
  blocker?: { id: number; distance: number; scripted: boolean };
  nonVehicleBlocker?: { id: number; distance: number };
}
export interface Recording {
  header?: Header;
  frames: Frame[];
  events: Event[];
  end?: End;
}

const validPoint = (p?: MapPoint) => !!p && Number.isFinite(p.x) && Number.isFinite(p.y);
const validMotion = (p: Motion) => validPoint(p) && Number.isFinite(p.vx) && Number.isFinite(p.vy);
const speed = (p: Motion) => Math.sqrt(p.vx * p.vx + p.vy * p.vy);
const radius = (extent?: MapPoint) => extent ? Math.max(extent.x, extent.y) : 0;

function frameFromTick(header: Header, tick: Tick): Frame {
  const { ego, actors = [] } = tick;
  if (!validMotion(ego) || !Array.isArray(actors)) throw new Error("Invalid tick");
  const egoSpeed = speed(ego);
  let ttc: number | undefined;
  let blocker: Frame["blocker"];
  let nonVehicleBlocker: Frame["nonVehicleBlocker"];
  for (const actor of actors) {
    if (!validMotion(actor) || !validPoint(actor.extent)) throw new Error("Invalid actor");
    const time = collisionTime(ego, actor, radius(header.ego_extent) + radius(actor.extent));
    if (time !== null && (ttc === undefined || time < ttc)) ttc = time;
    if (egoSpeed < stillSpeedMs && stoppedAhead(ego, actor, speed(actor))) {
      const distance = mapDistance(actor, ego);
      // A pedestrian or static obstacle still interrupts freezing, even alongside a scripted car.
      if (actor.type !== "vehicle" && (!nonVehicleBlocker || distance < nonVehicleBlocker.distance))
        nonVehicleBlocker = { id: actor.id, distance };
      // Prefer a scenario actor over background traffic, then break ties
      // independently of the order in which CARLA reported the actors.
      const scripted = Object.values(header.scripted_actors ?? {}).includes(actor.id);
      if (!blocker || (scripted && !blocker.scripted) || (scripted === blocker.scripted &&
          (distance < blocker.distance || (distance === blocker.distance && actor.id < blocker.id))))
        blocker = { id: actor.id, distance, scripted };
    }
  }
  return {
    t: tick.t, ego, speed: egoSpeed * 3.6, actors, ttc, blocker, nonVehicleBlocker,
    light: tick.traffic_light, signals: tick.signals, signalId: tick.signal_id,
    acceleration: Number.isFinite(ego.ax) && Number.isFinite(ego.ay) ? Math.hypot(ego.ax!, ego.ay!) : undefined,
    limit: header.route_speed_limit_kmh ?? ego.speed_limit_kmh,
    distance: header.goal && validPoint(header.goal) ? mapDistance(ego, header.goal) : undefined,
  };
}

const canonical = (id: string) => id.trim().toLowerCase().replace(/^[{(]|[})]$/g, "").replaceAll("-", "");

// Only the collector owns mutable arrays. The UI receives independent snapshots.
export function telemetryCollector(runId: string) {
  const frames: Frame[] = [];
  const events: Event[] = [];
  let header: Header | undefined;
  let end: End | undefined;

  function append(record: WireRecord) {
    if (end) throw new Error("Unexpected record after end");
    if (record.kind === "header") {
      if (typeof record.run_id !== "string" || canonical(runId) !== canonical(record.run_id))
        throw new RunTelemetryIdentityError();
      if (header || record.format !== "asx.telemetry/1" || record.synthetic || record.simulated)
        throw new Error("Invalid telemetry header");
      header = record;
      return;
    }
    if (!header || !Number.isFinite(record.t) || record.t < 0) throw new Error("Invalid telemetry");
    if (record.kind === "end") {
      end = record;
      return;
    }
    if (typeof record.post_stop !== "boolean") throw new Error("Missing post_stop");
    if (record.post_stop) return;
    if (record.kind === "event") events.push(record);
    else if (record.kind === "tick" && record.t >= (frames.at(-1)?.t ?? 0)) frames.push(frameFromTick(header, record));
    else throw new Error("Invalid record");
  }

  return {
    append,
    snapshot: (): Recording => ({ header, frames: frames.slice(), events: events.slice(), end }),
  };
}

export function progressFrame(snapshot: RunProgress, runId: string): Frame | undefined {
  const point = snapshot.progress;
  if (snapshot.runId !== runId || !point ||
    ![point.egoX, point.egoY, point.speedKmh, point.simulationTimeS].every(Number.isFinite)) return;
  return { t: point.simulationTimeS, ego: { x: point.egoX, y: point.egoY, z: point.egoZ }, speed: point.speedKmh };
}

// Preserve full-resolution simulation timing. A sampled artifacts window can miss
// the final pre-stop tick, brief TTC warnings and changes to continuous intervals.
export async function loadRecording(client: TeamApiClient, runId: string, signal: AbortSignal) {
  const source = operationsApi(client).runTelemetry;
  if (!source) return;
  const blob = await source(runId);
  signal.throwIfAborted();
  const reader = blob.stream().getReader();
  const collector = telemetryCollector(runId);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let remainder = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      const lines = (remainder + decoder.decode(value, { stream: !done })).split("\n");
      remainder = done ? "" : lines.pop()!;
      for (const line of lines) if (line.trim()) collector.append(JSON.parse(line));
      if (done) break;
    }
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
  const recording = collector.snapshot();
  if (!recording.end) throw new Error("Incomplete recording");
  return recording;
}

export function frameIndexAt(frames: Frame[], seconds: number) {
  let low = 0, high = frames.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (frames[mid].t <= seconds) low = mid + 1;
    else high = mid;
  }
  return Math.max(0, low - 1);
}

export type Check = "collision" | "lane_invasion" | "ttc" | "red_light" | "route_incomplete" | "freezing" | "speeding";

type Stop = { start: number; duration: number };
export interface ThresholdFindings {
  stop?: Stop;
  freezeDetectedAt?: number;
  stoppedFor?: (number | undefined)[];
  incompleteAt?: number;
  blockedTimeout?: boolean;
}

// Apply the pinned Oracle thresholds to the same pre-stop ticks for live and replay.
export function thresholdFindings(data: Recording, config: OracleConfig,
  evaluation?: RunResult["evaluations"][number]): ThresholdFindings {
  const findings: ThresholdFindings = {};
  const last = data.frames.at(-1);
  if (data.end && isOracleCheckEnabled(config, "route_incomplete")) {
    const { outcome, t } = data.end;
    if (outcome === "TIMED_OUT") {
      // Only the route check uses the scripted blocker on the last scored tick.
      // Older recordings may lack the actor ID mapping.
      const savedWarning = evaluation?.violations.some(v => v.check === "route_incomplete" &&
        v.severity?.toUpperCase() === "WARNING" &&
        (v.details as { reason?: string } | null)?.reason === "blocked_by_scenario_actor");
      if (last?.blocker?.scripted || savedWarning) findings.blockedTimeout = true;
      else findings.incompleteAt = t;
    } else if (outcome === "COMPLETED" && last?.distance != null && last.distance > config.routeGoalToleranceM) {
      findings.incompleteAt = t;
    }
  }
  if (!isOracleCheckEnabled(config, "freezing")) return findings;
  let current: Stop | undefined;
  const warmup = data.header?.warmup_s ?? 0;
  findings.stoppedFor = data.frames.map(frame => {
    // Older recordings may identify Ego's light only through signal_id.
    const light = frame.light ?? (frame.signalId && frame.signals?.[frame.signalId]);
    if (frame.nonVehicleBlocker || light === "red" || frame.speed >= stillSpeedMs * 3.6 || frame.t < warmup ||
        (frame.distance != null && frame.distance <= config.routeGoalToleranceM)) {
      current = undefined;
      return undefined;
    }
    current ??= { start: frame.t, duration: 0 };
    current.duration = frame.t - current.start;
    if (!findings.stop && current.duration > config.freezingMaxStillS) {
      findings.stop = current;
      findings.freezeDetectedAt = frame.t;
    }
    return current.duration;
  });
  return findings;
}

// The table and playback share detection times. The start of a continuous stop
// or speeding interval is too early, and TTC is a per-frame warning.
export function observedChecks(data: Recording, config: OracleConfig, thresholds = thresholdFindings(data, config)) {
  const observed: Partial<Record<Check, number>> = {};
  if (thresholds.freezeDetectedAt != null) observed.freezing = thresholds.freezeDetectedAt;
  if (thresholds.incompleteAt != null) observed.route_incomplete = thresholds.incompleteAt;
  for (const event of data.events) {
    const key = event.type;
    if (key !== "collision" && key !== "red_light" && key !== "lane_invasion") continue;
    if (key === "lane_invasion" && !(Array.isArray(event.markings) &&
        event.markings.some(m => m === "Solid" || m === "SolidSolid"))) continue;
    if (isOracleCheckEnabled(config, key)) observed[key] = Math.min(observed[key] ?? Infinity, event.t);
  }

  if (!isOracleCheckEnabled(config, "speeding")) return observed;
  let speedingSince: number | undefined;
  for (const frame of data.frames) {
    const speeding = frame.limit !== undefined && frame.speed - frame.limit > config.speedingToleranceKmh;
    speedingSince = speeding ? speedingSince ?? frame.t : undefined;
    if (speedingSince !== undefined && frame.t - speedingSince - config.speedingMinDurationS > 1e-7) {
      observed.speeding = frame.t;
      break;
    }
  }
  return observed;
}
