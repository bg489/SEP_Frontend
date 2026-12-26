import { flow3Outcome } from "./flow3Outcome";
import type { TeamApiClient } from "./teamContracts";
import { operationsApi, type LastScenarioRun, type TeamRun } from "./teamOperations";

async function forEachLimited<T>(items: T[], signal: AbortSignal, visit: (item: T) => Promise<void>) {
  let next = 0;
  async function consume() {
    while (!signal.aborted && next < items.length) await visit(items[next++]);
  }
  await Promise.all(Array.from({ length: Math.min(items.length, 3) }, consume));
}

// The existing campaign API lists run summaries separately from their evaluations.
// Only read full results after choosing the latest scored run for each exact version.
export async function lastScenarioRuns(client: TeamApiClient, campaignId: string, signal: AbortSignal) {
  const history = new Map<string, LastScenarioRun>();
  const api = operationsApi(client);
  const campaigns = await api.listCampaigns(signal);
  const current = campaigns.find(c => c.id === campaignId);
  if (!current || signal.aborted) return history;

  const versions = new Set(current.scenarioVersionIds);
  const cutoff = current.startedAt ? Date.parse(current.startedAt) : Infinity;
  const candidates = campaigns.filter(c => c.id !== campaignId && c.runCount > 0 &&
    Date.parse(c.createdAt) < cutoff && c.scenarioVersionIds.some(id => versions.has(id)));
  const latest = new Map<string, { run: TeamRun; finished: number; oracleId?: string | null }>();
  const incomplete = new Set<string>();
  await forEachLimited(candidates, signal, async campaign => {
    const runs = await api.listRuns(campaign.id, signal).catch(() => {
      // Don't label an older result as the latest if this version's history has gaps.
      campaign.scenarioVersionIds.forEach(id => incomplete.add(id));
      return [];
    });
    for (const run of runs) {
      const id = run.scenarioVersionId;
      if (!versions.has(id) || !run.finishedAt || !["Completed", "TimedOut"].includes(run.status) ||
          !["PASS", "FAIL"].includes(run.verdict?.toUpperCase() ?? "")) continue;
      const finished = Date.parse(run.finishedAt);
      if (!(finished < cutoff)) continue;
      const previous = latest.get(id);
      if (!previous || finished > previous.finished || (finished === previous.finished && run.id > previous.run.id)) {
        latest.set(id, { run, finished, oracleId: campaign.oracleConfigId });
      }
    }
  });
  const selected = [...latest.values()].filter(({ run }) => !incomplete.has(run.scenarioVersionId));
  if (!selected.length || signal.aborted) return history;
  const configs = selected.some(item => item.oracleId) ? await api.listOracleConfigs(signal).catch(() => []) : [];
  await forEachLimited(selected, signal, async ({ run, oracleId }) => {
    const config = configs.find(c => c.id === oracleId);
    const result = await flow3Outcome(client, run, config, oracleId ?? undefined).catch(() => undefined);
    if (!result || (result.state !== "PASS" && result.state !== "FAIL")) return;
    history.set(run.scenarioVersionId, {
      scenarioVersionId: run.scenarioVersionId, runId: run.id, verdict: result.state,
      violation: result.state === "FAIL" ? result.failure ?? null : null,
    });
  });
  return history;
}
