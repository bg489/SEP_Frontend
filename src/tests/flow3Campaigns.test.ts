import { describe, expect, it } from "vitest";
import { campaignEvaluation, canStart, currentRuns, filteredCampaigns, firstFailure, outcomeCounts, timeLimitLabel } from "../services/flow3Campaigns";
import type { OracleConfig, RunResult, TeamCampaign, TeamRun } from "../services/teamOperations";

const campaign = { id: "one", name: "Run 2", code: "CMP-02", status: "Queued", createdAt: "2026-11-01", oracleConfigId: "original" } as TeamCampaign;

describe("Flow 3 campaign state", () => {
  it.each([
    [undefined, "—"], [0, "—"], [25, "00 m 25 s"], [59.8, "01 m 00 s"], [65, "01 m 05 s"], [3600, "60 m 00 s"],
  ] as const)("formats the configured limit of %s seconds as %s", (seconds, label) => {
    expect(timeLimitLabel(seconds)).toBe(label);
  });

  it("never starts an unready worker, another campaign or an already running campaign", () => {
    const ready = { state: "Ready", campaignId: "one" } as const;
    expect(canStart(ready, campaign)).toBe(true);
    expect(canStart({ ...ready, state: "Starting" }, campaign)).toBe(false);
    expect(canStart({ ...ready, campaignId: "two" }, campaign)).toBe(false);
    expect(canStart(ready, { ...campaign, status: "Running" })).toBe(false);
    expect(canStart(undefined, campaign)).toBe(false);
  });

  it("keeps each current iteration in order and separates infrastructure errors", () => {
    const runs = currentRuns([
      { sortOrder: 2, iteration: 1, status: "Error", verdict: "ERROR" },
      { sortOrder: 1, iteration: 2, status: "Completed", verdict: "PASS" },
      { sortOrder: 1, iteration: 1, status: "Completed", verdict: "PASS", isCurrent: false },
      { sortOrder: 1, iteration: 1, status: "Completed", verdict: "FAIL", isCurrent: true },
      { sortOrder: 2, iteration: 2, status: "Cancelled" },
    ] as TeamRun[]);
    expect(runs.map(r => r.verdict)).toEqual(["FAIL", "PASS", "ERROR"]);
    expect(outcomeCounts(runs)).toEqual({ PASS: 1, FAIL: 1, ERROR: 1 });
  });

  it("preserves the pinned evaluation even after re-evaluation", () => {
    const data = { evaluations: [{ oracleConfigId: "new", verdict: "PASS" }, { oracleConfigId: "original", verdict: "FAIL" }] } as RunResult;
    expect(campaignEvaluation(campaign, data)?.verdict).toBe("FAIL");
    expect(campaignEvaluation({ ...campaign, oracleConfigId: "unknown" }, data)).toBeUndefined();
  });

  it("uses creation date and campaign name when filtering and sorting", () => {
    const items = [campaign, { ...campaign, name: "Run 10", code: "CMP-10", createdAt: "2026-12-01" }];
    expect(filteredCampaigns(items, "run", "newest")[0].name).toBe("Run 10");
    expect(filteredCampaigns(items, "CMP-02", "oldest")).toEqual([campaign]);
    expect(filteredCampaigns(items, "", "az")[0].name).toBe("Run 2");
    expect(filteredCampaigns(items, "", "za")[0].name).toBe("Run 10");
  });

  it("uses detection time, never the start of a long stop or the first warning", () => {
    const oracle = { freezingMaxStillS: 20 } as OracleConfig;
    const saved = { violations: [
      { check: "ttc", severity: "WARNING", t: 0.1 },
      { check: "freezing", severity: "FAILING", t: 1, details: { detected_at_s: 21.05 } },
      { check: "collision", severity: "FAILING", t: 21.05 },
    ] } as RunResult["evaluations"][number];
    expect(firstFailure(saved, oracle)).toBe("collision");
    saved.violations[2].t = 21.1;
    expect(firstFailure(saved, oracle)).toBe("freezing");
    saved.violations[1].details = {};
    expect(firstFailure(saved, oracle, [{ check: "freezing", at: 21.2 }])).toBe("collision");
    saved.violations[2].t = 21;
    expect(firstFailure(saved, oracle)).toBe("collision");
    expect(firstFailure({ ...saved, violations: saved.violations.slice(0, 1) })).toBeUndefined();
  });

  it("ignores disabled measurements and stale violations under the campaign pin", () => {
    const oracle: OracleConfig = {
      id: "pinned", version: 2, name: "Oracle", description: null, createdAt: "",
      freezingMaxStillS: 20, ttcThresholdS: 1.5, routeGoalToleranceM: 15, speedingMinDurationS: 2,
      speedingToleranceKmh: 5, disabledChecks: ["collision", "ttc", "red_light", "freezing"],
    };
    const events = [{ check: "collision", at: 1 }, { check: "red_light", at: 2 }, { check: "freezing", at: 22 }];
    expect(firstFailure(undefined, oracle, events)).toBeUndefined();
    const saved = { violations: events.map(e => ({ check: e.check, severity: "FAILING", t: e.at })) } as RunResult["evaluations"][number];
    expect(firstFailure(saved, oracle)).toBeUndefined();
    expect(firstFailure(undefined, oracle, [...events, { check: "lane_invasion", at: 23 }])).toBe("lane_invasion");
  });

  it("shows only the first failing check while waiting for the official result", () => {
    expect(firstFailure(undefined, undefined, [
      { check: "ttc", at: 1 }, { check: "collision", at: 5 }, { check: "lane_invasion", at: 2 },
    ])).toBe("lane_invasion");
  });
});
