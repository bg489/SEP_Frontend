/// <reference types="node/crypto" />
import { hash } from "node:crypto";
import { assert, describe, expect, it } from "vitest";
import { loadScenarioRoads } from "../services/loadScenarioRoads";
import type { MapPoint } from "../services/teamMapGeometry";
import references from "./fixtures/carla-routes.json";

// scripts/export-carla-route-fixtures.py packs every native waypoint, including
// repeated junction and lane-change samples, as three little-endian float32s.
function traceDigest(trace: MapPoint[]) {
  const bytes = new Uint8Array(trace.length * 12);
  const view = new DataView(bytes.buffer);
  trace.forEach(({ x, y, z }, i) => {
    assert(z !== undefined);
    view.setFloat32(i * 12, x, true);
    view.setFloat32(i * 12 + 4, y, true);
    view.setFloat32(i * 12 + 8, z, true);
  });
  return hash("sha256", bytes);
}

describe("CARLA 0.9.16 GlobalRoutePlanner raw traces at 2 m", () => {
  for (const { town, start, goal, samples, sha256 } of references) {
    it(`matches every XYZ sample on ${town} from spawn ${start.index} to ${goal.index}`, async () => {
      const planner = await loadScenarioRoads(town);
      // The preview may add intermediate stops to repair a native gap or short trace.
      const trace = planner.traceRoute(start, goal);
      assert(trace);
      expect(trace).toHaveLength(samples);
      expect(traceDigest(trace)).toBe(sha256);
    });
  }
});
