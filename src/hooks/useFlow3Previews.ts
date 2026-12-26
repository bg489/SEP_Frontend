import { useEffect, useState } from "react";
import { previewSummary, type PreviewSummary } from "../services/flow3Preview";
import type { TeamApiClient } from "../services/teamContracts";
import { lastScenarioRuns } from "../services/flow3History";
import type { LastScenarioRun, OracleConfig } from "../services/teamOperations";

type Rows = Record<string, PreviewSummary>;

// Polling, filtering and paging reuse the same history snapshot.
export function useLastScenarioRuns(client: TeamApiClient, campaignId?: string) {
  const [history, setHistory] = useState<{
    client: TeamApiClient; campaignId: string; byVersion: Map<string, LastScenarioRun>;
  }>();
  useEffect(() => {
    if (!campaignId) return;
    const controller = new AbortController();
    void lastScenarioRuns(client, campaignId, controller.signal).then(byVersion => {
      if (controller.signal.aborted) return;
      setHistory({ client, campaignId, byVersion });
    }).catch(() => {
      // Unavailable history must not block the independent local prediction.
    });
    return () => controller.abort();
  }, [client, campaignId]);
  return history?.client === client && history.campaignId === campaignId ? history.byVersion : undefined;
}

export function useFlow3Previews(client: TeamApiClient, versionIds: string[], oracle?: OracleConfig, metrics = true): Rows {
  // Keep the work stable when a parent polls for progress or reorders its rows.
  const ids = JSON.stringify([...new Set(versionIds.filter(Boolean))].sort());
  const rules = JSON.stringify(metrics ? oracle ?? null : null);
  const [result, setResult] = useState<{ client: TeamApiClient; key: string; rows: Rows }>();
  const key = JSON.stringify([ids, rules, metrics]);
  useEffect(() => {
    const queue: string[] = JSON.parse(ids);
    const config: OracleConfig | undefined = JSON.parse(rules) ?? undefined;
    let active = true;
    let index = 0;
    async function consume() {
      while (active && index < queue.length) {
        const id = queue[index++];
        const row = await previewSummary(client, id, config, metrics);
        if (!active) return;
        setResult(previous => ({
          client, key, rows: { ...(previous?.client === client && previous.key === key ? previous.rows : {}), [id]: row },
        }));
        // Let the browser paint between CPU-heavy lane checks on large campaigns.
        if (metrics && index < queue.length) await new Promise(resolve => setTimeout(resolve, 0));
      }
    }
    for (let i = 0; i < Math.min(queue.length, 3); i++) void Promise.resolve().then(consume);
    return () => { active = false; };
  }, [client, key, ids, rules, metrics]);
  return result?.client === client && result.key === key ? result.rows : {};
}
