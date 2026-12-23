import { describe, expect, it } from "vitest";
import { analyzeCampaign, demoScenarios, initialCampaigns } from "../services/campaignDemo";

const [urbanTraffic, junctions] = initialCampaigns.map(campaign =>
  campaign.scenarioIds.map(id => demoScenarios.find(scenario => scenario.id === id)!),
);

describe("campaign demo", () => {
  it("uses the five scenario features and the history of each sample", () => {
    expect(demoScenarios.map(({ id, town, values, pass, fail }) => [id, town, values, pass, fail])).toEqual([
      ["A", 3, [50, 3, 1.2, 0, 8], 2, 8],
      ["B", 4, [40, 2, 2.2, 0, 5], 10, 0],
      ["C", 5, [30, 0, 3.5, 2, 0], 0, 0],
      ["D", 3, [70, 1, 1.6, 0, 4], 3, 7],
      ["E", 10, [40, 2, 1.8, 1, 6], 4, 2],
      ["F", 4, [40, 3, 2.1, 0, 9], 0, 0],
    ]);
    expect(initialCampaigns.map(({ name, scenarioIds }) => [name, scenarioIds])).toEqual([
      ["Urban traffic", ["A", "B", "C", "D"]],
      ["Junctions", ["C", "E", "F"]],
    ]);
  });

  it("normalizes within Urban traffic and measures Euclidean distance without rounding", () => {
    const { min, max, normalized, distances } = analyzeCampaign(urbanTraffic);
    expect(min).toEqual([30, 0, 1.2, 0, 0]);
    expect(max).toEqual([70, 3, 3.5, 2, 8]);
    expect(normalized[0]).toEqual([0.5, 1, 0, 0, 1]);
    expect(normalized[1]).toEqual([0.25, 2 / 3, expect.closeTo(1 / 2.3, 12), 0, 0.625]);
    expect(normalized[2]).toEqual([0, 0, 1, 1, 0]);
    expect(distances[0]).toEqual([
      0, expect.closeTo(0.709416681461, 10), expect.closeTo(Math.sqrt(4.25), 10), expect.closeTo(0.987263992626, 10),
    ]);
    expect(distances[2][0]).toBe(distances[0][2]);
  });

  it("prioritizes risk first, then uses 55% risk and 45% mean distance with no score cap", () => {
    const { risks, order, rounds } = analyzeCampaign(urbanTraffic);
    expect(risks).toEqual([0.8, 0, 0.5, 0.7]);
    expect(rounds.map(round => round.map(candidate => candidate.index))).toEqual([
      [0, 3, 2, 1], [2, 3, 1], [3, 1],
    ]);
    expect(order).toEqual([rounds[0][0], rounds[1][0], ...rounds[2]]);
    expect(order[0]).toEqual({ index: 0, diversity: 0, score: 0.8 });
    expect(order[1].score).toBeCloseTo(1.202698765764, 10);
    expect(order[2].diversity).toBeCloseTo(1.3659178971, 10);
    expect(order[2].score).toBeCloseTo(0.999663053695, 10);
    expect(order[3].score).toBeCloseTo(0.494637644264, 10);
  });

  it("defaults missing history to 0.5 and breaks ties in campaign order", () => {
    const { risks, order, max } = analyzeCampaign(junctions);
    expect(max).toEqual([40, 3, 3.5, 2, 9]);
    expect(risks).toEqual([0.5, 1 / 3, 0.5]);
    expect(order.map(({ index }) => junctions[index].id)).toEqual(["C", "F", "E"]);
    expect(order[1].score).toBeCloseTo(1.248311687045, 10);
    expect(order[2].score).toBeCloseTo(0.980594269288, 10);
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
