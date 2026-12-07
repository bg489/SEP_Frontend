import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { TeamFailureReport } from "../components/TeamFailureReport";
import { LocaleContext } from "../localeContext";
import type { FailureAnalysis, FaultGroup } from "../services/teamFailureAnalysis";

const fault: FaultGroup = {
  faultId: "fault-1",
  rootScenarioId: "scenario-1",
  rootScenarioCode: "SCN-1",
  rootScenarioName: "Lane departure",
  check: "lane_invasion",
  firstT: 12.125,
  firstDetectedRunId: "run-original",
  runIds: ["run-original", "run-followup", "run-followup"],
  explanation: "The vehicle crossed the centerline.",
  report: "The vehicle crossed the centerline. A lane violation was recorded.",
  needsAdditionalVerification: false,
  status: "in_report",
  similarRunIds: [],
  classification: "lane_invasion",
  classificationNote: "Confirmed on camera.",
};

const analysis: FailureAnalysis = {
  analysisId: "analysis-1",
  campaignId: "campaign-1",
  campaignCode: "CMP-1",
  campaignName: "Road test",
  step: "report_draft",
  runsJudged: 2,
  passCount: 0,
  failCount: 2,
  errorExcluded: 0,
  pendingCount: 0,
  summary: "One fault was verified.",
  reviewNote: "Reviewed against the original clip.",
  features: [],
  faults: [fault],
  effectiveness: null,
};

function renderReport(data: FailureAnalysis = analysis) {
  const onInspectFault = vi.fn();
  render(<LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}>
    <TeamFailureReport analysis={data} statusLabel="Report ready for review" onInspectFault={onInspectFault}/>
  </LocaleContext.Provider>);
  return onInspectFault;
}

describe("BA05 printable failure report", () => {
  it("prints the report and opens evidence for the exact linked run", async () => {
    const print = vi.spyOn(window, "print").mockImplementation(() => undefined);
    const onInspectFault = renderReport();
    try {
      const report = within(screen.getByRole("region", { name: "Failure report" }));
      expect(report.getByText("CMP-1 · Road test")).toBeVisible();
      expect(report.getByText("Report ready for review")).toBeVisible();
      expect(report.getByText("Reviewed against the original clip.", { exact: false })).toBeVisible();
      expect(report.getByText("12.125 s")).toBeVisible();
      expect(report.getByText("The vehicle crossed the centerline. A lane violation was recorded.")).toBeVisible();
      await userEvent.click(report.getByRole("button", { name: "Inspect linked run run-followup" }));
      expect(onInspectFault).toHaveBeenCalledExactlyOnceWith(fault, "run-followup");
      await userEvent.click(report.getByRole("button", { name: "Print failure report" }));
      expect(print).toHaveBeenCalledOnce();
    } finally {
      print.mockRestore();
    }
  });

  it("labels sources that have no persisted data and preserves time zero", () => {
    renderReport({
      ...analysis,
      reviewNote: null,
      faults: [{ ...fault, firstT: 0, report: null, explanation: null, runIds: [] }],
    });
    expect(screen.getByText("0 s")).toBeVisible();
    expect(screen.getByText("No review note was saved.", { exact: false })).toBeVisible();
    expect(screen.getByText("No generated report for this fault.")).toBeVisible();
    expect(screen.getByText("No explanation was recorded.")).toBeVisible();
    expect(screen.getByText("No linked runs were recorded.")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Inspect/ })).not.toBeInTheDocument();
  });

  it("retains a known explanation when the report is not generated", () => {
    renderReport({ ...analysis, faults: [{ ...fault, firstT: Number.NaN, report: null }] });
    expect(screen.getByText("Unavailable")).toBeVisible();
    expect(screen.getByText("The vehicle crossed the centerline.")).toBeVisible();
    expect(screen.getByText("No generated report for this fault.")).toBeVisible();
    expect(screen.queryByText("No explanation was recorded.")).not.toBeInTheDocument();
  });
});
