import { baseMapName } from "../data/mapNames";
import type { MapPoint } from "./teamMapGeometry";

export interface WalkwayData {
  vertices: [number, number, number][];
  // First value is the Detour area, followed by clockwise vertex indices.
  polygons: number[][];
}

const sources = import.meta.glob<string>("../data/walkways/*.json", { query: "?raw", import: "default" });
const meshes = new Map<string, Promise<WalkwayData>>();

export function loadWalkways(name: string): Promise<WalkwayData> {
  const town = baseMapName(name);
  const cached = meshes.get(town);
  if (cached) return cached;
  const load = sources[`../data/walkways/${town}.json`];
  if (!load) return Promise.reject(new Error("Missing pedestrian navigation data"));
  const result = load().then(raw => JSON.parse(raw) as WalkwayData).catch(error => {
    meshes.delete(town);
    throw error;
  });
  meshes.set(town, result);
  return result;
}

type Point = Required<Pick<MapPoint, "x" | "y" | "z">>;
type Projection = { project: (p: MapPoint) => MapPoint; width: number; height: number };

function bounds(points: MapPoint[]) {
  const xs = points.map(p => p.x), ys = points.map(p => p.y);
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
}

function cross(a: MapPoint, b: MapPoint, p: MapPoint) {
  return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
}

// Recover the CARLA position on the selected face, including the elevation of
// the sidewalk or bridge. Pixel colours and vehicle spawn proximity are irrelevant.
function interpolate(p: MapPoint, plane: MapPoint[], world: Point[]): Point | null {
  const a = plane[0];
  for (let i = 1; i < plane.length - 1; i++) {
    const b = plane[i], c = plane[i + 1], area = cross(a, b, c);
    if (Math.abs(area) < 1e-9) continue;
    const u = cross(p, b, c) / area, v = cross(a, p, c) / area, w = 1 - u - v;
    if (Math.min(u, v, w) < -1e-8) continue;
    const value = (key: keyof Point) => u * world[0][key] + v * world[i][key] + w * world[i + 1][key];
    return { x: value("x"), y: value("y"), z: value("z") };
  }
  return null;
}

// Clip the entire segment to a convex Detour face. Sampling at fixed steps
// could miss a narrow wall or a gap between the ends of two sidewalks.
function clip(a: MapPoint, b: MapPoint, face: Point[]) {
  let from = 0, to = 1;
  for (let i = 0; i < face.length; i++) {
    const p = face[i], q = face[(i + 1) % face.length];
    const first = cross(p, q, a), last = cross(p, q, b);
    if (first > 1e-8 && last > 1e-8) return null;
    if (first > 1e-8) from = Math.max(from, first / (first - last));
    if (last > 1e-8) to = Math.min(to, first / (first - last));
    if (from > to + 1e-8) return null;
  }
  return { from, to };
}

export function createWalkways(data: WalkwayData, view: Projection) {
  // Lift the spawn slightly above the navigation surface as in CARLA scenarios.
  const world = data.vertices.map(([x, y, z]) => ({ x, y, z: z + 0.5 }));
  const screen = world.map(view.project);
  const edges = new Map<number, number>();
  const neighbours = data.polygons.map(() => [] as number[]);
  const overlay = ["", "", "", ""];
  const faces = data.polygons.map(([area, ...indices], index) => {
    const points = indices.map(id => world[id]), plane = indices.map(id => screen[id]);
    overlay[area] += "M" + plane.map(p => p.x.toFixed(3) + " " + p.y.toFixed(3)).join("L") + "Z";
    for (let i = 0; i < indices.length; i++) {
      const a = indices[i], b = indices[(i + 1) % indices.length];
      const key = Math.min(a, b) * world.length + Math.max(a, b);
      const other = edges.get(key);
      if (other !== undefined) {
        neighbours[index].push(other);
        neighbours[other].push(index);
      }
      edges.set(key, index);
    }
    return { points, plane, box: bounds(points), projected: bounds(plane) };
  });

  function pick(at: MapPoint) {
    if (at.x < 0 || at.y < 0 || at.x > view.width || at.y > view.height) return null;
    let selected: Point | null = null;
    for (const { projected: box, points, plane } of faces) {
      if (at.x < box.left || at.x > box.right || at.y < box.top || at.y > box.bottom) continue;
      const position = interpolate(at, plane, points);
      if (position && (!selected || selected.z < position.z)) selected = position;
    }
    return selected;
  }

  // Only move through shared mesh edges. A second deck with the same XY
  // coordinates must never serve as a shortcut over an obstruction.
  function canWalk(a: MapPoint, b: MapPoint) {
    const box = bounds([a, b]);
    const matchesHeight = (at: MapPoint, points: Point[]) => {
      const point = interpolate(at, points, points);
      return !!point && (at.z === undefined || Math.abs(point.z - at.z) <= 1);
    };
    const spans = new Map<number, { from: number; to: number }>();
    const reachable = new Set<number>();
    faces.forEach(({ points, box: cell }, id) => {
      if (cell.right < box.left || cell.left > box.right || cell.bottom < box.top || cell.top > box.bottom) return;
      const span = clip(a, b, points);
      if (!span) return;
      spans.set(id, span);
      if (span.from <= 1e-8 && matchesHeight(a, points)) reachable.add(id);
    });
    for (const id of reachable) {
      const span = spans.get(id)!;
      if (span.to >= 1 - 1e-8 && matchesHeight(b, faces[id].points)) return true;
      for (const next of neighbours[id]) {
        const other = spans.get(next);
        if (other && other.from <= span.to + 1e-8 && other.to >= span.from - 1e-8) reachable.add(next);
      }
    }
    return false;
  }

  function validPath(path: MapPoint[]) {
    if (!path.length) return true;
    if (path.length === 1) return canWalk(path[0], path[0]);
    if (!path.every((p, i) => !i || canWalk(path[i - 1], p))) return false;
    // The recorder aims straight at sync.point. Intermediate preview stops
    // cannot be used to disguise a blocked start-to-target crossing.
    return path.length === 2 || canWalk(path[0], path[path.length - 1]);
  }

  // The bundled Town05 walker starts ~0.32 m outside CARLA's inset sidewalk
  // mesh. For an existing crossing only, trim that small spawn margin along
  // the actual first segment. Never bridge a gap, shift the destination, or
  // relax the checks used when the user draws a new path.
  function previewPath(path: MapPoint[]) {
    if (validPath(path)) return path;
    if (path.length < 2 || canWalk(path[0], path[0])) return null;
    const [start, end] = path;
    const length = Math.hypot(end.x - start.x, end.y - start.y);
    if (length <= 0.4) return null;
    for (const { points } of faces) {
      const span = clip(start, end, points);
      if (!span || span.from * length > 0.4 || span.to <= span.from) continue;
      const t = span.from + Math.min(1e-6, (span.to - span.from) / 2);
      const first = {
        ...start, x: start.x + t * (end.x - start.x), y: start.y + t * (end.y - start.y),
      };
      const adjusted = [first, ...path.slice(1)];
      if (validPath(adjusted)) return adjusted;
    }
    return null;
  }

  return { pick, canWalk, validPath, previewPath, sidewalk: overlay[1], crossing: overlay[2], road: overlay[3] };
}
