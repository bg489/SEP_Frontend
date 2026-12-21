import { describe, expect, it } from "vitest";
import { loadScenarioRoads } from "../services/loadScenarioRoads";
import { ScenarioRoadPlanner } from "../services/scenarioRoadPlanner";
import { scenarioSignals, signalStops } from "../services/scenarioSignals";
import { mapDistance } from "../services/teamMapGeometry";

describe("destination-free CARLA lane following", () => {
  it("continues straight through a signalled T junction when a turn is also possible", async () => {
    const roads = await loadScenarioRoads("Town01");
    const path = roads.followLane({ x: 92.11, y: 299.781, z: 0.3 }, 125);
    expect(signalStops(path, scenarioSignals("Town01")).map(stop => stop.signal.id)).toEqual(["384"]);
    expect(path.every(p => Math.abs(p.x - 92.4) < 0.1)).toBe(true);
    expect(path.at(-1)!.y).toBeCloseTo(path[0].y - 125, 2);
  });

  it("follows a real turning connection where the road ends", async () => {
    const roads = await loadScenarioRoads("Town01_Opt");
    const path = roads.followLane({ x: 299.4, y: 133.24, z: 0.3 }, 75);
    expect(signalStops(path, scenarioSignals("Town01")).map(stop => stop.signal.id)).toEqual(["387"]);
    expect(path.at(-1)!.x).toBeGreaterThan(334);
    expect(path.at(-1)!.x).toBeLessThan(340);
    expect(Math.abs(path.at(-1)!.y - path[0].y)).toBeGreaterThan(30);
    expect(path.every((p, i) => !i || mapDistance(p, path[i - 1]) <= 5)).toBe(true);
  });

  it("stays on the right deck, skips overshooting samples, lane changes and disconnected edges", () => {
    const roads = new ScenarioRoadPlanner({
      town: "fixture", spawns: [],
      vertices: [[0, 0, 0], [0, 0, 6], [1, 0, 6], [10, 0, 6], [0, 4, 6]],
      edges: [
        [0, 2, 2, -1, [[0, 0, 0], [2, 0, 0]]],
        [1, 2, 2, -1, [[0, 0, 6], [2, 0, 6], [1, 0, 6]]],
        [2, 3, 2, -1, [[8, 0, 6], [10, 0, 6]]],
        [2, 4, 0, 0, []],
      ],
    });
    const start = { x: 0, y: 0, z: 6 };
    expect(roads.followLane(start, 30)).toEqual([start, { x: 1, y: 0, z: 6 }]);
    expect(roads.followLane(start, 1)).toEqual([start, { x: 1, y: 0, z: 6 }]);
    expect(roads.followLane(start, 0)).toEqual([start]);
    expect(roads.followLane({ x: 999, y: 999 }, 10)).toEqual([]);
  });

  it("limits long previews on a continuous road", async () => {
    const roads = await loadScenarioRoads("Town02");
    const path = roads.followLane({ x: 111.08, y: 302.57, z: 0.5 }, 1e6);
    const length = path.slice(1).reduce((sum, p, i) => sum + mapDistance(path[i], p), 0);
    expect(length).toBeCloseTo(2000, 1);
  });
});
