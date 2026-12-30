import { describe, expect, it } from "vitest";
import { analyzeCampaign, demoScenarios, initialCampaigns, type DemoScenario } from "../services/campaignDemo";
import { createDemoScene } from "../services/campaignScene";

const [urbanTraffic, junctions] = initialCampaigns.map(campaign =>
  campaign.scenarioIds.map(id => demoScenarios.find(scenario => scenario.id === id)!),
);

describe("campaign demo", () => {
  it("uses the five scenario features and the history of each sample", () => {
    expect(demoScenarios.map(({ id, town, values, pass, fail }) => [id, town, values, pass, fail])).toEqual([
      ["A", 3, [50, 1, 10, 0, 0], 2, 8],
      ["B", 4, [40, 1, 10, 0, 0], 10, 0],
      ["C", 5, [30, 0, 10, 2, 0], 0, 0],
      ["D", 3, [70, 1, 10, 0, 0], 3, 7],
      ["E", 10, [40, 0, 10, 1, 0], 4, 2],
      ["F", 4, [40, 3, expect.closeTo(3.011632947, 8), 0, 6.4], 0, 0],
      ["G", 5, [60, 0, 10, 2, 0], 0, 0],
      ["H", 5, [30, 0, 10, 1, 0], 0, 0],
    ]);
    expect(initialCampaigns.map(({ name, scenarioIds }) => [name, scenarioIds])).toEqual([
      ["Urban traffic", ["A", "B", "C", "D"]],
      ["Junctions", ["C", "E", "F"]],
    ]);
  });

  it.each([
    { ttc: [10, 10, 10], expected: [0, 0, 0] },
    { ttc: [6, 6, 6], expected: [0, 0, 0] },
    { ttc: [10, 10 - 1e-10, 10], expected: [0, 0, 0] },
    { ttc: [2, 6, 10, 10], expected: [0, 0.5, 1, 1] },
  ])("normalizes TTC $ttc per campaign without a special case for capped values", ({ ttc, expected }) => {
    const scenarios = ttc.map((seconds, i): DemoScenario => ({
      ...demoScenarios[i], values: [40, 1, seconds, 0, 0],
    }));
    const { normalized, distances } = analyzeCampaign(scenarios);
    expect(normalized.map(row => row[2])).toEqual(expected);
    expect(distances[0]).toEqual(expected);
  });

  it("distinguishes peak NPC count from total traffic and keeps the light commands in sync", () => {
    for (const scenario of demoScenarios) {
      const { actors, content } = createDemoScene(scenario);
      expect(content.extensions).toBeUndefined();
      const [, peak, ttc, lights] = scenario.values;
      expect(peak).toBeLessThanOrEqual(actors.length);
      if (!actors.length) expect(ttc).toBe(10);
      const events = content.events as { type: string }[];
      if (scenario.id === "A") expect(events).toContainEqual(expect.objectContaining({
        type: "lead_vehicle_brake", actor_ref: "npc_1", trigger: { type: "simulation_time", time_s: 3 },
        params: { deceleration_ms2: 6, target_speed_kmh: 5 },
      }));
      expect(events.filter(e => e.type === "traffic_light_override")).toHaveLength(lights);
    }
    const crossing = demoScenarios.find(s => s.id === "E")!;
    expect(createDemoScene(crossing).actors).toHaveLength(2);
    expect(crossing.values[1]).toBe(0);
  });

  it("normalizes within Urban traffic and measures Euclidean distance without rounding", () => {
    const { min, max, normalized, distances } = analyzeCampaign(urbanTraffic);
    expect(min).toEqual([30, 0, 10, 0, 0]);
    expect(max).toEqual([70, 1, 10, 2, 0]);
    expect(normalized[0]).toEqual([0.5, 1, 0, 0, 0]);
    expect(normalized[1]).toEqual([0.25, 1, 0, 0, 0]);
    expect(normalized[2]).toEqual([0, 0, 0, 1, 0]);
    expect(distances[0]).toEqual([0, 0.25, 1.5, 0.5]);
    expect(distances[2][3]).toBeCloseTo(Math.sqrt(3), 12);
    expect(distances[2][0]).toBe(distances[0][2]);
  });

  it("prioritizes risk first, then uses 55% risk and 45% mean distance", () => {
    const { risks, order, rounds } = analyzeCampaign(urbanTraffic);
    expect(risks).toEqual([0.8, 0, 0.5, 0.7]);
    expect(rounds.map(round => round.map(candidate => candidate.index))).toEqual([
      [0, 3, 2, 1], [2, 3, 1], [3, 1],
    ]);
    expect(order).toEqual([rounds[0][0], rounds[1][0], ...rounds[2]]);
    expect(order[0]).toEqual({ index: 0, diversity: 0, score: 0.8 });
    expect(order[1].score).toBeCloseTo(0.95, 10);
    expect(order[2].diversity).toBeCloseTo((0.5 + Math.sqrt(3)) / 2, 10);
    expect(order[2].score).toBeCloseTo(0.887211431703, 10);
    expect(order[3].score).toBeCloseTo(0.379381648868, 10);
  });

  it("defaults missing history to 0.5 and breaks ties in campaign order", () => {
    const { risks, order, max } = analyzeCampaign(junctions);
    expect(max).toEqual([40, 3, 10, 2, 6.4]);
    expect(risks).toEqual([0.5, 1 / 3, 0.5]);
    expect(order.map(({ index }) => junctions[index].id)).toEqual(["C", "F", "E"]);
    expect(order[1].score).toBeCloseTo(0.55 * 0.5 + 0.45 * Math.sqrt(5), 10);
    expect(order[2].score).toBeCloseTo(0.686448628271, 10);
    expect(analyzeCampaign([...junctions].reverse()).order[0].index).toBe(0);
  });

  it("scores a two-scenario campaign in two rounds and gives constant features zero weight", () => {
    const { normalized, distances, rounds } = analyzeCampaign([demoScenarios[1], demoScenarios[5]]);
    expect(normalized).toEqual([[0, 0, 1, 0, 0], [0, 1, 0, 0, 1]]);
    expect(distances[0][1]).toBeCloseTo(Math.sqrt(3), 12);
    expect(rounds.map(round => round.length)).toEqual([2, 1]);
    expect(rounds[1][0].score).toBeCloseTo(0.45 * Math.sqrt(3), 12);
  });

  it("handles a single scenario and an empty selection", () => {
    const single = analyzeCampaign([demoScenarios[2]]);
    expect(single.normalized).toEqual([[0, 0, 0, 0, 0]]);
    expect(single.distances).toEqual([[0]]);
    expect(single.order).toEqual([{ index: 0, diversity: 0, score: 0.5 }]);
    expect(analyzeCampaign([])).toEqual({
      min: [], max: [], normalized: [], distances: [], risks: [], order: [], rounds: [],
    });
  });
});
