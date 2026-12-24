import type { MapPoint } from "./teamMapGeometry";

type XYZ = [number, number, number];
type Pose = { x: number; y: number; z: number; yaw: number };
type Segment = { a: XYZ; b: XYZ };
export type LaneCrossing = { point: MapPoint; line: MapPoint[] };

const cell = (coordinate: number) => Math.floor(coordinate / 16);

function* cellsBetween(a: XYZ, b: XYZ) {
  for (let x = cell(Math.min(a[0], b[0])); x <= cell(Math.max(a[0], b[0])); x++) {
    for (let y = cell(Math.min(a[1], b[1])); y <= cell(Math.max(a[1], b[1])); y++) {
      yield x + "," + y;
    }
  }
}

function corners(p: Pose, length: number, width: number) {
  const yaw = p.yaw * Math.PI / 180, cos = Math.cos(yaw), sin = Math.sin(yaw);
  const corner = (x: number, y: number): XYZ => [p.x + x * cos - y * sin, p.y + x * sin + y * cos, p.z];
  return [corner(length, width), corner(length, -width), corner(-length, width), corner(-length, -width)];
}

// Intersect the swept corner with a finite stripe. Interpolate elevation on
// both segments to exclude the road underneath an overpass.
function intersect([x, y, z]: XYZ, [u, v, w]: XYZ, { a, b }: Segment): LaneCrossing | null {
  const dx = u - x, dy = v - y, mx = b[0] - a[0], my = b[1] - a[1];
  const det = dx * my - dy * mx;
  if (Math.abs(det) < 1e-9) return null;
  const t = ((a[0] - x) * my - (a[1] - y) * mx) / det;
  const s = ((a[0] - x) * dy - (a[1] - y) * dx) / det;
  if (t <= 0 || t > 1 || s < 0 || s > 1 || Math.abs(z + t * (w - z) - a[2] - s * (b[2] - a[2])) > 1.5) return null;
  return { point: { x: x + t * dx, y: y + t * dy }, line: [a, b].map(([x, y, z]) => ({ x, y, z })) };
}

/** Only Solid and SolidSolid are exported from OpenDRIVE, matching OracleEvaluator.
 * Sweep all four corners as in CARLA's lane-invasion sensor, using the same
 * estimated vehicle footprint as the other 2D checks. */
export class SolidMarkings {
  private readonly cells = new Map<string, Segment[]>();

  constructor(lines: XYZ[][]) {
    for (const line of lines) for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i], segment = { a, b };
      for (const key of cellsBetween(a, b)) {
        const list = this.cells.get(key);
        if (list) list.push(segment);
        else this.cells.set(key, [segment]);
      }
    }
  }

  crossing(previous: Pose, current: Pose, halfLength: number, halfWidth: number): LaneCrossing | null {
    if (!this.cells.size || (previous.x === current.x && previous.y === current.y && previous.yaw === current.yaw)) return null;
    const from = corners(previous, halfLength, halfWidth), to = corners(current, halfLength, halfWidth);
    for (let i = 0; i < from.length; i++) {
      const a = from[i], b = to[i];
      for (const key of cellsBetween(a, b)) {
        for (const segment of this.cells.get(key) ?? []) {
          const hit = intersect(a, b, segment);
          if (hit) return hit;
        }
      }
    }
    return null;
  }
}
