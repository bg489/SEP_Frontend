import { observedChecks, thresholdFindings, type Check, type Frame, type Recording, type ThresholdFindings } from "./flow3Telemetry";
import { scenarioSignals, signalStops, type TrafficSignal } from "./scenarioSignals";
import { mapDistance } from "./teamMapGeometry";
import type { OracleConfig, RunResult } from "./teamOperations";
import { isOracleCheckEnabled } from "./teamScenarioOracle";

export type TimedFinding = { check: string; at: number };

export interface Findings extends ThresholdFindings {
  detected?: Partial<Record<Check, number>>;
  red?: { time: number; recorded: boolean; observedAt?: number };
}

function front(frame: Frame, extent: number) {
  const { x, y, z, yaw } = frame.ego;
  if (yaw == null || !Number.isFinite(yaw)) return;
  const angle = yaw * Math.PI / 180;
  return { x: x + extent * Math.cos(angle), y: y + extent * Math.sin(angle), z };
}

function phase(frame: Frame, id: string) {
  return frame.signals?.[id] ?? (!frame.signalId || frame.signalId === id ? frame.light : undefined);
}

// Older recordings only have Ego's light inside the trigger volume. A red
// crossing plus 8 m of travel is evidence, never a substitute for the worker's
// red_light event: the phase after leaving the volume may be unknown.
function crossing(data: Recording, signals: TrafficSignal[]) {
  const { frames, header } = data;
  const extent = header?.ego_extent?.x;
  if (!extent || !signals.length) return;
  const byId = new Map(signals.map(signal => [signal.id, signal]));
  const step = header.fixed_delta_seconds;
  const maxGap = step && step > 0 ? step * 1.5 : 0.25;
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1], b = frames[i];
    if (b.t <= a.t || b.t - a.t > maxGap || a.t < (header.warmup_s ?? 0) ||
        (a.light !== "red" && !a.signals) || (b.light !== "red" && !b.signals)) continue;
    const candidates = b.signals ? Object.keys(b.signals)
      .filter(id => phase(b, id) === "red" && phase(a, id) === "red")
      .map(id => byId.get(id)).filter((s): s is TrafficSignal => !!s) : signals;
    if (!candidates.length) continue;
    const from = front(a, extent), to = front(b, extent);
    if (!from || !to) continue;
    for (const stop of signalStops([from, to], candidates)) {
      const id = stop.signal.id;
      if (phase(a, id) !== "red" || phase(b, id) !== "red") continue;
      const yaw = stop.lane.yaw * Math.PI / 180;
      for (let j = i + 1; j < frames.length; j++) {
        const f = frames[j], color = phase(f, id);
        if (f.t - frames[j - 1].t > maxGap || f.speed < 1.8 ||
            color === "green" || color === "yellow" || color === "off") break;
        const dx = f.ego.x - b.ego.x, dy = f.ego.y - b.ego.y;
        if (dx * Math.cos(yaw) + dy * Math.sin(yaw) >= 8)
          return { time: a.t + (b.t - a.t) * stop.distance / mapDistance(from, to), observedAt: f.t, recorded: false };
      }
    }
  }
}

export function telemetryFindings(data: Recording, config: OracleConfig | undefined, town: string,
  evaluation?: RunResult["evaluations"][number]): Findings {
  if (!config || !data.header) return {};
  const findings: Findings = thresholdFindings(data, config, evaluation);
  findings.detected = observedChecks(data, config, findings);
  if (isOracleCheckEnabled(config, "red_light")) {
    const time = findings.detected.red_light;
    findings.red = time == null ? crossing(data, scenarioSignals(town)) : { time, recorded: true };
  }
  return findings;
}
