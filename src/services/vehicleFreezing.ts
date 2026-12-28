export const stillSpeedMs = 0.1;
const blockedAheadM = 15;
const halfLaneM = 1.75;

interface Position {
  x: number;
  y: number;
  yaw?: number | null;
  road_id?: number | null;
  lane_id?: number | null;
}

/** Mirrors OracleEvaluator.StoppedAhead. Preview paths have no CARLA lane IDs,
 * so they use the same lateral check as a connection between two roads. */
export function stoppedAhead(ego: Position, actor: Position, actorSpeedMs: number,
  source: "telemetry" | "preview" = "telemetry"): boolean {
  if (actorSpeedMs >= stillSpeedMs) return false;
  const dx = actor.x - ego.x, dy = actor.y - ego.y;
  if (Math.sqrt(dx * dx + dy * dy) > blockedAheadM) return false;
  const yaw = (ego.yaw ?? 0) * Math.PI / 180;
  const cos = Math.cos(yaw), sin = Math.sin(yaw);
  if (dx * cos + dy * sin <= 0) return false;
  // Oracle compares nullable IDs as equal when both are missing.
  if (source === "telemetry" && (actor.road_id ?? null) === (ego.road_id ?? null)) {
    return (actor.lane_id ?? null) === (ego.lane_id ?? null);
  }
  return Math.abs(dy * cos - dx * sin) <= halfLaneM;
}
