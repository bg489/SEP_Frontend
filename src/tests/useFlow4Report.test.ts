import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useFlow4Report } from "../hooks/useFlow4Report";
import { flow4Api, type ReportResponse, type Step } from "../services/flow4Api";
import { TeamApiError } from "../services/teamClient";

function draft(lastSavedStep: Step, revision: number): ReportResponse {
  const score = { runIds: ["a"], firstDetections: [], apfd: null, curve: [{ testsRun: 1, faultsFound: 0, fraction: 0 }] };
  return {
    campaignId: "campaign", campaignCode: "CMP", campaignName: "Stopping", reportId: "draft",
    createdBy: "owner", status: "draft", lastSavedStep, revision, sourceChanged: false,
    report: {
      rows: [{ runId: "a", scenarioVersionId: "v", scenarioName: "Stop", scenarioCode: "SCN", sortOrder: 1,
        actorCount: 0, npcVehicleCount: 0, pedestrianCount: 0, iteration: 1, verdict: "PASS" }],
      proposed: score, random: score, sourceVersion: "hash", seed: 42, errorRunIds: [], missingRunIds: [],
    },
  };
}

async function setup(user = "owner") {
  const request = vi.fn().mockResolvedValueOnce(draft("random", 2));
  const client = { request, download: vi.fn() };
  const initial = await flow4Api(client).open("campaign");
  request.mockClear();
  const { result } = renderHook(() => useFlow4Report(client, initial, user));
  const perform = (action: "save" | "publish" | "reload") => act(async () => { await result.current.perform(action); });
  return { request, result, perform };
}

describe("Flow 4 server draft lifecycle", () => {
  it("resumes the saved step and uses the next revision for publish", async () => {
    const { request, result, perform } = await setup();
    expect(result.current.step).toBe("random");
    await perform("publish");
    expect(request).not.toHaveBeenCalled();
    act(() => result.current.move("curve"));
    request.mockResolvedValueOnce(draft("curve", 3));
    await perform("save");
    expect(result.current.saved).toBe(true);
    request.mockResolvedValueOnce({ ...draft("curve", 4), status: "published", publishedAt: "2026-11-11T10:00:00Z" });
    await perform("publish");
    expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({
      revision: 3, sourceVersion: "hash", seed: 42, randomRunIds: ["a"],
    });
    expect(result.current.canWrite).toBe(false);
  });

  it("requires reloading after a race and never writes with a stale revision", async () => {
    const { request, result, perform } = await setup();
    request.mockRejectedValueOnce(new TeamApiError(409, { title: "Conflict" }));
    await perform("save");
    expect(result.current.conflict).toBe(true);
    await perform("save");
    expect(request).toHaveBeenCalledOnce();
    request.mockResolvedValueOnce({ ...draft("proposed", 5), sourceChanged: true });
    await perform("reload");
    expect(result.current).toMatchObject({ canWrite: true, step: "proposed", report: { revision: 5, sourceChanged: true } });
  });

  it("permits inspecting other engineers' drafts without saving or publishing", async () => {
    const { request, result, perform } = await setup("another-user");
    act(() => result.current.move("curve"));
    await perform("save");
    await perform("publish");
    expect(result.current).toMatchObject({ readOnly: true, step: "curve" });
    expect(request).not.toHaveBeenCalled();
  });

  it("honours the server's permission decision even if the local session looked editable", async () => {
    const { request, result, perform } = await setup();
    request.mockRejectedValueOnce(new TeamApiError(403, { title: "Forbidden" }));
    await perform("save");
    expect(result.current).toMatchObject({ canWrite: false, readOnly: true, saved: false });
  });
});
