import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { TeamCampaignComparison } from "../components/TeamCampaignComparison";
import { LocaleContext } from "../localeContext";
import type { CampaignComparison } from "../services/campaignComparison";
import { TeamApiError } from "../services/teamClient";
import type { TeamApiClient } from "../services/teamContracts";
import type { UserRole } from "../types";

const base = { id: "a", code: "CMP-A", name: "Baseline", oracleConfigId: "cfg1", oracleVersion: 1, oracleName: "Original" };
const other = { id: "b", code: "CMP-B", name: "Retest", oracleConfigId: "cfg2", oracleVersion: 2, oracleName: "Updated" };
const third = { id: "c", code: "CMP-C", name: "Another candidate", oracleConfigId: "cfg2", oracleVersion: 2, oracleName: "Updated" };
const campaigns = [
  { ...base, status: "Completed", runCount: 4 }, { ...other, status: "NeedsReview", runCount: 4 },
  { ...third, status: "Completed", runCount: 3 }, { ...third, id: "active", name: "Still running", status: "Running", runCount: 2 },
];
const scenario = { scenarioVersionId: "version-1", scenarioCode: "SCN-01", scenarioName: "Road crossing", versionNumber: 4, iteration: 2 };
const rates = { pass: 3, fail: 1, error: 0, pending: 0, total: 4, passRate: 0.75, failRate: 0.25, errorRate: 0 };
const result: CampaignComparison = {
  baseline: base, other, baselineRates: rates, otherRates: { ...rates, pass: 2, error: 1, passRate: 0.5, errorRate: 0.25 },
  commonVersions: [scenario], warnings: ["Different Oracle configurations."],
  newViolations: [{ ...scenario, check: "collision", baselineRunId: "run-a", otherRunId: "run-b" }],
  fixedViolations: [{ ...scenario, check: "speeding", baselineRunId: "run-c", otherRunId: "run-d" }],
  incomparable: [{ ...scenario, reason: "error_verdict", detail: "One result was ERROR." }],
};
const comparisonPath = "/api/v1/campaigns/a/compare/b";
const rerunPath = "/api/v1/campaigns/b/runs/run-b/rerun-requests";
const runResponse = { id: "attempt-b-2", campaignId: "b", previousRunId: "run-b", status: "Queued" };

function mount(request: ReturnType<typeof vi.fn>, role: UserRole = "Administrator") {
  const inspect = vi.fn();
  render(<LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}>
    <TeamCampaignComparison client={{ request, download: vi.fn() } as TeamApiClient} campaigns={campaigns} role={role} onInspectRun={inspect} />
  </LocaleContext.Provider>);
  return { user: userEvent.setup(), inspect };
}

async function compare(user: ReturnType<typeof userEvent.setup>) {
  await user.selectOptions(screen.getByRole("combobox", { name: "Campaign A (baseline)" }), "a");
  await user.selectOptions(screen.getByRole("combobox", { name: "Campaign B" }), "b");
  await user.click(screen.getByRole("button", { name: "Compare results" }));
}

describe("BA07 campaign comparison", () => {
  it("compares only distinct finished campaigns and renders the API's verdict and violation changes", async () => {
    const request = vi.fn().mockResolvedValue(result);
    const { user, inspect } = mount(request, "Test Reviewer");
    expect(screen.getByRole("button", { name: "Compare results" })).toBeDisabled();
    expect(screen.queryByRole("option", { name: /Still running/ })).not.toBeInTheDocument();
    await compare(user);
    await screen.findByText("Verdict summary");
    expect(request).toHaveBeenCalledExactlyOnceWith(comparisonPath);
    expect(screen.getByText("3 · 75%")).toBeVisible();
    expect(screen.getByText("2 · 50%")).toBeVisible();
    expect(screen.getByText("New in B")).toBeVisible();
    expect(screen.getByText("Resolved in B")).toBeVisible();
    expect(screen.getByText("Different Oracle configurations.")).toBeVisible();
    await user.click(screen.getByText("Cases excluded from comparison (1)"));
    expect(screen.getByText(/One result was ERROR/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Inspect run B run-b" }));
    expect(inspect).toHaveBeenCalledWith("run-b", "cfg2");
    expect(screen.getByRole("button", { name: "Request rerun of B run-b" })).toBeEnabled();
  });

  it("queues only the selected run after confirming a reason and keeps the original evidence available", async () => {
    const request = vi.fn(async (path: string) => path === comparisonPath ? result : runResponse);
    const { user } = mount(request);
    await compare(user);
    const open = await screen.findByRole("button", { name: "Request rerun of B run-b" });
    await user.click(open);
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByText("run-b")).toBeVisible();
    expect(dialog.getByRole("button", { name: "Send rerun request" })).toBeDisabled();
    await user.click(dialog.getByRole("button", { name: "Cancel" }));
    expect(request.mock.calls).toHaveLength(1);
    await user.click(open);
    await user.type(screen.getByRole("textbox", { name: "Reason for rerun" }), "  Verify the changed crossing  ");
    await user.click(screen.getByRole("button", { name: "Send rerun request" }));
    expect(await screen.findByText("Rerun queued · attempt-b-2")).toBeVisible();
    expect(request).toHaveBeenLastCalledWith(rerunPath, { method: "POST", body: '{"reason":"Verify the changed crossing"}' });
    expect(screen.getByRole("button", { name: "Inspect run B run-b" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Request rerun of B run-b" })).not.toBeInTheDocument();
  });

  it("shows a rejected rerun and keeps the reason available for correction", async () => {
    const request = vi.fn().mockResolvedValueOnce(result)
      .mockRejectedValueOnce(new TeamApiError(409, { title: "A newer attempt already exists." }))
      .mockResolvedValueOnce(runResponse);
    const { user } = mount(request);
    await compare(user);
    await user.click(await screen.findByRole("button", { name: "Request rerun of B run-b" }));
    await user.type(screen.getByRole("textbox", { name: "Reason for rerun" }), "Check the result");
    await user.click(screen.getByRole("button", { name: "Send rerun request" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("A newer attempt already exists.");
    expect(screen.getByRole("textbox", { name: "Reason for rerun" })).toHaveValue("Check the result");
    expect(screen.queryByText(/Rerun queued/)).not.toBeInTheDocument();
  });

  it("discards delayed results for a pair that is no longer selected", async () => {
    let release!: (data: CampaignComparison) => void;
    const delayed = new Promise<CampaignComparison>(resolve => { release = resolve; });
    const request = vi.fn().mockReturnValueOnce(delayed).mockResolvedValueOnce({ ...result, other: third });
    const { user } = mount(request);
    await compare(user);
    await user.selectOptions(screen.getByRole("combobox", { name: "Campaign B" }), "c");
    await act(async () => { release(result); await delayed; });
    expect(screen.queryByText("Verdict summary")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Compare results" }));
    expect(await screen.findByRole("columnheader", { name: /CMP-C/ })).toBeVisible();
    expect(request).toHaveBeenLastCalledWith("/api/v1/campaigns/a/compare/c");
  });

  it("does not read comparison data for a role outside the backend comparison policy", () => {
    const request = vi.fn();
    mount(request, "Test Engineer");
    expect(screen.queryByRole("button", { name: "Compare results" })).not.toBeInTheDocument();
    expect(request).not.toHaveBeenCalled();
  });
});
