import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { TeamFailureAnalysisWorkspace } from "../components/TeamFailureAnalysisWorkspace";
import { LocaleContext } from "../localeContext";
import type { TeamApiClient } from "../services/teamContracts";
import type { FaultGroup } from "../services/teamFailureAnalysis";
import type { UserRole } from "../types";

const campaigns = [{ id: "campaign-a", code: "CMP-A", name: "First campaign", createdAt: "2026-11-03T00:00:00Z", status: "Completed" }, { id: "campaign-b", code: "CMP-B", name: "Second campaign", createdAt: "2026-11-02T00:00:00Z", status: "Completed" }];
const analysis = (id: string, step = "grouped") => ({ analysisId: `analysis-${id}`, campaignId: id, step, campaignCode: id, campaignName: id,
  runsJudged: 3, passCount: 1, failCount: 2, errorExcluded: 0, pendingCount: 0, summary: `Evidence for ${id}`, reviewNote: null, features: [], faults: [], effectiveness: null });
function mount(request: ReturnType<typeof vi.fn>, role: UserRole = "Test Reviewer") {
  render(<LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}><TeamFailureAnalysisWorkspace client={{ request, download: vi.fn() } as TeamApiClient} role={role} /></LocaleContext.Provider>);
}
describe("FE-UT-050 failure analysis", () => {
  it.each(["Scenario Engineer", "Test Engineer", "Test Reviewer", "Administrator"] as UserRole[])("%s sees only actions allowed for that role and workflow step", async role => {
    const request = vi.fn(async (path: string) => path === "/api/v1/campaigns" ? campaigns : analysis("campaign-a")); mount(request, role);
    const verify = await screen.findByRole("button", { name: "Verify classifications" });
    await waitFor(() => expect(screen.getByText("Evidence for campaign-a")).toBeVisible());
    if (role === "Test Reviewer" || role === "Administrator") expect(verify).toBeEnabled(); else expect(verify).toBeDisabled();
    expect(screen.getByRole("button", { name: "Link matching campaign runs" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Generate failure report" })).toBeDisabled();
  });
  it("a 403 verification error preserves the current workflow step", async () => {
    const request = vi.fn(async (path: string, init?: RequestInit) => {
      if (init?.method === "POST") throw new Error("Reviewer access required (403)");
      return path === "/api/v1/campaigns" ? campaigns : analysis("campaign-a");
    }); mount(request); const verify = await screen.findByRole("button", { name: "Verify classifications" }); await waitFor(() => expect(verify).toBeEnabled());
    await userEvent.click(verify); expect(await screen.findByRole("alert")).toHaveTextContent("Reviewer access required");
    expect(screen.getByRole("button", { name: "Link matching campaign runs" })).toBeDisabled(); expect(verify).toBeEnabled();
  });
  it("FE-UT-051 regroup requires acknowledgement and Cancel sends no mutation", async () => {
    const request = vi.fn(async (path: string) => path === "/api/v1/campaigns" ? campaigns : analysis("campaign-a")); mount(request);
    const regroup = await screen.findByRole("button", { name: "Regroup faults" }); await waitFor(() => expect(regroup).toBeEnabled());
    await userEvent.click(regroup); expect(screen.getByRole("dialog")).toHaveTextContent("execution results remain available");
    expect(screen.getByRole("button", { name: /^Confirm$/ })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: /^Cancel$/ }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(); expect(request.mock.calls.every(call => call.length === 1)).toBe(true);
  });
  it("late analysis for the previous campaign cannot replace the current evidence", async () => {
    let release!: (value: unknown) => void; const old = new Promise(resolve => { release = resolve; });
    const request = vi.fn((path: string) => path === "/api/v1/campaigns" ? Promise.resolve(campaigns) : path.includes("campaign-a/") ? old : Promise.resolve(analysis("campaign-b")));
    mount(request); const chooser = await screen.findByRole("combobox"); await waitFor(() => expect(chooser).toHaveValue("campaign-a"));
    await userEvent.selectOptions(chooser, "campaign-b"); expect(await screen.findByText("Evidence for campaign-b")).toBeVisible();
    await act(async () => { release(analysis("campaign-a")); await old; }); expect(screen.queryByText("Evidence for campaign-a")).not.toBeInTheDocument();
    expect(screen.getByText("Evidence for campaign-b")).toBeVisible();
  });
});

const fault: FaultGroup = {
  faultId: "fault-a", rootScenarioId: "root-a", rootScenarioCode: "SCN-001", rootScenarioName: "Pedestrian crossing",
  check: "collision", firstDetectedRunId: "current-run", runIds: ["current-run"], firstT: 3.1, explanation: null,
  report: null, needsAdditionalVerification: false, status: "grouped", similarRunIds: [],
};
const secondFault: FaultGroup = {
  ...fault, faultId: "fault-b", rootScenarioId: "root-b", rootScenarioCode: "SCN-002", rootScenarioName: "Overtaking",
  check: "speeding", firstDetectedRunId: "second-run", runIds: ["second-run"],
};
const analyzed = (id = "campaign-a", faults = [fault, secondFault]) => ({ ...analysis(id), faults });
const faultPath = "/api/v1/campaigns/campaign-a/failure-analysis/faults/fault-a";
const historyPath = `${faultPath}/prior-runs?limit=10`;
const match = {
  runId: "historical-only-run", score: 0.92, finishedAt: "2026-12-04T10:00:00Z", eventTimes: [1.2],
  evidenceUrl: "/api/v1/runs/historical-only-run/result", videoUrl: null,
};
const history = { faultId: "fault-a", check: "collision", limit: 10, runs: [match] };

async function firstFault() {
  const heading = await screen.findByRole("heading", { name: "SCN-001 · Pedestrian crossing" });
  return within(heading.closest("article")!);
}

describe("BA03 per-fault review and historical runs", () => {
  it("links matching runs within the campaign and unlocks the explanation step", async () => {
    const matched = { ...secondFault, rootScenarioId: fault.rootScenarioId, check: fault.check };
    const path = "/api/v1/campaigns/campaign-a/failure-analysis/similar";
    const request = vi.fn(async (url: string) => {
      if (url === "/api/v1/campaigns") return campaigns;
      if (url === path) return {
        ...analysis("campaign-a", "similar_found"),
        faults: [{ ...fault, status: "similar_found", runIds: [...fault.runIds, ...matched.runIds], similarRunIds: matched.runIds }],
      };
      return { ...analyzed("campaign-a", [fault, matched]), step: "verified" };
    });
    mount(request);
    const link = await screen.findByRole("button", { name: "Link matching campaign runs" });
    await waitFor(() => expect(link).toBeEnabled());
    await userEvent.click(link);

    expect(request).toHaveBeenCalledWith(path, { method: "POST" });
    expect(await screen.findByText(/Fault groups: 2 → 1/)).toBeVisible();
    expect(screen.getByRole("button", { name: /Matching campaign run second-run/ })).toBeVisible();
    expect(screen.getByRole("button", { name: "Check explanations" })).toBeEnabled();
  });

  it.each([
    ["Test Reviewer", "speeding", "Speeding"],
    ["Administrator", "collision", "Collision"],
  ] as const)("%s saves a corrected or confirmed classification for only the selected fault", async (role, classification, display) => {
    const savedFault = {
      ...fault, classification, classificationNote: "Checked the evidence", classifiedBy: "reviewer-1", classifiedAt: "2026-12-06T10:00:00Z",
    };
    const request = vi.fn(async (path: string, init?: RequestInit) => {
      if (path === "/api/v1/campaigns") return campaigns;
      if (path === faultPath && init?.method === "PATCH") return analyzed("campaign-a", [savedFault, secondFault]);
      return analyzed();
    });
    mount(request, role);
    const group = await firstFault();
    const user = userEvent.setup();
    await user.click(group.getByText("Review classification", { selector: "summary" }));
    const form = group.getByRole("form", { name: "Fault classification" });
    expect(within(form).getByLabelText("Fault type")).toHaveValue("collision");
    await user.selectOptions(within(form).getByLabelText("Fault type"), classification);
    await user.type(within(form).getByLabelText("Classification note"), "Checked the evidence");
    await user.click(within(form).getByRole("button", { name: "Save classification" }));

    expect(request).toHaveBeenCalledWith(faultPath, {
      method: "PATCH", body: JSON.stringify({ classification, note: "Checked the evidence" }),
    });
    expect(await group.findByText("Saved classification")).toBeVisible();
    expect(group.getByText(display, { selector: ".fa-classification span" })).toBeVisible();
    expect(group.getByText("Checked the evidence", { selector: ".fa-classification p" })).toBeVisible();
    expect(group.getByText("reviewer-1")).toBeVisible();
    const other = screen.getByRole("heading", { name: "SCN-002 · Overtaking" }).closest("article")!;
    expect(within(other).queryByText("Saved classification")).not.toBeInTheDocument();
  });

  it("leaves the selected type and note available for retry when PATCH fails", async () => {
    const request = vi.fn(async (path: string, init?: RequestInit) => {
      if (init?.method === "PATCH") throw new Error("Classification rejected");
      return path === "/api/v1/campaigns" ? campaigns : analyzed();
    });
    mount(request);
    const group = await firstFault();
    const user = userEvent.setup();
    await user.click(group.getByText("Review classification", { selector: "summary" }));
    await user.selectOptions(group.getByLabelText("Fault type"), "speeding");
    await user.type(group.getByLabelText("Classification note"), "Keep this note");
    await user.click(group.getByRole("button", { name: "Save classification" }));

    expect(await group.findByRole("alert")).toHaveTextContent("Classification rejected");
    expect(group.getByLabelText("Fault type")).toHaveValue("speeding");
    expect(group.getByLabelText("Classification note")).toHaveValue("Keep this note");
    expect(group.getByRole("button", { name: "Save classification" })).toBeEnabled();
    expect(group.queryByText("Saved classification")).not.toBeInTheDocument();
  });

  it("looks up historical scores and opens matching evidence after campaign matching is complete", async () => {
    const request = vi.fn(async (path: string) => {
      if (path === "/api/v1/campaigns") return campaigns;
      if (path === historyPath) return history;
      if (path === "/api/v1/runs/historical-only-run/result") {
        return { runId: match.runId, scenarioCode: "SCN-OLD", versionNumber: 2, verdict: "FAIL", outcome: "COMPLETED", hasVideo: false, evaluations: [], telemetryReceivedAt: match.finishedAt };
      }
      if (path.includes("/historical-only-run/artifacts?")) return { runId: match.runId, events: [] };
      return { ...analyzed(), step: "unexplained" };
    });
    mount(request);
    const group = await firstFault();
    const user = userEvent.setup();
    expect(screen.getByRole("button", { name: "Link matching campaign runs" })).toBeDisabled();
    await user.click(group.getByRole("button", { name: "Find similar historical runs" }));
    expect(request).toHaveBeenCalledWith(historyPath);
    const list = within(await group.findByRole("list", { name: "Similar historical runs" }));
    expect(list.getByText("Similarity score 92%")).toBeVisible();
    expect(list.getByText("First matching event 1.2 s")).toBeVisible();
    await user.click(list.getByRole("button", { name: "Inspect historical run" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Original Oracle evidence" }));
    expect(await dialog.findByText(/SCN-OLD · v2/)).toBeVisible();
    expect(request).toHaveBeenCalledWith("/api/v1/runs/historical-only-run/result");
    await waitFor(() => expect(request).toHaveBeenCalledWith("/api/v1/runs/historical-only-run/artifacts?from=0&to=3.2&maxSamples=1"));
    expect(request).not.toHaveBeenCalledWith("/api/v1/runs/current-run/result");
  });

  it("shows a history error, then an empty result after retry", async () => {
    let historyRequests = 0;
    const request = vi.fn(async (path: string) => {
      if (path === "/api/v1/campaigns") return campaigns;
      if (path === historyPath && historyRequests++ === 0) throw new Error("History unavailable");
      if (path === historyPath) return { ...history, runs: [] };
      return analyzed();
    });
    mount(request);
    const group = await firstFault();
    const user = userEvent.setup();
    const find = group.getByRole("button", { name: "Find similar historical runs" });
    await user.click(find);
    expect(await group.findByRole("alert")).toHaveTextContent("History unavailable");
    await user.click(find);
    expect(await group.findByText("No similar runs were found in the history.")).toBeVisible();
    expect(group.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("does not show historical matches after switching to another campaign", async () => {
    let release!: (value: typeof history) => void;
    const oldHistory = new Promise<typeof history>(resolve => { release = resolve; });
    const request = vi.fn((path: string) => {
      if (path === "/api/v1/campaigns") return Promise.resolve(campaigns);
      if (path === historyPath) return oldHistory;
      return Promise.resolve(path.includes("campaign-b") ? analyzed("campaign-b", [secondFault]) : analyzed());
    });
    mount(request);
    const group = await firstFault();
    const user = userEvent.setup();
    await user.click(group.getByRole("button", { name: "Find similar historical runs" }));
    expect(await group.findByText("Finding similar historical runs…")).toBeVisible();
    await user.selectOptions(screen.getByRole("combobox", { name: "Campaign" }), "campaign-b");
    expect(await screen.findByRole("heading", { name: "SCN-002 · Overtaking" })).toBeVisible();
    await act(async () => { release(history); await oldHistory; });
    expect(screen.queryByText("Similarity score 92%")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "SCN-001 · Pedestrian crossing" })).not.toBeInTheDocument();
  });

  it.each(["Scenario Engineer", "Test Engineer"] as const)("%s can see saved classification without access to reviewer actions", async role => {
    const request = vi.fn(async (path: string) => path === "/api/v1/campaigns" ? campaigns
      : analyzed("campaign-a", [{ ...fault, classification: "speeding", classificationNote: "Saved reviewer note" }]));
    mount(request, role);
    const group = await firstFault();
    expect(group.getByText("Saved reviewer note")).toBeVisible();
    expect(group.queryByText("Edit classification")).not.toBeInTheDocument();
    expect(group.queryByRole("button", { name: "Find similar historical runs" })).not.toBeInTheDocument();
    expect(request.mock.calls).toEqual([["/api/v1/campaigns"], ["/api/v1/campaigns/campaign-a/failure-analysis"]]);
  });

  it("does not send per-fault requests for responses from the original backend without fault IDs", async () => {
    const request = vi.fn(async (path: string) => path === "/api/v1/campaigns" ? campaigns
      : analyzed("campaign-a", [{ ...fault, faultId: undefined }]));
    mount(request);
    const group = await firstFault();
    expect(screen.getByText("Per-fault review and history require fault IDs from the backend.")).toBeVisible();
    expect(group.queryByText("Review classification")).not.toBeInTheDocument();
    expect(group.queryByRole("button", { name: "Find similar historical runs" })).not.toBeInTheDocument();
  });
});
