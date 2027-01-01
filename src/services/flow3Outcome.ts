import type { TeamApiClient } from "./teamContracts";
import { operationsApi, type OracleConfig, type RunResult, type TeamRun } from "./teamOperations";
import { firstFailure, verdict } from "./flow3Campaigns";
import { isOracleCheckEnabled } from "./teamScenarioOracle";
import { loadRecording, observedChecks, thresholdFindings } from "./flow3Telemetry";

export interface Flow3Outcome {
  state: string;
  failure?: string;
  result: RunResult;
}

// A pinned evaluation and its recording are immutable. Share requests between
// the campaign totals, visible rows and history, never between API clients.
const summaries = new WeakMap<TeamApiClient, Map<string, Promise<Flow3Outcome>>>();

async function readOutcome(client: TeamApiClient, run: TeamRun, config?: OracleConfig, oracleId = config?.id) {
  const result = await operationsApi(client).getRunResult(run.id);
  if (result.runId !== run.id || result.campaignId !== run.campaignId ||
      (result.scenarioVersionId && result.scenarioVersionId !== run.scenarioVersionId))
    throw new Error("Run result does not match the selected scenario.");
  const evaluation = oracleId ? result.evaluations.find(e => e.oracleConfigId === oracleId)
    : result.evaluations.length === 1 ? result.evaluations[0] : undefined;
  const state = verdict(run);
  const failure = firstFailure(evaluation, config);
  const saved = { state, result, failure };
  // Recheck legacy early stops and timeouts against their pinned thresholds.
  // A blocked route warning can coexist with a freezing failure.
  if (!config || state !== "PASS" || evaluation?.verdict !== "PASS") return saved;
  const timeout = result.outcome === "TIMED_OUT" || run.status === "TimedOut";
  if (!timeout && result.outcome !== "STOPPED_ON_VIOLATION") return saved;
  if (!isOracleCheckEnabled(config, "freezing") && (!timeout || !isOracleCheckEnabled(config, "route_incomplete")))
    return saved;
  const data = await loadRecording(client, run.id, new AbortController().signal).catch(() => undefined);
  if (!data?.frames.length || data.end?.outcome !== result.outcome) return { ...saved, unavailable: true };
  const thresholds = thresholdFindings(data, config, evaluation);
  const measured = Object.entries(observedChecks(data, config, thresholds)).map(([check, at]) => ({ check, at }));
  const detected = firstFailure(undefined, config, measured);
  return detected ? { state: "FAIL", failure: detected, result } : saved;
}

export async function flow3Outcome(client: TeamApiClient, run: TeamRun, config?: OracleConfig, oracleId = config?.id) {
  let cache = summaries.get(client);
  if (!cache) { cache = new Map(); summaries.set(client, cache); }
  const key = [run.campaignId, run.scenarioVersionId, run.id, run.finishedAt, run.verdict, oracleId, config?.version].join("/");
  const cached = cache.get(key);
  if (cached) return cached;
  const request = readOutcome(client, run, config, oracleId);
  if (cache.size >= 250) cache.delete(cache.keys().next().value!);
  cache.set(key, request);
  try {
    const value = await request;
    if ("unavailable" in value) cache.delete(key);
    return value;
  } catch (error) {
    cache.delete(key);
    throw error;
  }
}
