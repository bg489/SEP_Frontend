import { assert, describe, expect, it } from "vitest";
import { loadScenarioRoads } from "../services/loadScenarioRoads";
import { ScenarioRoadPlanner } from "../services/scenarioRoadPlanner";
import { defaultRoute } from "../services/scenarioComposer";
import type { MapPoint } from "../services/teamMapGeometry";

type XYZ = [number, number, number];
type Pair = [number, number];
type Reference = [town: string, ids: Pair, start: XYZ, goal: XYZ, length: number, via: XYZ, optIds?: Pair];

// Independently traced with CARLA 0.9.16 GlobalRoutePlanner(map, 2.0) on the
// installed OpenDRIVE maps. "via" is the trace sample furthest from the chord
// (or the midpoint on defaults). The planner only receives start and goal.
const routes: Reference[] = [
  ["Town01", [50, 243], [228.994, 129.75, 0.3], [128.95, 129.75, 0.3], 98, [179.641, 129.45, 0], [49, 242]],
  ["Town01", [160, 100], [245.851, 198.759, 0.3], [339.019, 116.546, 0.3], 169.18, [334.505, 196.912, 0]],
  ["Town01", [55, 45], [92.11, 299.781, 0.3], [194.462, 198.76, 0.3], 196.37, [94.663, 200.696, 0]],
  ["Town02", [93, 43], [111.08, 302.57, 0.5], [9.53, 302.57, 0.5], 98.16, [58.821, 302.533, 0], [93, 43]],
  ["Town02", [60, 35], [92.34, 187.92, 0.5], [-7.53, 288.22, 0.5], 194.25, [-5.325, 191.02, 0]],
  ["Town02", [18, 60], [189.93, 121.21, 0.5], [92.34, 187.92, 0.5], 158.59, [188.49, 186.808, 0]],
  ["Town02", [76, 50], [41.39, 203.9, 0.5], [88.71, 241.28, 0.5], 76.96, [46.53, 237.95, 0]],
  ["Town03", [125, 104], [227.257, -1.586, 0.275], [127.078, -3.082, 0.275], 104.11, [174.325, -5.877, 0], [0, 181]],
  ["Town03", [29, 196], [-84.655, 114.395, 0.52], [-49.192, 203.187, 0.275], 102.69, [-81.775, 175.116, 0]],
  ["Town03", [162, 2], [1.931, 109.098, 0.275], [76.469, 4.309, 0.275], 160.88, [6.635, 21.448, 0]],
  ["Town03", [185, 225], [166.377, 5.371, 0.275], [229.374, 93.399, 0.65], 146.92, [230.606, 11.652, 0]],
  ["Town04", [78, 89], [-16.79, -185.547, 0.282], [-16.396, -85.119, 0.282], 97.77, [-16.6, -137.104, 0], [266, 277]],
  ["Town04", [255, 364], [311.459, -221.947, 0.282], [249.524, -122.463, 0.482], 154.67, [309.598, -123.992, 0.014]],
  ["Town04", [86, 161], [11.508, -109.588, 0.282], [105.291, -170.061, 0.6], 147.49, [16.057, -169.21, 0.071]],
  ["Town05", [76, 239], [30.915, -130.183, 0.3], [28.241, -30.187, 0.3], 96.83, [29.634, -82.263, 0], [192, 152]],
  ["Town05", [131, 68], [-191.567, 14.351, 0.6], [-88.963, 91.465, 0.3], 170.65, [-185.321, 88.874, 0.005]],
  ["Town05", [153, 137], [-54.91, -77.224, 0.45], [-141.882, -4.105, 0.3], 154.27, [-56.95, -5.9, 0.013]],
  ["Town05", [94, 243], [-0.348, -94.894, 0.3], [-50.549, 33.318, 0.6], 166.8, [-50.257, -83.214, 0.056]],
  ["Town10HD", [121, 48], [83.075, 13.415, 0.6], [-17.105, 13.257, 0.6], 96.63, [33.445, 13.277, 0], [105, 52]],
  ["Town10HD", [39, 45], [106.003, 92.813, 0.6], [15.143, 16.681, 0.7], 156.28, [99.653, 20.488, 0]],
  ["Town10HD", [131, 59], [-41.834, -16.555, 0.6], [26.383, -57.401, 0.6], 99.77, [-35.452, -55.666, 0]],
  ["Town10HD", [90, 124], [14.275, -67.9, 0.6], [-52.187, 42.565, 0.6], 161.92, [-45.287, -58.489, 0]],
];

const xyz = ([x, y, z]: XYZ): MapPoint => ({ x, y, z });
const distance = (a: MapPoint, b: MapPoint) => Math.hypot(a.x - b.x, a.y - b.y, (a.z ?? 0) - (b.z ?? 0));
const metres = (path: MapPoint[]) => path.slice(1).reduce((sum, p, i) => sum + distance(path[i], p), 0);

describe("CARLA road preview", () => {
  for (const [town, ids, start, goal, length, via, optIds] of routes) {
    const variants: [string, Pair][] = [[town, ids]];
    if (optIds) variants.push([town + "_Opt", optIds]);
    for (const [name, [a, b]] of variants) {
      it(`follows the reference trace on ${name} from spawn ${a} to ${b}`, async () => {
        if (optIds) expect(defaultRoute(name)).toMatchObject({
          start: { spawn_point_index: a }, goal: { spawn_point_index: b },
        });
        const planner = await loadScenarioRoads(name);
        const stops = [{ ...xyz(start), index: a }, { ...xyz(goal), index: b }];
        const plan = planner.plan(stops);
        assert(plan && plan.path.length > 2);
        expect(plan.stops).toEqual(stops);
        const { path } = plan;
        expect(distance(path[0], xyz(start))).toBeLessThan(1.1);
        // GRP starts on a lane sample and finishes inside its 4 m arrival window.
        expect(distance(path.at(-1)!, xyz(goal))).toBeLessThan(4);
        expect(Math.min(...path.map(p => distance(p, xyz(via))))).toBeLessThan(0.1);
        const steps = path.slice(1).map((p, i) => distance(path[i], p));
        expect(Math.max(...steps)).toBeLessThan(5);
        expect(metres(path)).toBeCloseTo(length, 2);
      });
    }
  }

  it.each<[number, number, XYZ, XYZ, number, number]>([
    [175, 78, [97.279, 63.117, 0.275], [153.46, -102.397, 8.306], 611, 1168.11953],
    [247, 227, [35.548, -7.844, 0.275], [244.317, 64.274, 0.3], 374, 768.39289],
  ])("keeps CARLA's short lane changes on Town03 from %i to %i without an extra detour",
    async (a, b, start, goal, samples, length) => {
      const planner = await loadScenarioRoads("Town03");
      const stops = [{ ...xyz(start), index: a }, { ...xyz(goal), index: b }];
      const plan = planner.plan(stops);
      assert(plan);
      expect(planner.traceRoute(stops[0], stops[1])).toHaveLength(samples);
      expect(plan.stops).toEqual(stops);
      expect(metres(plan.path)).toBeCloseTo(length, 4);
      expect(plan.path.every((p, i) => !i || distance(plan.path[i - 1], p) <= 5)).toBe(true);
    });

  it("goes around the Town05 gap instead of bridging it with a straight segment", async () => {
    const planner = await loadScenarioRoads("Town05");
    const start = xyz([-141.632, 87.905, 0.3]);
    // CARLA's first sample for 232 → 298 is 17.7 m from the selected spawn.
    const plan = planner.plan([start, xyz([155.015, -5.702, 0.6])]);
    assert(plan);
    expect(plan.stops.length).toBeGreaterThan(2);
    expect(plan.path[1].x).toBeLessThan(start.x);
    expect(metres(plan.path)).toBeCloseTo(1379.18754, 3);
    expect(planner.plan(plan.stops)).toEqual(plan);
    expect(plan.path.every((p, i) => !i || distance(plan.path[i - 1], p) <= 5)).toBe(true);
    expect(planner.trace([start, xyz([999, 999, 0])])).toBeNull();
  });

  it("leaves and re-enters the same directed lane via the Town03 return loop", async () => {
    const planner = await loadScenarioRoads("Town03");
    const start = xyz([-2.648, -50.371, 0.275]), goal = xyz([-1.848, -87.233, 0.275]);
    const plan = planner.plan([start, goal]);
    assert(plan);
    expect(plan.path[1].y).toBeGreaterThan(start.y);
    expect(plan.path.at(-2)!.y).toBeLessThan(goal.y);
    // Native GRP with the selected via point at (-6.05132, -132.24515, 0).
    expect(metres(plan.path)).toBeCloseTo(341.48519, 3);
    expect(plan.stops).toHaveLength(3);
    expect(planner.plan(plan.stops)).toEqual(plan);
    expect(planner.plan([goal, start])?.stops).toEqual([goal, start]);
  });

  it.each<[string, XYZ, XYZ]>([
    ["Town01", [128.95, 129.75, 0.3], [228.994, 129.75, 0.3]],
    ["Town02", [-7.53, 142.19, 0.5], [-7.53, 121.21, 0.5]],
    ["Town03", [2.185, 159.541, 0.275], [2.295, 176.878, 0.275]],
    ["Town04", [220.504, -395.662, 0.282], [245.929, -395.749, 0.282]],
    ["Town05", [-164.732, -95.142, 0.3], [-141.602, -95.107, 0.3]],
    ["Town10HD", [32.993, -67.9, 0.6], [109.957, -27.334, 0.6]],
  ])("preserves the forward direction and saved stops on %s", async (town, start, goal) => {
    const planner = await loadScenarioRoads(town);
    const a = xyz(start), b = xyz(goal);
    const plan = planner.plan([a, b]);
    assert(plan);
    const { path, stops } = plan;
    expect(stops[0]).toEqual(a);
    expect(stops.at(-1)).toEqual(b);
    expect(stops.length).toBeGreaterThan(2);
    expect(stops.length).toBeLessThanOrEqual(4);
    expect(distance(path[0], a)).toBeLessThan(1);
    expect(distance(path.at(-1)!, b)).toBeLessThan(4);
    expect(path.every((p, i) => !i || distance(path[i - 1], p) <= 5)).toBe(true);
    expect(planner.plan(JSON.parse(JSON.stringify(stops)))).toEqual(plan);
  });

  it("starts playback at the lane projection even when the first GRP sample is ahead or behind", () => {
    const planner = new ScenarioRoadPlanner({
      town: "straight", vertices: [[0, 0, 0], [10, 0, 0]],
      edges: [[0, 1, 6, -1, [[0, 0, 0], [2, 0, 0], [4, 0, 0], [6, 0, 0], [8, 0, 0], [10, 0, 0]]]],
      spawns: [[1.8, 0, 0.3, 0, 1.8, 0, 0], [2.2, 0, 0.3, 0, 2.2, 0, 0]],
    });
    for (const x of [1.8, 2.2]) {
      const spawn = { x, y: 0, z: 0.3 };
      const route = planner.trace([spawn, xyz([10, 0, 0])])!;
      const motion = planner.playbackPath(spawn, route);
      expect(motion[0]).toEqual({ x: Math.fround(x), y: 0, z: 0 });
      expect(motion.every((p, i) => !i || p.x > motion[i - 1].x)).toBe(true);
      expect(route.map(p => p.x)).toEqual([2, 4, 6, 8]);
    }
  });

  it("skips short retraced samples in playback without changing the GRP route or cutting a bend", () => {
    const planner = new ScenarioRoadPlanner({ town: "join", vertices: [], edges: [], spawns: [] });
    const route = [0, 2, 1.72, 3.55, 1.92, 3.75].map(x => xyz([x, 0, 0]));
    const bend = [xyz([3.25, 1, 0]), xyz([2.75, 2, 0])];
    const motion = planner.playbackPath(route[0], [...route, ...bend]);
    expect(motion).toEqual([route[0], route[1], route[3], route[5], ...bend]);
    expect(route.map(p => p.x)).toEqual([0, 2, 1.72, 3.55, 1.92, 3.75]);
  });

  it("never reverses on a dead end, even when two stops share the nearest sample", () => {
    const planner = new ScenarioRoadPlanner({
      town: "one-way", vertices: [[0, 0, 0], [4, 0, 0]],
      edges: [[0, 1, 2, -1, [[0, 0, 0], [2, 0, 0], [4, 0, 0]]]],
      spawns: [[1.5, 0, 0, 0, 1.5, 0, 0], [2.5, 0, 0, 0, 2.5, 0, 0]],
    });
    const a = xyz([1.5, 0, 0]), b = xyz([2.5, 0, 0]);
    expect(planner.trace([a, b])).toEqual([a, b]);
    expect(planner.trace([b, a])).toBeNull();
    expect(planner.trace([xyz([4, 0, 0]), xyz([0, 0, 0])])).toBeNull();
    expect(planner.trace([b, b])).toBeNull();
  });

  it("concatenates complete GRP legs like the worker and rejects an invalid stop", async () => {
    const planner = await loadScenarioRoads("Town02");
    const a = xyz([189.93, 121.21, 0.5]), b = xyz([92.34, 187.92, 0.5]), c = xyz([-7.53, 288.22, 0.5]);
    const first = planner.trace([a, b])!, second = planner.trace([b, c])!;
    expect(planner.trace([a, b, c])).toEqual([...first, ...second]);
    expect(planner.trace([a, b, { ...c, z: 100 }])).toBeNull();
  });
});
