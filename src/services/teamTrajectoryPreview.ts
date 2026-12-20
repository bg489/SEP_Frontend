import { mapDistance, type MapPoint } from "./teamMapGeometry";

function metresPerSecond(speedKmh: number) {
  return Number.isFinite(speedKmh) ? Math.max(speedKmh, 0) / 3.6 : 0;
}

export function trajectoryDuration(points: readonly MapPoint[], speedKmh: number): number {
  const speed = metresPerSecond(speedKmh);
  if (!speed) return 0;

  let distance = 0;
  for (let index = 1; index < points.length; index++) {
    distance += mapDistance(points[index - 1], points[index]);
  }
  return distance / speed;
}

export function trajectoryPosition(
  points: readonly MapPoint[],
  speedKmh: number,
  elapsedSeconds: number,
): { x: number; y: number; yaw: number } | null {
  const first = points[0];
  if (!first) return null;

  const speed = metresPerSecond(speedKmh);
  let remaining = speed && elapsedSeconds > 0 ? speed * elapsedSeconds : 0;
  let pose = { x: first.x, y: first.y, yaw: first.yaw ?? 0 };

  for (let index = 1; index < points.length; index++) {
    const start = points[index - 1];
    const end = points[index];
    const length = mapDistance(start, end);
    if (!length) continue;

    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const yaw = Math.atan2(dy, dx) * 180 / Math.PI;
    if (remaining < length) {
      const progress = remaining / length;
      return { x: start.x + dx * progress, y: start.y + dy * progress, yaw };
    }

    remaining -= length;
    pose = { x: end.x, y: end.y, yaw };
  }
  return pose;
}
