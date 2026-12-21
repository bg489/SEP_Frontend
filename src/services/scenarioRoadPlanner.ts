import type { MapPoint } from "./teamMapGeometry";

type XYZ = [number, number, number];
export interface RoadData {
  town: string;
  vertices: XYZ[];
  // Directed CARLA graph. A nonnegative change index links to the adjacent lane.
  edges: [from: number, to: number, cost: number, change: number, shape: XYZ[]][];
  spawns: [x: number, y: number, z: number, lane: number, sx: number, sy: number, sz: number][];
}
interface Lane { from: number; to: number; cost: number; change: number; shape: MapPoint[] }
interface Position { lane: Lane; point: MapPoint }
interface Visit { vertex: number; distance: number; priority: number; via?: Lane; previous?: Visit }

const point = ([x, y, z]: XYZ): MapPoint => ({ x, y, z });
const key = ({ x, y, z = 0 }: MapPoint) => [x, y, z].map(n => Math.round(n * 100)).join(",");
const distance = (a: MapPoint, b: MapPoint) =>
  Math.hypot(a.x - b.x, a.y - b.y, a.z == null || b.z == null ? 0 : a.z - b.z);

function nearest(path: MapPoint[], position: MapPoint, start = 0, end = path.length) {
  let index = start, best = Infinity;
  for (let i = start; i < end; i++) {
    const d = distance(position, path[i]);
    if (d < best) { best = d; index = i; }
  }
  return { index, best };
}

// On very short GRP edges the first 2 m sample can already lie past
// the exit. Using it would briefly reverse an otherwise continuous drive.
function forwardShape({ shape }: Lane) {
  return shape.length === 3 && distance(shape[0], shape[1]) >= distance(shape[0], shape[2])
    ? [shape[0], shape[2]] : shape;
}

/** Browser preview of CARLA 0.9.16 GlobalRoutePlanner, sampled at 2 m like the worker.
 * Graph generation lives in scripts/export-carla-roads.py. Never substitute an
 * off-road chord when the lanes do not connect or an endpoint cannot be localized.
 */
export class ScenarioRoadPlanner {
  private readonly lanes: Lane[];
  private readonly vertices: MapPoint[];
  private readonly outgoing: Lane[][];
  private readonly anchors = new Map<string, Position>();

  constructor(data: RoadData) {
    this.vertices = data.vertices.map(point);
    this.outgoing = this.vertices.map(() => []);
    this.lanes = data.edges.map(([from, to, cost, change, geometry]) => {
      const lane = { from, to, cost, change, shape: geometry.map(point) };
      this.outgoing[from].push(lane);
      return lane;
    });
    for (const [x, y, z, lane, sx, sy, sz] of data.spawns) {
      this.anchors.set(key({ x, y, z }), { lane: this.lanes[lane], point: { x: sx, y: sy, z: sz } });
    }
  }

  private localize(location: MapPoint): Position | null {
    const anchor = this.anchors.get(key(location));
    if (anchor) return anchor;
    // Imported coordinates can be explicit world positions instead of spawn IDs.
    // Include elevation to keep bridges and the streets under them separate.
    let best = 3.0;
    let found: Position | null = null;
    for (const lane of this.lanes) {
      if (lane.change >= 0) continue;
      const candidate = nearest(lane.shape, location);
      if (candidate.best < best) {
        best = candidate.best;
        found = { lane, point: lane.shape[candidate.index] };
      }
    }
    return found;
  }

  /** Preview vehicles without a destination on the current lane. At a fork,
   * prefer the connected lane whose overall displacement is most nearly straight.
   */
  followLane(start: MapPoint, metres: number): MapPoint[] {
    const source = this.localize(start);
    if (!source) return [];
    const path = [source.point];
    let remaining = Math.min(metres, 2000);
    let lane: Lane | undefined = source.lane;
    const first = forwardShape(lane);
    let index = nearest(first, source.point).index;
    // A spawn can be a fraction of a sample ahead of its nearest vertex.
    const p = first[index], q = first[index + 1];
    if (q && (source.point.x - p.x) * (q.x - p.x) + (source.point.y - p.y) * (q.y - p.y) >= 0) index++;
    for (let hop = 0; lane && remaining > 0 && hop < 1024; hop++) {
      const shape = forwardShape(lane);
      for (; index < shape.length; index++) {
        const a = path.at(-1)!, b = shape[index], step = distance(a, b);
        if (step > 5) return path;
        if (step < 0.05) continue;
        if (step > remaining) {
          const t = remaining / step;
          path.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z! + (b.z! - a.z!) * t });
          return path;
        }
        path.push(b);
        remaining -= step;
        if (remaining < 0.001) return path;
      }
      const entry = shape.at(-2)!, exit = shape.at(-1)!;
      let next: Lane | undefined, best = -Infinity;
      for (const candidate of this.outgoing[lane.to]) {
        // Ignore lateral links and zero-length loops from rounded GRP vertices.
        if (candidate.change >= 0 || candidate.from === candidate.to || candidate.shape.length < 2) continue;
        const a = candidate.shape[0], b = candidate.shape.at(-1)!;
        if (distance(exit, a) > 1) continue;
        const score = ((exit.x - entry.x) * (b.x - a.x) + (exit.y - entry.y) * (b.y - a.y)) / distance(a, b);
        if (score > best) { best = score; next = candidate; }
      }
      lane = next;
      index = 0;
    }
    return path;
  }

  private search(from: number, to: number): Lane[] | null {
    // Stable A*: use GRP lengths (including its zero-cost lane-change links),
    // the 3D vertex heuristic and insertion order for equal scores.
    const open: Visit[] = [{ vertex: from, priority: 0, distance: 0 }];
    const costs = new Map([[from, 0]]);
    while (open.length) {
      let index = 0;
      for (let i = 1; i < open.length; i++) {
        if (open[i].priority < open[index].priority) index = i;
      }
      const [visit] = open.splice(index, 1);
      if (visit.distance !== costs.get(visit.vertex)) continue;
      if (visit.vertex === to) {
        const path: Lane[] = [];
        for (let v: Visit | undefined = visit; v?.via; v = v.previous) path.push(v.via);
        return path.reverse();
      }
      for (const lane of this.outgoing[visit.vertex]) {
        const next = visit.distance + lane.cost;
        if (next >= (costs.get(lane.to) ?? Infinity)) continue;
        costs.set(lane.to, next);
        const priority = next + distance(this.vertices[lane.to], this.vertices[to]);
        open.push({ vertex: lane.to, distance: next, priority, via: lane, previous: visit });
      }
    }
    return null;
  }

  private leg(start: MapPoint, end: MapPoint): MapPoint[] | null {
    const src = this.localize(start), dst = this.localize(end);
    if (!src || !dst) return null;
    const edges = this.search(src.lane.from, dst.lane.from);
    if (!edges) return null;
    edges.push(dst.lane);
    const path = [src.point];
    let current = src.point;
    for (const edge of edges) {
      if (edge.change >= 0) {
        // GRP advances five samples into the neighboring lane. Ease the lateral
        // shift between the two lane centres, keeping the neighboring curvature.
        const lane = this.lanes[edge.change];
        const shape = lane.shape;
        if (!shape.length) return null;
        const i = shape.length > 2 ? nearest(shape, current, 1, shape.length - 1).index : shape.length - 1;
        // The five-sample lookahead can overshoot a destination just past
        // a lane change. Stop the preview at the requested lane position.
        const target = lane === dst.lane ? nearest(shape, dst.point).index : shape.length - 1;
        if (target < i && i - target > 1) return null;
        const j = Math.min(target, i + 5, Math.max(i, shape.length - 2));
        if (distance(current, shape[i]) > 7 || distance(current, shape[j]) > 16) return null;
        for (let k = i + 1; k < j; k++) {
          const t = (k - i) / (j - i);
          const offset = 1 - t * t * (3 - 2 * t);
          path.push({
            x: shape[k].x + offset * (current.x - shape[i].x),
            y: shape[k].y + offset * (current.y - shape[i].y), z: shape[k].z,
          });
        }
        current = shape[j];
        path.push(current);
        continue;
      }
      const shape = edge.shape;
      const first = nearest(shape, current).index;
      const last = edge === dst.lane ? nearest(shape, dst.point).index : shape.length - 1;
      // A destination behind us on this directed lane yields no drivable
      // GRP trace. Ask for an intermediate waypoint rather than reversing.
      if (first > last || distance(current, shape[first]) > 5) return null;
      for (let k = first; k <= last; k++) {
        const p = shape[k];
        if (distance(current, p) > 5) return null;
        if (distance(current, p) > 0.05) path.push(p);
        current = p;
      }
    }
    if (distance(current, dst.point) > 4) return null;
    if (distance(current, dst.point) > 0.05) path.push(dst.point);
    // Avoid a short backwards segment at either end when the nearest sampled
    // point lies just outside the requested interval.
    if (path.length > 2 && distance(path[0], path[1]) < 1.5 && distance(path[0], path[2]) <= 5) path.splice(1, 1);
    if (path.length > 2 && distance(path.at(-1)!, path.at(-2)!) < 1.5 && distance(path.at(-1)!, path.at(-3)!) <= 5) path.splice(-2, 1);
    if (path.some((p, i) => i > 0 && distance(p, path[i - 1]) > 5)) return null;
    return path;
  }

  trace(stops: MapPoint[]): MapPoint[] | null {
    if (stops.length < 2) return stops;
    const path: MapPoint[] = [];
    for (let i = 1; i < stops.length; i++) {
      const leg = this.leg(stops[i - 1], stops[i]);
      if (!leg || leg.length < 2) return null;
      for (let k = i === 1 ? 0 : 1; k < leg.length; k++) path.push(leg[k]);
    }
    return path;
  }
}
