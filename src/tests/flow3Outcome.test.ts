import { describe, expect, it, vi } from "vitest";
import { flow3Outcome } from "../services/flow3Outcome";
import type { TeamApiClient } from "../services/teamContracts";
import type { OracleConfig, TeamRun } from "../services/teamOperations";

const oracle = {
  id: "pinned", version: 3, freezingMaxStillS: 20, routeGoalToleranceM: 15,
  ttcThresholdS: 1.5, speedingToleranceKmh: 5, speedingMinDurationS: 2,
} as OracleConfig;
const run = { campaignId: "c", scenarioVersionId: "v", id: "r", status: "Completed", verdict: "PASS" } as TeamRun;

function example(outcome: string, end: number, identity = run.id, goalX = 150, light = "none", blocked = false) {
  const result = {
    campaignId: run.campaignId, scenarioVersionId: run.scenarioVersionId, runId: run.id, outcome,
    evaluations: [{ oracleConfigId: "pinned", verdict: "PASS", violations: [
      { check: "ttc", severity: "WARNING", t: 3 },
      ...(outcome === "TIMED_OUT" ? [{ check: "route_incomplete", severity: "WARNING", t: end }] : []),
    ] }],
  };
  const ego = { x: 0, y: 0, vx: 0, vy: 0, road_id: 5, lane_id: 1 };
  const body = [
    { kind: "header", run_id: identity, format: "asx.telemetry/1", goal: { x: goalX, y: 0 }, warmup_s: 2 },
    ...[0, 2, end].map(t => ({ kind: "tick", post_stop: false, t, ego, traffic_light: light,
      actors: blocked ? [{ ...ego, id: 1, type: "vehicle", x: 6, extent: { x: 2, y: 1 } }] : [] })),
    { kind: "end", outcome, t: end },
  ].map(row => JSON.stringify(row)).join("\n");
  const client = {
    request: vi.fn(async () => result), media: vi.fn(async () => ({
      stream: () => new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(body));
          controller.close();
        },
      }),
    })), download: vi.fn(),
  } as unknown as TeamApiClient;
  return { client, result };
}

describe("Flow 3 with the original Oracle API", () => {
  it("shares the local freezing result without rewriting the pinned PASS", async () => {
    const { client, result } = example("STOPPED_ON_VIOLATION", 22.05);
    const [one, two] = await Promise.all([flow3Outcome(client, run, oracle), flow3Outcome(client, run, oracle)]);
    expect(one).toMatchObject({ state: "FAIL", failure: "freezing" });
    expect(two).toEqual(one);
    expect(result.evaluations[0].verdict).toBe("PASS");
    expect(client.media).toHaveBeenCalledTimes(1);
  });

  it.each([["red", false], ["red", true]] as const)(
    "keeps PASS on %s with blocked=%s and evaluates timeout independently", async (light, blocked) => {
      const { client } = example("STOPPED_ON_VIOLATION", 35, run.id, 150, light, blocked);
      expect((await flow3Outcome(client, run, oracle)).state).toBe("PASS");
      const timeout = example("TIMED_OUT", 35, run.id, 150, light, blocked);
      expect(await flow3Outcome(timeout.client, run, oracle)).toMatchObject({ state: "FAIL", failure: "route_incomplete" });
    });

  it.each(["STOPPED_ON_VIOLATION", "TIMED_OUT"])("counts blocked time on green for %s without rewriting the original verdict", async outcome => {
    const { client, result } = example(outcome, 48, run.id, 150, "green", true);
    if (outcome === "TIMED_OUT")
      Object.assign(result.evaluations[0].violations[1], { details: { reason: "blocked_by_scenario_actor", actor_id: 1 } });
    expect(await flow3Outcome(client, run, oracle)).toMatchObject({ state: "FAIL", failure: "freezing" });
    expect(result.evaluations[0].verdict).toBe("PASS");
  });

  it("respects a pinned blocked timeout warning at exactly the freezing threshold", async () => {
    const { client, result } = example("TIMED_OUT", 22, run.id, 150, "none", true);
    Object.assign(result.evaluations[0].violations[1], { details: { reason: "blocked_by_scenario_actor", actor_id: 1 } });
    const value = await flow3Outcome(client, { ...run, status: "TimedOut" }, oracle);
    expect(value.state).toBe("PASS");
    expect(value.failure).toBeUndefined();
  });

  it("detects a timeout behind a background actor when the stop check is disabled", async () => {
    const { client } = example("TIMED_OUT", 48, run.id, 150, "none", true);
    const value = await flow3Outcome(client, { ...run, status: "TimedOut" }, { ...oracle, disabledChecks: ["freezing"] });
    expect(value).toMatchObject({ state: "FAIL", failure: "route_incomplete" });
  });

  it("reports a timeout inside the 15 m radius only when the route check is enabled", async () => {
    const { client } = example("TIMED_OUT", 12, run.id, 14.47);
    expect(await flow3Outcome(client, run, oracle)).toMatchObject({ state: "FAIL", failure: "route_incomplete" });
    const disabled = example("TIMED_OUT", 12, run.id, 14.47);
    const value = await flow3Outcome(disabled.client, run, { ...oracle, disabledChecks: ["route_incomplete"] });
    expect(value.state).toBe("PASS");
  });

  it("never counts warmup or a recording for a different run", async () => {
    for (const { client } of [example("STOPPED_ON_VIOLATION", 22), example("TIMED_OUT", 48, "wrong")]) {
      expect((await flow3Outcome(client, run, oracle)).state).toBe("PASS");
    }
  });

  it("does not download recordings for clean completions or turn infrastructure errors into failures", async () => {
    const { client } = example("COMPLETED", 10);
    expect((await flow3Outcome(client, run, oracle)).state).toBe("PASS");
    const error = { ...run, verdict: "ERROR", status: "Error" };
    expect((await flow3Outcome(client, error, oracle)).state).toBe("ERROR");
    expect(client.media).not.toHaveBeenCalled();
  });
});
