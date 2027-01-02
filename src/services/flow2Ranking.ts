import type { TeamApiClient } from "./teamContracts";
import { operationsApi, type OracleConfig, type RankResult } from "./teamOperations";
import { isOracleCheckEnabled } from "./teamScenarioOracle";

type Vector = (number | null)[];
export interface RankedScenario {
  id: string;
  versionId: string;
  name: string;
  values: Vector;
  pass: number;
  fail: number;
  warnings: string[];
  isDefault: boolean;
}

export interface RankingAnalysis {
  min: Vector;
  max: Vector;
  active: boolean[];
  excludedByOracle?: boolean[];
  normalized: Vector[];
  distances: number[][];
  risks: number[];
  order: { index: number; score: number }[];
  rounds: { index: number; diversity: number | null; score: number | null }[][];
  accepted: number[][];
}

export type CampaignRanking = { scenarios: RankedScenario[]; analysis: RankingAnalysis; oracle?: OracleConfig };

type Flow2Detail = {
  oracle: OracleConfig;
  matrixVersionIds: string[];
  columns: { key: string; min?: number | null; max?: number | null; active: boolean; excludedByOracle: boolean }[];
  rows: (Omit<RankedScenario, "id" | "versionId" | "name"> & {
    scenarioVersionId: string; normalized: Vector; risk: number;
  })[];
  rounds: {
    selectedIds: string[];
    candidates: { scenarioVersionId: string; diversity?: number | null; score?: number | null }[];
    acceptedIds: string[];
  }[];
};

// Match the backend's vector order. Min. TTC predicts collision, independently of the hidden TTC warning.
export const flow2Features = [
  { key: "speedLimitKmh", checks: ["collision", "lane_invasion"] },
  { key: "peakSharedVehicles", checks: ["collision", "lane_invasion"] },
  { key: "minTtcS", checks: ["collision"] },
  { key: "lightOverrideCount", checks: ["red_light"] },
  { key: "frontObjectSeconds", checks: ["collision", "freezing"] },
] as const;

export class Flow2RankingError extends Error {
  constructor() {
    super("The ranking response does not match this campaign. Reload the campaign and calculate again.");
  }
}

function check(valid: unknown): asserts valid {
  if (!valid) throw new Flow2RankingError();
}

function label(index: number) {
  let text = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    text = String.fromCharCode(65 + (n - 1) % 26) + text;
  }
  return text;
}

function isVector(values: Vector) {
  return Array.isArray(values) && values.length === flow2Features.length &&
    values.every(value => value === null || Number.isFinite(value));
}

/** Matrix labels, candidates and final ranks refer to immutable version IDs, never to display names. */
export async function rankFlow2(client: TeamApiClient, scenarioVersionIds: string[], oracleConfigId?: string): Promise<CampaignRanking> {
  const count = scenarioVersionIds.length;
  check(count >= 1 && count <= 100 && new Set(scenarioVersionIds).size === count);
  const result: RankResult & { flow2?: Flow2Detail } = await operationsApi(client)
    .rank({ strategy: "flow2_v1", scenarioVersionIds, oracleConfigId });
  check(result?.strategy === "flow2_v1" && result.flow2);
  const { matrixVersionIds, columns, rows, rounds, oracle } = result.flow2;
  check(oracle?.id && (!oracleConfigId || oracle.id === oracleConfigId) && typeof oracle.name === "string" &&
    Number.isInteger(oracle.version) && (Array.isArray(oracle.disabledChecks) || Array.isArray(oracle.enabledChecks)));
  const distances = result.distanceMatrix;
  check(Array.isArray(matrixVersionIds) && matrixVersionIds.length === count &&
    Array.isArray(rows) && rows.length === count && Array.isArray(result.ordered) && result.ordered.length === count &&
    Array.isArray(rounds) && Array.isArray(distances) && distances.length === count &&
    distances.every(row => Array.isArray(row) && row.length === count && row.every(Number.isFinite)));
  check(Array.isArray(columns) && columns.length === flow2Features.length && columns.every((column, i) =>
    column?.key === flow2Features[i].key && typeof column.active === "boolean" &&
    column.excludedByOracle === flow2Features[i].checks.every(id => !isOracleCheckEnabled(oracle, id)) &&
    (!column.excludedByOracle || (!column.active && column.min == null && column.max == null)) &&
    (column.min == null || Number.isFinite(column.min)) && (column.max == null || Number.isFinite(column.max))));

  const indices = new Map(matrixVersionIds.map((id, i) => [id, i]));
  check(scenarioVersionIds.every(id => id && indices.has(id)));
  const byId = new Map(rows.map(row => [row?.scenarioVersionId, row]));
  const ordered = [...result.ordered].sort((a, b) => a?.rank - b?.rank);
  const names = new Map(ordered.map(item => [item?.scenarioVersionId, item?.scenarioName]));
  const aligned = matrixVersionIds.map(versionId => {
    const row = byId.get(versionId);
    check(typeof names.get(versionId) === "string" && row && isVector(row.values) && isVector(row.normalized) &&
      columns.every((column, c) => !column.excludedByOracle || row.normalized[c] === null) &&
      Number.isInteger(row.pass) && Number.isInteger(row.fail) && Number.isFinite(row.risk) &&
      typeof row.isDefault === "boolean" && Array.isArray(row.warnings) && row.warnings.every(w => typeof w === "string"));
    return row;
  });
  const scenarios = aligned.map(({ scenarioVersionId: versionId, values, pass, fail, warnings, isDefault }, i) =>
    ({ id: label(i), versionId, name: names.get(versionId)!, values, pass, fail, warnings, isDefault }));
  const order = ordered.map((item, i) => {
    check(item.rank === i + 1 && Number.isFinite(item.score));
    return { index: indices.get(item.scenarioVersionId)!, score: item.score };
  });

  // The service lists candidates in input order. Only acceptedIds says who won a round.
  const candidates: RankingAnalysis["rounds"] = [];
  const accepted: number[][] = [];
  let confirmed = 0;
  for (const round of rounds) {
    check(Array.isArray(round?.selectedIds) && round.selectedIds.length === confirmed &&
      round.selectedIds.every((id, i) => id === ordered[i].scenarioVersionId));
    const remaining = new Set(ordered.slice(confirmed).map(item => item.scenarioVersionId));
    check(Array.isArray(round.candidates) && round.candidates.length === remaining.size);
    candidates[confirmed] = round.candidates.map(item => {
      check(remaining.delete(item?.scenarioVersionId) && (confirmed === 0
        ? item.diversity == null && item.score == null
        : Number.isFinite(item.diversity) && Number.isFinite(item.score)));
      return { index: indices.get(item.scenarioVersionId)!, diversity: item.diversity ?? null, score: item.score ?? null };
    });
    const take = confirmed && count - confirmed === 2 ? 2 : 1;
    check(Array.isArray(round.acceptedIds) && round.acceptedIds.length === take &&
      round.acceptedIds.every((id, i) => id === ordered[confirmed + i]?.scenarioVersionId));
    accepted[confirmed] = round.acceptedIds.map(id => indices.get(id)!);
    confirmed += take;
  }
  check(confirmed === count);

  return { scenarios, oracle, analysis: {
    excludedByOracle: columns.map(c => c.excludedByOracle),
    min: columns.map(c => c.min ?? null), max: columns.map(c => c.max ?? null), active: columns.map(c => c.active),
    normalized: aligned.map(row => row.normalized), distances, risks: aligned.map(row => row.risk),
    order, rounds: candidates, accepted,
  } };
}
