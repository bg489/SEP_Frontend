import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { PublishedReports, ResultPicker } from "../components/Flow4Browser";
import { LanguageProvider } from "../i18n";
import type { ReportResponse } from "../services/flow4Api";

const publishedAt = "2026-12-28T00:00:00Z";
const client = () => ({ request: vi.fn(), download: vi.fn() });
const campaign = (id: string) => ({ campaignId: id, campaignName: "Campaign " + id, campaignCode: "CMP-" + id });
const summary = (id: string) => ({ ...campaign(id), reportId: "report-" + id, publishedAt });
const page = { page: 1, pageSize: 6, totalCount: 7, items: [summary("1")] };

function snapshot(id: string, blocked = false): ReportResponse {
  const score = {
    runIds: blocked ? [] : ["run"], firstDetections: [],
    curve: blocked ? [] : [{ testsRun: 1, faultsFound: 0, fraction: 0 }],
  };
  return {
    ...campaign(id), status: "unsaved", sourceChanged: false,
    report: {
      sourceVersion: "v1", seed: 10, errorRunIds: ["err"], missingRunIds: [],
      blockedReason: blocked ? "No eligible runs." : null, proposed: score, random: score,
      rows: blocked ? [] : [{
        runId: "run", scenarioVersionId: "v", scenarioCode: "S-01", scenarioName: "Roundabout", actorCount: 1,
        npcVehicleCount: 0, pedestrianCount: 0, sortOrder: 1, iteration: 1, verdict: "PASS",
      }],
    },
  };
}

describe("Flow 4 report browser", () => {
  it("resets server paging on search, ignores a late page and keeps the unfiltered badge count", async () => {
    const api = client(), onCount = vi.fn();
    let resolvePage!: (value: typeof page) => void;
    api.request.mockResolvedValueOnce(page).mockReturnValueOnce(new Promise(resolve => { resolvePage = resolve; }))
      .mockResolvedValueOnce({ ...page, items: [summary("3")], totalCount: 1 });
    render(<PublishedReports client={api} open={vi.fn()} onCount={onCount} />, { wrapper: LanguageProvider });
    await userEvent.click(await screen.findByRole("button", { name: "Next page" }));
    await waitFor(() => expect(api.request).toHaveBeenCalledTimes(2));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "CMP-3" } });
    expect(await screen.findByText("Campaign 3")).toBeVisible();
    expect(api.request.mock.calls[2][0]).toContain("search=CMP-3&sort=date&page=1&pageSize=6");
    expect(api.request.mock.calls[1][1].signal.aborted).toBe(true);
    await act(async () => resolvePage({ ...page, page: 2, items: [summary("2")] }));
    expect(screen.queryByText("Campaign 2")).toBeNull();
    expect(onCount).toHaveBeenCalledExactlyOnceWith(7);
  });

  it("lets the user retry a failed review and cancels the pending snapshot when opening the picker", async () => {
    const api = client(), open = vi.fn();
    let resolveReview!: (value: ReportResponse) => void;
    api.request.mockResolvedValueOnce(page).mockRejectedValueOnce(new Error("Snapshot unavailable."))
      .mockReturnValueOnce(new Promise(resolve => { resolveReview = resolve; }));
    const view = render(<PublishedReports client={api} open={open} />, { wrapper: LanguageProvider });
    await userEvent.click(await screen.findByRole("button", { name: "Review" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Snapshot unavailable.");
    await userEvent.click(screen.getByRole("button", { name: "Review" }));
    expect(api.request.mock.calls[2][0]).toBe("/api/v1/prioritization-reports/report-1");
    view.rerender(<PublishedReports client={api} open={open} pickerOpen />);
    expect(api.request.mock.calls[2][1].signal.aborted).toBe(true);
    await act(async () => resolveReview({
      ...snapshot("1"), ...summary("1"), status: "published", revision: 1, lastSavedStep: "curve",
    }));
    expect(open).not.toHaveBeenCalled();
  });

  it("loads visible completed campaigns only, retries one row and allows preview when blocked", async () => {
    const api = client(), open = vi.fn(), preview = vi.fn();
    const items = Array.from({ length: 8 }, (_, i) => ({
      id: String(i), name: "Campaign " + i, code: "CMP-" + i, createdAt: `2026-12-0${i + 1}`,
      status: i === 7 ? "Running" : "Completed",
    }));
    let retry = false;
    api.request.mockImplementation(async (path: string) => {
      if (path === "/api/v1/campaigns") return items;
      const id = path.split("/")[4];
      if (id === "6" && !retry) throw new Error("Could not load campaign 6.");
      return snapshot(id, id === "5");
    });
    render(<ResultPicker client={api} open={open} preview={preview} close={vi.fn()} />, { wrapper: LanguageProvider });
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load campaign 6.");
    await waitFor(() => expect(api.request).toHaveBeenCalledTimes(7));
    expect(screen.queryByText("Campaign 7")).toBeNull();
    expect(screen.queryByText("Campaign 0")).toBeNull();
    const blocked = within(screen.getByRole("row", { name: /Campaign 5/ }));
    expect(blocked.getByText("No eligible runs.")).toBeVisible();
    expect(blocked.getByText("Excluded from APFD · 1 error")).toBeVisible();
    expect(blocked.getByRole("button", { name: "Create Report" })).toBeDisabled();
    await userEvent.click(blocked.getByRole("button", { name: "Preview" }));
    expect(preview).toHaveBeenCalledExactlyOnceWith("5");
    retry = true;
    const failed = within(screen.getByRole("row", { name: /Campaign 6/ }));
    await userEvent.click(failed.getByRole("button", { name: "Retry" }));
    await userEvent.click(await failed.findByRole("button", { name: "Create Report" }));
    expect(open).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ campaignId: "6", status: "unsaved" }));
    expect(api.request).toHaveBeenCalledTimes(8);
    await userEvent.click(screen.getByRole("button", { name: "Next page" }));
    await screen.findByRole("button", { name: "Create Report" });
    expect(api.request.mock.calls[8][0]).toBe("/api/v1/campaigns/0/prioritization-report");
  });
});
