import { assert, describe, expect, it } from "vitest";
import { loadScenarioRoads } from "../services/loadScenarioRoads";
import { scenarioSignals, signalStops } from "../services/scenarioSignals";
import { mapDistance } from "../services/teamMapGeometry";

describe("CARLA traffic light geography", () => {
  it.each([
    ["Town01", 36, 12, 36],
    ["Town02", 24, 8, 24],
    ["Town03", 38, 11, 55],
    ["Town04", 43, 12, 50],
    ["Town05", 54, 15, 111],
    ["Town10HD", 15, 5, 30],
  ])("preserves poles, junction groups and controlled lanes on %s", (town, poles, groups, lanes) => {
    const signals = scenarioSignals(town);
    expect(scenarioSignals(town + "_Opt")).toBe(signals);
    expect(signals).toHaveLength(poles);
    expect(new Set(signals.map(s => s.id)).size).toBe(poles);
    expect(new Set(signals.map(s => s.groupId)).size).toBe(groups);
    expect(signals.flatMap(s => s.lanes)).toHaveLength(lanes);
    for (const signal of signals) {
      const group = signals.filter(s => s.groupId === signal.groupId);
      expect(group).toHaveLength(signal.phaseCount);
      expect(group[signal.phase]).toBe(signal);
      expect(signal.lanes.length).toBeGreaterThan(0);
    }
  });

  it("does not infer signals for a town with no exported data", () => {
    expect(scenarioSignals("Unknown")).toEqual([]);
  });

  it("distinguishes the physical pole from stop lines on the other side of the junction", () => {
    const light = scenarioSignals("Town05").find(s => s.id === "2376")!;
    expect(light).toMatchObject({ groupId: "53", x: -113.221, y: -78.951 });
    expect(light.lanes).toHaveLength(2);
    for (const lane of light.lanes) {
      expect(mapDistance(lane, light)).toBeGreaterThan(25);
      expect(lane.width).toBe(3.5);
    }
  });
});

describe("controlled lane crossings", () => {
  // From CARLA 0.9.16 GlobalRoutePlanner at 2 m, matched by the OpenDRIVE
  // connecting road and lane IDs. The frontend receives geometry only.
  it.each([
    ["Town01", [299.4, 133.24, 0.3], [335.49, 273.743, 0.3], ["387", "379"]],
    ["Town02", [111.08, 302.57, 0.5], [9.53, 302.57, 0.5], ["476"]],
    ["Town03", [-77.887, 23.344, 0.35], [-78.045, -157.629, 0.275], ["2015"]],
    ["Town04", [311.459, -221.947, 0.282], [249.524, -122.463, 0.482], ["1621", "1625", "1634"]],
    ["Town05", [30.915, -130.183, 0.3], [28.241, -30.187, 0.3], ["2400"]],
    ["Town10HD", [-41.834, -16.555, 0.6], [26.383, -57.401, 0.6], ["944"]],
  ])("matches the CARLA route through %s in travel order", async (town, start, end, ids) => {
    const roads = await loadScenarioRoads(town);
    const path = roads.trace([start, end].map(([x, y, z]) => ({ x, y, z })));
    assert(path);
    const stops = signalStops(path, scenarioSignals(town));
    expect(stops.map(s => s.signal.id)).toEqual(ids);
    expect(stops[0].distance).toBeCloseTo(mapDistance(path[0], stops[0].lane), 0);
  });

  const signal = scenarioSignals("Town01").find(s => s.id === "387")!;
  const lane = signal.lanes[0];
  const before = { ...lane, x: lane.x - 5 }, after = { ...lane, x: lane.x + 5 };

  it("counts a shared sample once and preserves later visits to the same line", () => {
    const stops = signalStops([before, lane, lane, after, before, after], [signal]);
    expect(stops.map(s => s.distance)).toEqual([5, 25]);
    expect(stops[0].lane).toBe(lane);
  });

  it("ignores the wrong way, cross traffic, neighbouring lanes, different levels and short routes", () => {
    expect(signalStops([after, before], [signal])).toEqual([]);
    expect(signalStops([{ ...lane, y: lane.y - 6 }, { ...lane, y: lane.y + 6 }], [signal])).toEqual([]);
    expect(signalStops([before, after].map(p => ({ ...p, y: p.y + 4 })), [signal])).toEqual([]);
    expect(signalStops([before, after].map(p => ({ ...p, z: 6 })), [signal])).toEqual([]);
    expect(signalStops([before, { ...lane, x: lane.x - 1 }], [signal])).toEqual([]);
  });
});
