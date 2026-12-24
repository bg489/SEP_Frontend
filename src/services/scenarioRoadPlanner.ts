import type { MapPoint } from "./teamMapGeometry";
import type { SolidMarkings } from "./scenarioLaneMarkings";

type XYZ = [number, number, number];
export interface RoadData {
  town: string;
  vertices: XYZ[];
  // Directed CARLA graph. A nonnegative change index links to the adjacent lane.
  edges: [from: number, to: number, cost: number, change: number, shape: XYZ[]][];
  spawns: [x: number, y: number, z: number, lane: number, sx: number, sy: number, sz: number][];
  pivots?: [source: number, lane: number, sx: number, sy: number, sz: number][];
}
interface Lane { from: number; to: number; cost: number; change: number; shape: MapPoint[] }
// GRP searches from the snapped waypoint but tests arrival against the requested location.
interface Position { lane: Lane; point: MapPoint; location: MapPoint }
interface RoadPlan {
  /** Sparse stops for the worker, including any intermediate stops needed to go around a block. */
  stops: MapPoint[];
  /** Continuous lane samples for the map and playback. */
  path: MapPoint[];
}
interface Visit { vertex: number; distance: number; priority: number; via?: Lane; previous?: Visit }

const f32 = Math.fround;
const point = ([x, y, z]: XYZ): MapPoint => ({ x: f32(x), y: f32(y), z: f32(z) });
const key = ({ x, y, z = 0 }: MapPoint) => [x, y, z].map(f32).join(",");
const distance = (a: MapPoint, b: MapPoint) =>
  Math.hypot(a.x - b.x, a.y - b.y, a.z == null || b.z == null ? 0 : a.z - b.z);

// Match carla.Location.distance for sample ties. A* uses double precision instead.
function waypointDistance(a: MapPoint, b: MapPoint) {
  const x = f32(a.x - b.x), y = f32(a.y - b.y);
  const z = a.z == null || b.z == null ? 0 : f32(a.z - b.z);
  return f32(Math.sqrt(f32(f32(f32(x * x) + f32(y * y)) + f32(z * z))));
}

function nearest(path: MapPoint[], position: MapPoint, start = 0, end = path.length) {
  let index = start, best = Infinity;
  for (let i = start; i < end; i++) {
    const d = waypointDistance(position, path[i]);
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

// Two different stops can snap to the same 2 m sample. Compare their
// projections onto the local tangent before allowing a short direct leg.
function behind(shape: MapPoint[], index: number, start: MapPoint, end: MapPoint) {
  const a = shape[Math.max(0, index - 1)], b = shape[Math.min(shape.length - 1, index + 1)];
  return (end.x - start.x) * (b.x - a.x) + (end.y - start.y) * (b.y - a.y) < 0;
}

// Adjacent GRP edges can overlap by one sample. Only skip a point when
// it goes backwards and the next segment retraces that same piece of lane.
function retracesLane(before: MapPoint, last: MapPoint, sample: MapPoint, next: MapPoint) {
  if ((last.x - before.x) * (sample.x - last.x) + (last.y - before.y) * (sample.y - last.y) >= 0) return false;
  const reverse = distance(last, sample);
  if (reverse > 2.05) return false;
  const forward = distance(last, next);
  // Allow 2 cm of excess distance for curved lane samples. Use XYZ so a
  // crossing on another deck cannot remove a waypoint on this road.
  return forward <= 4 && reverse + forward - distance(sample, next) < 0.02;
}

/** Browser preview of CARLA 0.9.16 GlobalRoutePlanner, sampled at 2 m like the worker.
 * Graph generation lives in scripts/export-carla-roads.py. Never substitute an
 * off-road chord when the lanes do not connect or an endpoint cannot be localized.
 */
export class ScenarioRoadPlanner {
  private readonly lanes: Lane[];
  private readonly vertices: MapPoint[];
  private readonly outgoing: Lane[][];
  private readonly incoming: Lane[][];
  private readonly pivots = new Map<Lane, Position>();
  private readonly anchors = new Map<string, Position>();

  readonly markings?: SolidMarkings;

  constructor(data: RoadData, markings?: SolidMarkings) {
    this.markings = markings;
    this.vertices = data.vertices.map(point);
    this.outgoing = this.vertices.map(() => []);
    this.incoming = this.vertices.map(() => []);
    this.lanes = data.edges.map(([from, to, cost, change, geometry]) => {
      const lane = { from, to, cost, change, shape: geometry.map(point) };
      this.outgoing[from].push(lane);
      this.incoming[to].push(lane);
      return lane;
    });
    for (const [x, y, z, lane, sx, sy, sz] of data.spawns) {
      const location = point([x, y, z]);
      this.anchors.set(key(location), { lane: this.lanes[lane], point: point([sx, sy, sz]), location });
    }
    for (const [source, lane, sx, sy, sz] of data.pivots ?? []) {
      const road = this.lanes[source];
      const location = road.shape[Math.floor(road.shape.length / 2)];
      const via = { lane: this.lanes[lane], point: point([sx, sy, sz]), location };
      this.pivots.set(road, via);
      this.anchors.set(key(location), via);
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
        found = { lane, point: lane.shape[candidate.index], location };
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

  private search(from: number, to: number, allowChanges = true): Lane[] | null {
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
        if (!allowChanges && lane.change >= 0) continue;
        const next = visit.distance + lane.cost;
        if (next >= (costs.get(lane.to) ?? Infinity)) continue;
        costs.set(lane.to, next);
        const priority = next + distance(this.vertices[lane.to], this.vertices[to]);
        open.push({ vertex: lane.to, distance: next, priority, via: lane, previous: visit });
      }
    }
    return null;
  }

  /** One native GRP trace. Keep repeated samples, the lane-change hops and the
   * arrival window intact. Continuity checks only affect the editor's plan().
   */
  private samples(src: Position, dst: Position) {
    const edges = this.search(src.lane.from, dst.lane.from);
    if (!edges) return null;
    edges.push(dst.lane);
    const points: MapPoint[] = [];
    let current = src.point, continuous = true;
    for (const edge of edges) {
      if (edge.change >= 0) {
        // GRP uses only the interior path here. A short lane may have no
        // interior at all, or its closest sample may already be the last.
        const shape = this.lanes[edge.change].shape;
        if (!shape.length) return null;
        const i = shape.length > 2 ? nearest(shape, current, 1, shape.length - 1).index : shape.length - 1;
        const landing = shape.length > 2 ? shape[Math.min(i + 5, shape.length - 2)] : shape.at(-1)!;
        if (distance(current, shape[i]) > 7 || distance(current, landing) > 16) continuous = false;
        points.push(current, landing);
        current = landing;
        continue;
      }
      const shape = edge.shape;
      const first = nearest(shape, current).index;
      const final = edge === dst.lane;
      const pastGoal = final && first > nearest(shape, dst.point).index;
      for (let k = first; k < shape.length; k++) {
        if (distance(current, shape[k]) > 5) continuous = false;
        current = shape[k];
        points.push(current);
        if (final && (waypointDistance(current, dst.location) < 4 || pastGoal)) break;
      }
    }
    return { points, continuous };
  }

  /** Unmodified XYZ samples for a single call to GlobalRoutePlanner.trace_route. */
  traceRoute(start: MapPoint, goal: MapPoint): MapPoint[] | null {
    const src = this.localize(start), dst = this.localize(goal);
    return src && dst ? this.samples(src, dst)?.points ?? null : null;
  }

  /** The vehicle starts at its lane projection, not necessarily at the
   * closest 2 m GRP sample. Do not move the route drawn or saved by the editor.
   */
  playbackPath(start: MapPoint, path: MapPoint[]): MapPoint[] {
    if (path.length < 2) return path;
    const spawn = this.localize(start)?.point ?? path[0];
    const first = distance(spawn, path[0]) < 0.001 || behind(path, 0, spawn, path[0]) ? 1 : 0;
    const motion = [spawn];
    for (let i = first; i < path.length; i++) {
      const n = motion.length;
      if (n >= 2 && i + 1 < path.length && retracesLane(motion[n - 2], motion[n - 1], path[i], path[i + 1])) continue;
      motion.push(path[i]);
    }
    return motion;
  }

  private direct(src: Position, dst: Position): MapPoint[] | null {
    const trace = this.samples(src, dst);
    if (!trace?.continuous || !trace.points.length) return null;
    if (waypointDistance(trace.points.at(-1)!, dst.location) >= 4) return null;
    if (src.lane === dst.lane) {
      const shape = src.lane.shape;
      const first = nearest(shape, src.point).index, last = nearest(shape, dst.point).index;
      if (first > last || (first === last && behind(shape, first, src.point, dst.point))) return null;
    }
    // Drop exact repeats for playback. Subdivide only verified lane-change
    // hops for collision checks, without moving any native sample.
    const path = [trace.points[0]];
    for (let i = 1; i < trace.points.length; i++) {
      const a = trace.points[i - 1], b = trace.points[i], step = distance(a, b);
      if (step === 0) continue;
      const count = Math.ceil(step / 4);
      for (let k = 1; k < count; k++) {
        const t = k / count;
        path.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z! + (b.z! - a.z!) * t });
      }
      path.push(b);
    }
    if (path.length > 1) return path;
    // Both stops may already be inside the arrival window on the same lane.
    return src.lane === dst.lane && distance(src.point, dst.point) <= 4 ? [src.point, dst.point] : null;
  }

  private pivot(lane: Lane): Position {
    let position = this.pivots.get(lane);
    if (!position) {
      // Localize exactly as we will when the saved xyz waypoint is reloaded.
      const shape = forwardShape(lane);
      position = this.localize(shape[Math.floor(shape.length / 2)])!;
      this.pivots.set(lane, position);
    }
    return position;
  }

  private detour(src: Position, dst: Position): RoadPlan | null {
    // GRP searches from lane entry to lane entry. For two stops on one
    // directed edge that search is empty, even when a full circuit exists.
    // Require progress through the source exit before re-entering the goal.
    const around = this.search(src.lane.to, dst.lane.from);
    if (!around) return null;
    const roads = around.filter(e => e.change < 0 && e.from !== e.to);
    // A longer stretch leaves more room for a merge and avoids ambiguous
    // coordinates where several short turning links share a junction.
    const longest = roads.reduce<Lane | undefined>((best, road) =>
      !best || road.shape.length > best.shape.length ? road : best, undefined);
    // Each junction can span an approach, a turning link and an exit.
    // Consider the first such junction at each end before widening the search.
    const candidates = [longest, roads[Math.floor(roads.length / 2)], roads[0], roads.at(-1)];
    let exits = [src.lane], entries = [dst.lane];
    for (let hop = 0; hop < 3; hop++) {
      exits = exits.flatMap(e => this.outgoing[e.to]).filter(e => e.change < 0);
      entries = entries.flatMap(e => this.incoming[e.from]).filter(e => e.change < 0);
      candidates.push(...exits, ...entries);
    }
    const near = this.splitAt(src, dst, candidates);
    if (near) return near;
    // A chain of free lateral links can hide an alternative through the
    // junctions. Search again without those links to find other via points.
    const alternate = this.search(src.lane.to, dst.lane.from, false);
    return alternate && this.splitAt(src, dst, alternate.sort((a, b) => b.cost - a.cost));
  }

  // Split on a real road, never on a zero-cost lane change. Validate each
  // leg with ordinary GRP searches, as the worker will do on the saved stops.
  private splitAt(src: Position, dst: Position, candidates: (Lane | undefined)[]): RoadPlan | null {
    const starts = new Map<Position, MapPoint[]>(), ends = new Map<Position, MapPoint[]>();
    // Prefer the shortest continuous route among the candidate one-stop repairs.
    let best: RoadPlan | null = null, shortest = Infinity;
    for (const lane of new Set(candidates)) {
      if (!lane || lane.change >= 0 || lane.from === lane.to || !lane.shape.length) continue;
      const via = this.pivot(lane);
      if (distance(src.point, via.point) < 0.05 || distance(dst.point, via.point) < 0.05) continue;
      const first = this.direct(src, via);
      const last = this.direct(via, dst);
      if (first && last && distance(first.at(-1)!, last[0]) <= 5) {
        const path = first.concat(last);
        const metres = path.reduce((sum, p, i) => i ? sum + distance(path[i - 1], p) : 0, 0);
        if (metres < shortest) {
          best = { stops: [via.location], path };
          shortest = metres;
        }
        continue;
      }
      if (first) starts.set(via, first);
      if (last) ends.set(via, last);
    }
    if (best) return best;
    // Lane changes can overshoot a stop near either junction. Pin both
    // approaches when neither on its own is enough to constrain the route.
    for (const [a, first] of starts) {
      for (const [b, last] of ends) {
        const middle = this.direct(a, b);
        if (middle && distance(first.at(-1)!, middle[0]) <= 5 && distance(middle.at(-1)!, last[0]) <= 5) {
          return { stops: [a.location, b.location], path: first.concat(middle, last) };
        }
      }
    }
    return null;
  }

  plan(stops: MapPoint[]): RoadPlan | null {
    if (stops.length < 2) return { stops, path: stops };
    let src = this.localize(stops[0]);
    if (!src) return null;
    const path: MapPoint[] = [], resolved = [stops[0]];
    for (let i = 1; i < stops.length; i++) {
      const dst = this.localize(stops[i]);
      if (!dst || distance(src.point, dst.point) < 0.05) return null;
      let leg = this.direct(src, dst);
      if (!leg) {
        const detour = this.detour(src, dst);
        if (!detour) return null;
        leg = detour.path;
        resolved.push(...detour.stops);
      }
      resolved.push(stops[i]);
      // The recorder concatenates complete GRP legs. The previous leg may
      // finish up to 4 m before this one starts, so keep its first sample.
      if (path.length && distance(path.at(-1)!, leg[0]) > 5) return null;
      for (const sample of leg) path.push(sample);
      src = dst;
    }
    return { stops: resolved, path };
  }

  trace(stops: MapPoint[]): MapPoint[] | null {
    return this.plan(stops)?.path ?? null;
  }
}
