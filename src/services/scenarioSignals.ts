import { baseMapName } from "../data/mapNames";
import { mapDistance, type MapPoint } from "./teamMapGeometry";

/** Centre of a lane's stop line, in CARLA metres. Yaw follows traffic in degrees. */
export interface SignalLane {
  x: number;
  y: number;
  z: number;
  yaw: number;
  width: number;
}

/** OpenDRIVE pole and junction IDs. Phase is the zero-based preview order. */
export interface TrafficSignal {
  id: string;
  groupId: string;
  phase: number;
  phaseCount: number;
  x: number;
  y: number;
  z: number;
  lanes: SignalLane[];
}

export interface SignalStop {
  signal: TrafficSignal;
  lane: SignalLane;
  /** Planar path distance to the line, before allowing for vehicle length. */
  distance: number;
}

const towns = import.meta.glob<TrafficSignal[]>("../data/signals/*.json", { eager: true, import: "default" });
const empty: TrafficSignal[] = [];

export function scenarioSignals(town: string): TrafficSignal[] {
  return towns[`../data/signals/${baseMapName(town)}.json`] ?? empty;
}

/** Intersect the route with each controlled lane, including between samples.
 * A pole may be well beyond the junction or shared by several lanes.
 */
export function signalStops(path: readonly MapPoint[], signals: readonly TrafficSignal[]): SignalStop[] {
  if (path.length < 2 || !signals.length) return [];
  const distances = [0];
  for (let i = 1; i < path.length; i++) distances.push(distances[i - 1] + mapDistance(path[i - 1], path[i]));
  const stops: SignalStop[] = [];
  for (const signal of signals) {
    for (const lane of signal.lanes) {
      const yaw = lane.yaw * Math.PI / 180;
      const fx = Math.cos(yaw), fy = Math.sin(yaw);
      for (let i = 1; i < path.length; i++) {
        const a = path[i - 1], b = path[i], length = distances[i] - distances[i - 1];
        const dx = b.x - a.x, dy = b.y - a.y;
        const forward = dx * fx + dy * fy;
        // Only approach from the controlled direction, within 45 degrees.
        if (forward <= length * Math.SQRT1_2) continue;
        const x = lane.x - a.x, y = lane.y - a.y;
        const along = x * fx + y * fy;
        if (along < 0 || along > forward) continue;
        const t = along / forward;
        const lateral = (y - t * dy) * fx - (x - t * dx) * fy;
        if (Math.abs(lateral) > lane.width / 2) continue;
        const z = a.z == null || b.z == null ? a.z ?? b.z : a.z + t * (b.z - a.z);
        if (z != null && Math.abs(z - lane.z) > 2) continue;
        stops.push({ signal, lane, distance: distances[i - 1] + t * length });
      }
    }
  }
  stops.sort((a, b) => a.distance - b.distance);
  // A sample exactly on the line, or a lane change over staggered lines,
  // can intersect the same control twice. Keep later visits on looped routes.
  return stops.filter((stop, i) => !i || stop.signal !== stops[i - 1].signal ||
    stop.distance - stops[i - 1].distance > stop.lane.width);
}
