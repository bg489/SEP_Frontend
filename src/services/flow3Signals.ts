import type { TrafficSignal } from "./scenarioSignals";
import type { MapPoint } from "./teamMapGeometry";

/** Legacy ticks only say which colour Ego saw. Match the approach to its
 * controlled lane, since the closest pole often serves the opposite road. */
export function signalForEgo(ego: MapPoint, signals: readonly TrafficSignal[]): TrafficSignal | undefined {
  if (ego.yaw == null || !Number.isFinite(ego.yaw)) return;
  let best: TrafficSignal | undefined;
  let nearest = Infinity;
  for (const signal of signals) {
    for (const lane of signal.lanes) {
      const dx = lane.x - ego.x, dy = lane.y - ego.y;
      if (Math.abs(dx) > 21 || Math.abs(dy) > 21 || (ego.z != null && Math.abs(lane.z - ego.z) > 2)) continue;
      if (Math.cos((ego.yaw - lane.yaw) * Math.PI / 180) < Math.SQRT1_2) continue;
      const yaw = lane.yaw * Math.PI / 180, fx = Math.cos(yaw), fy = Math.sin(yaw);
      const ahead = dx * fx + dy * fy;
      if (ahead < -4 || ahead > 20 || Math.abs(dy * fx - dx * fy) > lane.width / 2) continue;
      const distance = Math.hypot(dx, dy);
      if (distance < nearest) {
        nearest = distance;
        best = signal;
      }
    }
  }
  return best;
}
