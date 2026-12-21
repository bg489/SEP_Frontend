import { mapDistance, type MapPoint } from "./teamMapGeometry";
import type { TeamSpawnPoint } from "./teamReferenceData";

interface Calibration {
  height: number;
  // CARLA world metres to a 600-unit-wide plane at the supplied photo's aspect ratio.
  affine: [number, number, number, number, number, number];
  perspective: [number, number, number];
}

// Fitted to the lane centres on each bundled 0.9.16 aerial photo. The camera
// angle and altitude vary: Town05 faces the opposite way to Town04. Heights
// matter on overpasses. The API continues to receive the original spawn IDs.
const calibration: Record<string, Calibration> = {
  Town01: { height: 337.5, affine: [-0.8751, -0.011301, 482.047733, 0.011898, -0.885468, 305.385337],
    perspective: [0.000003178, -0.000044556, 0] },
  Town02: { height: 337.5, affine: [1.315459, -0.005568, 168.160121, -0.001086, 1.311368, -87.83653],
    perspective: [-0.000025609, 0.000020107, 0] },
  Town03: { height: 337.5, affine: [0.009204, -0.727774, 296.678005, 0.724166, 0.005058, 124.365137],
    perspective: [-0.000009, -0.000053141, 0.001395401] },
  Town04: { height: 600, affine: [0.007152, 0.554472, 285.05604, -0.5547, 0.006133, 303.730291],
    perspective: [5.18e-7, -0.000014369, 0.000931212] },
  Town05: { height: 600, affine: [-0.021229, 0.995969, 300.780398, -0.996919, -0.019289, 278.538501],
    perspective: [0.000004068, -0.000057105, 0.002388659] },
  Town10HD: { height: 600, affine: [2.242516, -0.042196, 307.381007, 0.028697, 2.253291, 214.790601],
    perspective: [0.000010466, -0.000020342, 0] },
};

export function routeProjection(name: string, spawns: TeamSpawnPoint[]) {
  const known = calibration[name.replace(/_Opt$/, "")];
  const xs = spawns.map(p => p.x), ys = spawns.map(p => p.y);
  const left = Math.min(...xs), top = Math.min(...ys);
  const width = Math.max(...xs) - left, height = Math.max(...ys) - top;
  const scale = 540 / Math.max(1, width, height);
  const [a, b, c, d, e, f] = known?.affine ?? [scale, 0, 300 - scale * (left + width / 2), 0, scale, 300 - scale * (top + height / 2)];
  const determinant = a * e - b * d;
  const [g, h, q] = known?.perspective ?? [0, 0, 0];
  const centerY = (known?.height ?? 600) / 2;
  const project = ({ x, y, z = 0 }: MapPoint) => {
    const u = x * a + y * b + c - 300, v = x * d + y * e + f - centerY;
    const depth = 1 + u * g + v * h - z * q;
    return { x: 300 + u / depth, y: centerY + v / depth };
  };
  const locations = spawns.map(point => ({ point, at: project(point) }));
  function pick(at: MapPoint): MapPoint | null {
    if (!locations.length) return null;
    const closest = locations.reduce((best, entry) =>
      mapDistance(entry.at, at) < mapDistance(best.at, at) ? entry : best);
    // Select by screen distance, including the offset of elevated roads.
    const u = at.x - 300, v = at.y - centerY;
    const depth = (1 - closest.point.z * q) / (1 - u * g - v * h);
    const dx = u * depth + 300 - c, dy = v * depth + centerY - f;
    const x = (dx * e - dy * b) / determinant;
    const y = (dy * a - dx * d) / determinant;
    return mapDistance(closest.point, { x, y }) <= 15 ? closest.point : null;
  }
  return { project, pick, width: 600, height: known?.height ?? 600 };
}
