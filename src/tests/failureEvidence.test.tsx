import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TeamFailureAnalysisWorkspace } from "../components/TeamFailureAnalysisWorkspace";
import { LocaleContext } from "../localeContext";
import type { TeamApiClient } from "../services/teamContracts";

const campaign = { id: "campaign-a", code: "CMP-01", name: "Autumn baseline", status: "Completed",
  createdAt: "2026-12-07T00:00:00Z", oracleConfigId: "cfg-archived" };
const report = {
  analysisId: "analysis-a", campaignId: campaign.id, campaignCode: campaign.code, campaignName: campaign.name,
  step: "report_draft", reviewNote: "Checked the first camera recording.", summary: "One recorded fault.",
  runsJudged: 1, passCount: 0, failCount: 1, pendingCount: 0, errorExcluded: 0, effectiveness: null, features: [],
  faults: [{ faultId: "fault-a", rootScenarioId: "root-a", rootScenarioCode: "SCN-01", rootScenarioName: "Rainy curve",
    check: "speeding", firstDetectedRunId: "run-a", firstT: 5.5, runIds: ["run-a", "run-b"], similarRunIds: [],
    report: "Exceeded the speed limit near the curve.", status: "in_report" }],
};

const result = (runId: string, hasVideo: boolean, telemetry = true, details: unknown = { max_speed_kmh: 63, limit_kmh: 50 }) => ({
  runId, campaignId: campaign.id, scenarioCode: runId === "run-a" ? "SCN-01" : "SCN-02", versionNumber: 2,
  verdict: "FAIL", outcome: "COMPLETED", hasVideo, telemetryReceivedAt: telemetry ? "2026-12-07T00:00:08Z" : null,
  evaluations: [{ id: "eval-a", oracleConfigId: "cfg-archived", oracleVersion: 2, verdict: "FAIL",
    violations: [{ id: "violation-a", check: "speeding", t: runId === "run-a" ? 5.5 : 9, severity: "FAILING", durationS: 4, details }] }],
});

function mount(evidence: (path: string) => unknown, media = vi.fn(async () => new Blob(["fixture"], { type: "video/mp4" }))) {
  const request = vi.fn(async (path: string) => {
    if (path === "/api/v1/campaigns") return [campaign];
    if (path.endsWith("/failure-analysis")) return report;
    return evidence(path);
  });
  const client = { request, download: vi.fn(), media } as TeamApiClient;
  render(<LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}>
    <TeamFailureAnalysisWorkspace client={client} role="Test Reviewer" initialView="review" />
  </LocaleContext.Provider>);
  return { request, media };
}

describe("BA05 evidence at the failure time", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("opens the exact fault run, displays archived thresholds and actors, and seeks after the video loads", async () => {
    const createObjectURL = vi.fn(() => "blob:ba05");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", Object.assign(class extends URL {}, { createObjectURL, revokeObjectURL }));
    const { request, media } = mount(path => {
      if (path.endsWith("/result")) return result("run-a", true);
      if (path.endsWith("/oracle-configs")) return [
        { id: "cfg-current", speedingToleranceKmh: 20, speedingMinDurationS: 3 },
        { id: "cfg-archived", speedingToleranceKmh: 5, speedingMinDurationS: 2 },
      ];
      if (path.includes("/artifacts")) return { runId: "run-a", eventsTruncated: false, header: null,
        events: [{ t: 5.5, type: "scenario_action", action: "vehicle_crossing", actor_ref: "pedestrian-1" }], missing: [] };
      throw new Error(path);
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Inspect first detection run-a" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Original Oracle evidence" }));
    expect(await dialog.findByText("63 km/h")).toBeVisible();
    expect(await dialog.findByText("55 km/h")).toBeVisible();
    expect(dialog.getByText("50 km/h")).toBeVisible();
    expect(await dialog.findByText(/pedestrian-1/)).toBeVisible();
    expect(request).toHaveBeenCalledWith("/api/v1/runs/run-a/artifacts?from=3.5&to=7.5&maxSamples=1");
    expect(media).not.toHaveBeenCalled();
    await user.click(dialog.getByRole("button", { name: "View video at fault" }));
    const element = screen.getByRole("dialog").querySelector("video")!;
    Object.defineProperties(element, { duration: { value: 10 }, readyState: { value: 1 } });
    fireEvent.loadedMetadata(element);
    expect(element.currentTime).toBe(5.5);
    expect(media).toHaveBeenCalledExactlyOnceWith("/api/v1/runs/run-a/video");
    await user.click(dialog.getByRole("button", { name: "Close evidence" }));
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:ba05");
  });

  it("keeps the persisted report visible when measurements, config, event recording and video are missing", async () => {
    const { request, media } = mount(path => {
      if (path.endsWith("/result")) return result("run-a", false, true, null);
      throw new Error("Missing artifact or Oracle config");
    });
    const printedReport = within(await screen.findByRole("region", { name: "Failure report" }));
    expect(printedReport.getByText("Report ready for review")).toBeVisible();
    expect(printedReport.getByText("Checked the first camera recording.")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Inspect first detection run-a" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(await dialog.findByText("Nearby event data is unavailable.")).toBeVisible();
    expect(dialog.getAllByText("Unavailable").length).toBeGreaterThan(1);
    expect(dialog.getByText("No video is stored for this run.")).toBeVisible();
    expect(dialog.queryByRole("button", { name: /View video/ })).not.toBeInTheDocument();
    expect(media).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledWith("/api/v1/runs/run-a/result");
  });

  it("ignores nearby events from a closed run and uses each linked run's own fault time", async () => {
    let old!: (data: unknown) => void;
    const delayed = new Promise(resolve => { old = resolve; });
    const { request } = mount(path => {
      if (path === "/api/v1/runs/run-a/result") return result("run-a", false);
      if (path === "/api/v1/runs/run-b/result") return result("run-b", false);
      if (path.includes("run-a/artifacts")) return delayed;
      if (path.includes("run-b/artifacts")) return { runId: "run-b", events: [{ t: 9, type: "current-event" }], missing: [] };
      return [];
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Inspect first detection run-a" }));
    expect(await screen.findByText("Loading nearby events…")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Close evidence" }));
    await user.click(screen.getByRole("button", { name: "Inspect linked run run-b" }));
    expect(await screen.findByText(/current-event/)).toBeVisible();
    await act(async () => { old({ runId: "run-a", events: [{ t: 5.5, type: "stale-event" }], missing: [] }); await delayed; });
    expect(request).toHaveBeenCalledWith("/api/v1/runs/run-b/artifacts?from=7&to=11&maxSamples=1");
    expect(screen.queryByText(/stale-event/)).not.toBeInTheDocument();
  });
});
