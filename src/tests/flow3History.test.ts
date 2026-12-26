import { describe, expect, it, vi } from "vitest";
import { lastScenarioRuns } from "../services/flow3History";
import type { TeamApiClient } from "../services/teamContracts";

const current = { id: "current", startedAt: "2026-12-24T12:00:00Z", scenarioVersionIds: ["v1", "v2"] };
const prior = { id: "prior", scenarioVersionIds: ["v1", "v2"], createdAt: "2026-12-22", runCount: 2, oracleConfigId: "old" };
const run = { campaignId: prior.id, id: "a", scenarioVersionId: "v1", finishedAt: "2026-12-24T11:00:00Z", status: "Completed", verdict: "PASS" };
const failure = {
  campaignId: prior.id, runId: "b", scenarioVersionId: "v2", evaluations: [
    { oracleConfigId: "new", verdict: "PASS", violations: [] },
    { oracleConfigId: "old", verdict: "FAIL", violations: [{ check: "route_incomplete", t: 48, severity: "FAILING" }] },
  ],
};

function mockClient(routes: Record<string, unknown>) {
  const request = vi.fn(async (path: string) => {
    if (!(path in routes)) throw new Error("Unexpected request " + path);
    return routes[path];
  });
  return { request, download: vi.fn() } as TeamApiClient;
}

describe("Last Run from existing campaigns", () => {
  it("resolves only the most recent scored run per version before start, with its pinned Oracle", async () => {
    const client = mockClient({
      "/api/v1/campaigns": [
        current, prior, { ...prior, id: "older" }, { ...prior, id: "draft", runCount: 0 },
        { ...prior, id: "other", scenarioVersionIds: ["v3"] },
        { ...prior, id: "later", createdAt: "2026-12-25" },
      ],
      "/api/v1/campaigns/older/runs": [{ ...run, campaignId: "older", id: "old", finishedAt: "2026-12-23" }],
      "/api/v1/campaigns/prior/runs": [
        run,
        { ...run, id: "after", finishedAt: current.startedAt },
        { ...run, id: "infra", status: "Error", verdict: "ERROR", finishedAt: "2026-12-24T11:05:00Z" },
        { ...run, id: "other-version", scenarioVersionId: "v3" },
        { ...run, id: "b", scenarioVersionId: "v2", status: "TimedOut", verdict: "FAIL" },
      ],
      "/api/v1/oracle-configs": [{ id: "new" }, { id: "old" }],
      "/api/v1/runs/a/result": { ...run, runId: "a", evaluations: [{ oracleConfigId: "old", verdict: "PASS", violations: [] }] },
      "/api/v1/runs/b/result": failure,
    });
    const rows = await lastScenarioRuns(client, current.id, new AbortController().signal);
    expect(client.request).toHaveBeenCalledTimes(6);
    expect(rows.get("v1")).toMatchObject({ runId: "a", verdict: "PASS", violation: null });
    expect(rows.get("v2")).toMatchObject({ runId: "b", verdict: "FAIL", violation: "route_incomplete" });
  });

  it("uses the pinned evaluation even when the Oracle config list is unavailable", async () => {
    const client = mockClient({
      "/api/v1/campaigns": [current, prior],
      "/api/v1/campaigns/prior/runs": [{ ...run, id: "b", scenarioVersionId: "v2", verdict: "FAIL" }],
      "/api/v1/runs/b/result": failure,
    });
    const rows = await lastScenarioRuns(client, current.id, new AbortController().signal);
    expect(rows.get("v2")?.violation).toBe("route_incomplete");
  });

  it("does not substitute a stale run when the latest evaluation is unavailable", async () => {
    const client = mockClient({
      "/api/v1/campaigns": [{ ...current, startedAt: null }, { ...prior, oracleConfigId: null }],
      "/api/v1/campaigns/prior/runs": [run, { ...run, id: "last", finishedAt: "2026-12-25" }],
    });
    const rows = await lastScenarioRuns(client, current.id, new AbortController().signal);
    expect(client.request).toHaveBeenCalledTimes(3);
    expect(client.request).toHaveBeenCalledWith("/api/v1/runs/last/result");
    expect(rows.size).toBe(0);
  });
});
