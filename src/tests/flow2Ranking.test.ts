import { describe, expect, it, vi } from "vitest";
import { Flow2RankingError, rankFlow2 } from "../services/flow2Ranking";

const ids = ["v1", "v2", "v3"];
function fixture(versions = ids) {
  const winners = [...versions].reverse();
  const rounds = [];
  for (let i = 0; i < winners.length;) {
    const acceptedIds = winners.slice(i, i + (i && winners.length - i === 2 ? 2 : 1));
    rounds.push({
      selectedIds: winners.slice(0, i), acceptedIds,
      candidates: winners.slice(i).reverse().map((scenarioVersionId, j) => ({
        scenarioVersionId, risk: 0.5, ...(i ? { score: j + 0.12345, diversity: j + 0.12 } : {}),
      })),
    });
    i += acceptedIds.length;
  }
  return {
    strategy: "flow2_v1",
    ordered: winners.map((scenarioVersionId, index) => ({
      scenarioVersionId, rank: index + 1, scenarioName: "Sample " + scenarioVersionId, score: index + 0.23456,
    })).reverse(),
    distanceMatrix: versions.map((_, i) => versions.map((_, j) => Math.abs(i - j) / 3)),
    flow2: {
      oracle: { id: "pinned", version: 2, name: "Oracle", disabledChecks: [] as string[] },
      matrixVersionIds: [...versions],
      columns: [
        { key: "speedLimitKmh", min: 40, max: 60, active: true },
        { key: "peakSharedVehicles", min: 0, max: 0, active: false },
        { key: "minTtcS", min: 10, max: 10, active: false },
        { key: "lightOverrideCount", min: 0, max: 0, active: false },
        { key: "frontObjectSeconds", active: false },
      ].map(column => ({ ...column, excludedByOracle: false })),
      rows: versions.map((scenarioVersionId, i) => ({
        scenarioVersionId, values: [40 + i * 10, 0, 10, 0, null], normalized: [i / 2, 0, 0, 0, null],
        warnings: ["frontObjectSeconds: MISSING_DATA"], pass: i, fail: 0, risk: i ? 0 : 0.5, isDefault: !i,
      })).reverse(),
      rounds,
    },
  };
}

const clientFor = (payload: unknown) => ({ request: vi.fn().mockResolvedValue(payload), download: vi.fn() });

describe("flow2_v1 ranking", () => {
  it("sends ordered version IDs and joins rows and ranks by the matrix IDs", async () => {
    const payload = fixture();
    const client = clientFor(payload);
    const { scenarios, analysis } = await rankFlow2(client, ids);
    expect(client.request).toHaveBeenCalledWith("/api/v1/prioritization/rank", {
      method: "POST", body: JSON.stringify({ strategy: "flow2_v1", scenarioVersionIds: ids }),
    });
    expect(scenarios[0]).toEqual({
      id: "A", name: "Sample v1", versionId: "v1", values: [40, 0, 10, 0, null],
      pass: 0, fail: 0, warnings: ["frontObjectSeconds: MISSING_DATA"], isDefault: true,
    });
    expect(analysis.min).toEqual([40, 0, 10, 0, null]);
    expect(analysis.max).toEqual([60, 0, 10, 0, null]);
    expect(analysis.active).toEqual([true, false, false, false, false]);
    expect(analysis.normalized[1]).toEqual([0.5, 0, 0, 0, null]);
    expect(analysis.risks).toEqual([0.5, 0, 0]);
    expect(analysis.distances).toEqual(payload.distanceMatrix);
    expect(analysis.order.map(o => o.index)).toEqual([2, 1, 0]);
    expect(analysis.order[1].score).toBe(1.23456);
    expect(analysis.rounds[0][0]).toEqual({ index: 0, diversity: null, score: null });
    expect(analysis.rounds[1][0]).toEqual({ index: 0, diversity: 0.12, score: 0.12345 });
    expect(analysis.accepted).toEqual([[2], [1, 0]]);
  });

  it("uses only the reviewed Oracle and distinguishes disabled features from constant ones", async () => {
    const payload = fixture();
    const { columns, oracle, rows } = payload.flow2;
    oracle.disabledChecks = ["collision", "ttc"];
    const client = clientFor(payload);
    await expect(rankFlow2(client, ids, "different")).rejects.toThrow(Flow2RankingError);
    await expect(rankFlow2(client, ids, oracle.id)).rejects.toThrow(Flow2RankingError);
    Object.assign(columns[2], { excludedByOracle: true, min: null, max: null });
    await expect(rankFlow2(client, ids, oracle.id)).rejects.toThrow(Flow2RankingError);
    rows.forEach(row => { row.normalized[2] = null; });
    const ranking = await rankFlow2(client, ids, oracle.id);
    expect(JSON.parse(client.request.mock.calls.at(-1)![1].body).oracleConfigId).toBe(oracle.id);
    expect(ranking.oracle).toBe(oracle);
    expect(ranking.analysis.excludedByOracle).toEqual([false, false, true, false, false]);
    expect(ranking.scenarios[0].values[2]).toBe(10);
    expect(ranking.analysis.normalized[0][2]).toBeNull();
  });

  it("preserves a complete matrix and distinct labels for a 100-version campaign", async () => {
    const versions = Array.from({ length: 100 }, (_, i) => "version-" + i);
    const { scenarios, analysis } = await rankFlow2(clientFor(fixture(versions)), versions);
    expect(scenarios.slice(25, 28).map(row => row.id)).toEqual(["Z", "AA", "AB"]);
    expect(scenarios[99].id).toBe("CV");
    expect(analysis.accepted[98]).toEqual([1, 0]);
    expect(analysis.distances[99]).toHaveLength(100);
  });

  it.each([
    (data: ReturnType<typeof fixture>) => { data.strategy = "proposed_failure_history"; },
    (data: ReturnType<typeof fixture>) => { data.flow2.matrixVersionIds[0] = "stale"; },
    (data: ReturnType<typeof fixture>) => { data.flow2.columns[1].key = "weather"; },
    (data: ReturnType<typeof fixture>) => { data.distanceMatrix[0].pop(); },
    (data: ReturnType<typeof fixture>) => { data.flow2.rows[0].scenarioVersionId = "v2"; },
    (data: ReturnType<typeof fixture>) => { data.flow2.rounds[1].acceptedIds.reverse(); },
    (data: ReturnType<typeof fixture>) => { data.flow2.rounds.pop(); },
    (data: ReturnType<typeof fixture>) => { data.ordered[1].rank = 1; },
  ])("rejects inconsistent responses before they can be published (%#)", async mutate => {
    const data = fixture();
    mutate(data);
    await expect(rankFlow2(clientFor(data), ids)).rejects.toThrow(Flow2RankingError);
  });

  it("keeps API errors visible instead of ranking local examples", async () => {
    const client = clientFor(null);
    const error = new Error("Scenario version is not READY.");
    client.request.mockRejectedValueOnce(error);
    await expect(rankFlow2(client, ids)).rejects.toBe(error);
  });
});
