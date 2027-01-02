import { describe, expect, it, vi } from "vitest";
import { flow4Api, type ReportResponse } from "../services/flow4Api";
import { TeamApiError } from "../services/teamClient";

const client = () => ({ request: vi.fn(), download: vi.fn() });
const campaign = { campaignId: "c/1", campaignCode: "CMP-1", campaignName: "Urban test" };
const draft = { status: "draft", reportId: "r/1", revision: 1, lastSavedStep: "random", createdBy: "engineer" } as const;
const publishedAt = "2026-12-27T12:00:00Z";
const published = { ...draft, status: "published", lastSavedStep: "curve", revision: 2, publishedAt } as const;
const path = "/api/v1/campaigns/c%2F1/prioritization-report";
const viewed = { sourceVersion: "sha256:latest", seed: 0, randomRunIds: ["b", "c", "a"] };
const point = (testsRun: number, faultsFound: number) => ({ testsRun, faultsFound, fraction: faultsFound });

function response(): ReportResponse {
  const row = {
    scenarioVersionId: "v1", scenarioCode: "SCN-01", scenarioName: "Left turn",
    actorCount: 2, npcVehicleCount: 3, pedestrianCount: 1, iteration: 1, sortOrder: 1, verdict: "PASS",
  };
  const detection = { runId: "a", violation: "red_light" };
  return {
    ...campaign, status: "unsaved", sourceChanged: false,
    report: {
      sourceVersion: viewed.sourceVersion, seed: 0, errorRunIds: ["error"], missingRunIds: ["missing"],
      rows: [
        { ...row, runId: "a", mapName: "Town03_Opt", verdict: "FAIL", realViolation: "red_light" },
        { ...row, runId: "b", iteration: 2 },
        { ...row, runId: "c", scenarioVersionId: "v2", scenarioCode: "SCN-02", scenarioName: "Merge", sortOrder: 2 },
      ],
      proposed: {
        runIds: ["a", "b", "c"], firstDetections: [{ ...detection, position: 1 }], apfd: 0.8333,
        curve: [point(1, 1), point(2, 1), point(3, 1)],
      },
      random: {
        runIds: [...viewed.randomRunIds], firstDetections: [{ ...detection, position: 3 }], apfd: 0.1667,
        curve: [point(1, 0), point(2, 0), point(3, 1)],
      },
    },
  };
}

describe("Flow 4 prioritization API", () => {
  it("opens a report without a write and maps both server scores by run ID, including repeated versions", async () => {
    const api = client(), { signal } = new AbortController();
    api.request.mockResolvedValueOnce(response());
    const result = await flow4Api(api).open(campaign.campaignId, signal);
    expect(api.request).toHaveBeenCalledExactlyOnceWith(path, { signal });
    expect(result).toMatchObject({
      ...viewed, status: "unsaved", reportId: null, lastSavedStep: null, revision: null, publishedAt: null,
      blockedReason: null, createdBy: null, errorRunIds: ["error"], missingRunIds: ["missing"],
      proposed: { first: [{ violation: "red_light", position: 1 }], apfd: 0.8333, curve: [1, 1, 1] },
      random: { first: [{ violation: "red_light", position: 3 }], apfd: 0.1667, curve: [0, 0, 1] },
    });
    expect(result.result).toEqual({
      id: "c/1", code: "CMP-1", name: "Urban test",
      rows: [
        { id: "a", name: "Left turn · #1", map: "Town 3", objects: 7, violation: "red_light" },
        { id: "b", name: "Left turn · #2", map: "—", objects: 7, violation: null },
        { id: "c", name: "Merge", map: "—", objects: 7, violation: null },
      ],
    });
    expect(result.proposed.rows).toEqual(result.result.rows);
    expect(result.random.rows.map(row => row.id)).toEqual(viewed.randomRunIds);
  });

  it("sends only the viewed order, version, revision and draft step, then publishes the saved revision", async () => {
    const api = client(), reports = flow4Api(api);
    api.request.mockResolvedValueOnce(response()).mockResolvedValueOnce({ ...response(), ...draft })
      .mockResolvedValueOnce({ ...response(), ...published });
    const opened = await reports.open(campaign.campaignId);
    const saved = await reports.save(opened, "random");
    expect(saved).toMatchObject(draft);
    expect(api.request).toHaveBeenNthCalledWith(2, path + "/draft", {
      method: "PUT", body: expect.any(String),
    });
    expect(JSON.parse(api.request.mock.calls[1][1].body)).toEqual({ ...viewed, revision: null, step: "random" });
    expect(await reports.publish(saved)).toMatchObject(published);
    expect(api.request).toHaveBeenNthCalledWith(3, path + "/publish", {
      method: "POST", body: expect.any(String),
    });
    expect(JSON.parse(api.request.mock.calls[2][1].body)).toEqual({ ...viewed, revision: 1 });
  });

  it("resumes a recalculated draft and surfaces a version conflict without retrying or overwriting it", async () => {
    const api = client(), reports = flow4Api(api);
    const conflict = new TeamApiError(409, { code: "PRIORITIZATION_REPORT_CHANGED", detail: "Reload the report." });
    api.request.mockResolvedValueOnce({ ...response(), ...draft, sourceChanged: true }).mockRejectedValueOnce(conflict);
    const report = await reports.open(campaign.campaignId);
    expect(report).toMatchObject({ ...draft, ...viewed, sourceChanged: true });
    await expect(reports.save(report, "curve")).rejects.toBe(conflict);
    expect(JSON.parse(api.request.mock.calls[1][1].body)).toEqual({ ...viewed, revision: 1, step: "curve" });
    expect(api.request).toHaveBeenCalledTimes(2);
  });

  it("allows direct publication when all runs passed without inventing APFD for omitted or null scores", async () => {
    const api = client(), reports = flow4Api(api), data = response();
    const score = { runIds: ["b"], firstDetections: [], curve: [point(1, 0)] };
    data.report.rows = [data.report.rows[1]];
    data.report.proposed = score;
    data.report.random = { ...score, apfd: null };
    api.request.mockResolvedValueOnce(data).mockResolvedValueOnce({ ...data, ...published, revision: 1 });
    const report = await reports.open(campaign.campaignId);
    expect(report.proposed.apfd).toBeNull();
    expect(report.random).toMatchObject({ apfd: null, first: [], curve: [0] });
    await reports.publish(report);
    expect(JSON.parse(api.request.mock.calls[1][1].body)).toEqual({ ...viewed, revision: null, randomRunIds: ["b"] });
  });

  it("keeps the reason when no valid runs remain and prevents an empty draft or publication", async () => {
    const api = client(), reports = flow4Api(api), data = response();
    const score = { runIds: [], firstDetections: [], curve: [] };
    data.report = { ...data.report, rows: [], proposed: score, random: score, blockedReason: "No scored runs." };
    api.request.mockResolvedValueOnce(data);
    const report = await reports.open(campaign.campaignId);
    expect(report.blockedReason).toBe("No scored runs.");
    await expect(reports.save(report, "proposed")).rejects.toThrow();
    await expect(reports.publish(report)).rejects.toThrow();
    expect(api.request).toHaveBeenCalledTimes(1);
  });

  it("lists published reports using server filtering, sort and pagination and loads a read-only snapshot by report ID", async () => {
    const api = client(), reports = flow4Api(api), { signal } = new AbortController();
    const summary = { ...campaign, reportId: published.reportId, publishedAt };
    api.request.mockResolvedValueOnce({ items: [summary], page: 2, pageSize: 6, totalCount: 7 })
      .mockResolvedValueOnce({ ...response(), ...published });
    const page = await reports.list({ search: "  A & B ", sort: "name_desc", page: 2, pageSize: 6 }, signal);
    expect(api.request).toHaveBeenCalledWith("/api/v1/prioritization-reports?search=A+%26+B&sort=name_desc&page=2&pageSize=6", { signal });
    expect(page).toEqual({ items: [{ ...summary, proposedApfd: null, randomApfd: null }], page: 2, pageSize: 6, totalCount: 7 });
    const report = await reports.get(page.items[0].reportId, signal);
    expect(api.request).toHaveBeenCalledWith("/api/v1/prioritization-reports/r%2F1", { signal });
    expect(report).toMatchObject(published);
    await expect(reports.save(report, "curve")).rejects.toThrow();
    expect(api.request).toHaveBeenCalledTimes(2);
  });

  it("rejects a stale page and duplicate publication IDs", async () => {
    const api = client(), reports = flow4Api(api);
    const query = { search: "", sort: "date", page: 1, pageSize: 6 } as const;
    const item = { ...campaign, reportId: published.reportId, publishedAt, proposedApfd: 0.8333, randomApfd: 0.1667 };
    api.request.mockResolvedValueOnce({ items: [], page: 2, pageSize: 6, totalCount: 1 })
      .mockResolvedValueOnce({ items: [item, item], page: 1, pageSize: 6, totalCount: 2 });
    await expect(reports.list(query)).rejects.toThrow();
    await expect(reports.list(query)).rejects.toThrow();
  });

  it("does not confirm a draft save when the server returns the previous revision", async () => {
    const api = client(), reports = flow4Api(api);
    api.request.mockResolvedValue({ ...response(), ...draft });
    const report = await reports.open(campaign.campaignId);
    await expect(reports.save(report, "random")).rejects.toThrow();
  });

  it.each([
    (data: ReportResponse) => { data.campaignId = "other"; },
    (data: ReportResponse) => { data.report.sourceVersion = ""; },
    (data: ReportResponse) => { data.report.rows[1].runId = "a"; },
    (data: ReportResponse) => { data.report.rows[0].realViolation = null; },
    (data: ReportResponse) => { data.report.errorRunIds.push("b"); },
    (data: ReportResponse) => { data.report.proposed.runIds.pop(); },
    (data: ReportResponse) => { data.report.random.runIds[1] = "b"; },
    (data: ReportResponse) => { data.report.random.runIds[1] = "unknown"; },
    (data: ReportResponse) => { data.report.random.curve.pop(); },
    (data: ReportResponse) => { data.report.proposed.firstDetections[0].position = 2; },
    (data: ReportResponse) => { data.report.rows[1].verdict = "FAIL"; data.report.rows[1].realViolation = "collision"; },
    (data: ReportResponse) => { data.report.proposed.apfd = 1.1; },
  ])("rejects a mismatched or incomplete result before it can be published (%#)", async change => {
    const api = client(), data = response();
    change(data);
    api.request.mockResolvedValue(data);
    await expect(flow4Api(api).open(campaign.campaignId)).rejects.toThrow(/Invalid prioritization report/);
  });

  it("rejects a draft returned as a publication, an unrelated report, or a different order on save", async () => {
    const api = client(), reports = flow4Api(api), data = response();
    api.request.mockResolvedValueOnce({ ...data, ...draft }).mockResolvedValueOnce({ ...data, ...published })
      .mockResolvedValueOnce(data).mockResolvedValueOnce({ ...data, ...draft, report: { ...data.report, random: data.report.proposed } });
    await expect(reports.get(draft.reportId)).rejects.toThrow();
    await expect(reports.get("other")).rejects.toThrow();
    const report = await reports.open(campaign.campaignId);
    await expect(reports.save(report, "random")).rejects.toThrow();
  });
});
