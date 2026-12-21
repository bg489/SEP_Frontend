export interface RunTelemetryEvent {
  type: string;
  timeS: number;
  postStop: boolean;
}

export interface RunTelemetrySummary {
  peakSpeedKmh: number | null;
  distanceM: number | null;
  minTtcS: number | null;
  events: RunTelemetryEvent[];
  eventCount: number;
}

export class RunTelemetryIdentityError extends Error {
  constructor() {
    super("The telemetry belongs to a different run.");
    this.name = "RunTelemetryIdentityError";
  }
}

type TelemetryRecord = Record<string, unknown>;
type Motion = { x: number; y: number; vx: number; vy: number };

const eventPreviewLimit = 100;
const isObject = (value: unknown): value is TelemetryRecord =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

function normalizeRunId(value: string): string | null {
  let id = value.trim().toLowerCase();
  if ((id.startsWith("{") && id.endsWith("}")) || (id.startsWith("(") && id.endsWith(")"))) {
    id = id.slice(1, -1);
  }
  const guid = /^[0-9a-f]{32}$|^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
  return guid.test(id) ? id.replaceAll("-", "") : null;
}

function motion(value: unknown): Motion | null {
  if (!isObject(value)) return null;
  const { x, y, vx, vy } = value;
  return isFiniteNumber(x) && isFiniteNumber(y) && isFiniteNumber(vx) && isFiniteNumber(vy)
    ? { x, y, vx, vy }
    : null;
}

function radius(extent: unknown): number | null {
  if (!isObject(extent)) return null;
  const { x, y } = extent;
  return isFiniteNumber(x) && isFiniteNumber(y) ? Math.max(x, y) : null;
}

// The Oracle approximates each bounding box as a circle whose radius is its larger half-extent.
export function collisionTime(ego: Motion, actor: Motion, combinedRadius: number): number | null {
  const x = actor.x - ego.x;
  const y = actor.y - ego.y;
  const vx = actor.vx - ego.vx;
  const vy = actor.vy - ego.vy;
  const c = x * x + y * y - combinedRadius * combinedRadius;
  if (c <= 0) return 0;

  const a = vx * vx + vy * vy;
  const b = 2 * (x * vx + y * vy);
  const discriminant = b * b - 4 * a * c;
  if (a < 1e-9 || discriminant < 0) return null;
  const time = (-b - Math.sqrt(discriminant)) / (2 * a);
  return Number.isFinite(time) && time >= 0 ? time : null;
}

/** Summarizes a stored asx.telemetry/1 recording without retaining its ticks. */
export async function readRunTelemetry(
  stream: ReadableStream<Uint8Array>,
  expectedRunId: string,
  signal?: AbortSignal,
): Promise<RunTelemetrySummary> {
  const selectedRunId = normalizeRunId(expectedRunId);
  const summary: RunTelemetrySummary = {
    peakSpeedKmh: null, distanceM: null, minTtcS: null, events: [], eventCount: 0,
  };
  let hasHeader = false;
  let hasEnd = false;
  let egoRadius = 0;
  let previousEgo: Motion | null = null;
  let lastTickTime = -1;
  let lineNumber = 0;

  const invalid = (message: string) => new Error(`Telemetry line ${lineNumber}: ${message}`);
  const parseLine = (line: string) => {
    lineNumber += 1;
    if (!line.trim()) return;
    let value: unknown;
    try { value = JSON.parse(line); }
    catch { throw invalid("invalid JSON."); }
    if (!isObject(value)) throw invalid("expected a JSON object.");
    if (hasEnd) throw invalid("records cannot follow the end record.");

    if (!hasHeader) {
      if (value.kind !== "header") throw invalid("expected an asx.telemetry/1 header.");
      const artifactRunId = typeof value.run_id === "string" ? normalizeRunId(value.run_id) : null;
      if (artifactRunId && artifactRunId !== selectedRunId) throw new RunTelemetryIdentityError();
      if (!artifactRunId) throw invalid("missing or invalid run ID.");
      if (value.format !== "asx.telemetry/1") throw invalid("expected an asx.telemetry/1 header.");
      const extent = value.ego_extent == null ? 0 : radius(value.ego_extent);
      if (extent === null) throw invalid("invalid ego extent.");
      egoRadius = extent;
      hasHeader = true;
      return;
    }

    const { kind, t, post_stop: postStop } = value;
    if (!isFiniteNumber(t) || t < 0) throw invalid("invalid simulation time.");
    if (kind === "end") {
      if (typeof value.outcome !== "string" || !value.outcome) throw invalid("invalid outcome.");
      if (lastTickTime < 0 && value.outcome !== "INFRA_FAILED" && value.outcome !== "CANCELLED")
        throw invalid("no simulation ticks.");
      hasEnd = true;
      return;
    }
    if (typeof postStop !== "boolean") throw invalid("invalid post-stop flag.");
    if (kind === "event") {
      if (typeof value.type !== "string" || !value.type) throw invalid("invalid event type.");
      summary.eventCount += 1;
      if (summary.events.length < eventPreviewLimit) summary.events.push({ type: value.type, timeS: t, postStop });
      return;
    }
    if (kind !== "tick") throw invalid("unrecognized record kind.");
    if (t < lastTickTime) throw invalid("tick timestamps cannot decrease.");
    lastTickTime = t;
    const ego = motion(value.ego);
    if (!ego) throw invalid("invalid ego motion.");
    const actors = value.actors ?? [];
    if (!Array.isArray(actors)) throw invalid("actors must be an array.");

    if (!postStop) {
      const speed = Math.hypot(ego.vx, ego.vy) * 3.6;
      const step = previousEgo ? Math.hypot(ego.x - previousEgo.x, ego.y - previousEgo.y) : 0;
      summary.peakSpeedKmh = Math.max(summary.peakSpeedKmh ?? 0, speed);
      summary.distanceM = (summary.distanceM ?? 0) + step;
      previousEgo = ego;
    }

    for (const actor of actors) {
      const actorMotion = motion(actor);
      const actorRadius = isObject(actor) ? radius(actor.extent) : null;
      if (!actorMotion || actorRadius === null) throw invalid("invalid actor motion or extent.");
      if (postStop) continue;
      const time = collisionTime(ego, actorMotion, egoRadius + actorRadius);
      if (time !== null) summary.minTtcS = Math.min(summary.minTtcS ?? Infinity, time);
    }
  };

  const decoder = new TextDecoder("utf-8", { fatal: true });
  const reader = stream.getReader();
  const cancel = () => { void reader.cancel(signal?.reason).catch(() => undefined); };
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    signal?.throwIfAborted();
    const remaining: string[] = [];
    while (true) {
      const { done, value } = await reader.read();
      signal?.throwIfAborted();
      if (done) break;
      const decoded = decoder.decode(value, { stream: true });
      let start = 0;
      for (let end = decoded.indexOf("\n"); end >= 0; end = decoded.indexOf("\n", start)) {
        const part = decoded.slice(start, end);
        if (remaining.length) {
          remaining.push(part);
          parseLine(remaining.join(""));
          remaining.length = 0;
        } else {
          parseLine(part);
        }
        start = end + 1;
      }
      if (start < decoded.length) remaining.push(decoded.slice(start));
    }
    parseLine(remaining.join("") + decoder.decode());
    if (!hasEnd) throw new Error("The telemetry recording is incomplete. No end-of-run record was found.");
  } catch (error) {
    cancel();
    throw error;
  } finally {
    signal?.removeEventListener("abort", cancel);
    reader.releaseLock();
  }

  summary.events.sort((a, b) => a.timeS - b.timeS);
  return summary;
}
