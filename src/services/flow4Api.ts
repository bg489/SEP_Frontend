import { mapLabel } from "../data/mapNames";
import type { OrderScore, TestResult } from "./flow4Reports";
import type { TeamApiClient } from "./teamContracts";

export const steps = ["proposed", "random", "curve"] as const;
export type Step = typeof steps[number];
export type ReportSort = "date" | "date_asc" | "name" | "name_desc";
type ListQuery = { search: string; sort: ReportSort; page: number; pageSize: number };
type Campaign = { campaignId: string; campaignCode: string; campaignName: string };
type Summary = Campaign & { reportId: string; publishedAt: string };
type Scores = { proposedApfd: number | null; randomApfd: number | null };
type Page<T> = { items: T[]; page: number; pageSize: number; totalCount: number };
export type PublishedPageResponse = Page<Summary & Partial<Scores>> & { totalPages?: number };
export type PublishedPage = Page<Summary & Scores>;

export type Report = {
  campaignId: string;
  reportId: string | null;
  status: "unsaved" | "draft" | "published";
  lastSavedStep: Step | null;
  revision: number | null;
  sourceVersion: string;
  sourceChanged: boolean;
  seed: number;
  randomRunIds: string[];
  result: TestResult;
  proposed: OrderScore;
  random: OrderScore;
  errorRunIds: string[];
  missingRunIds: string[];
  blockedReason: string | null;
  createdBy: string | null;
  publishedAt: string | null;
};

type Run = {
  runId: string; scenarioVersionId: string; scenarioCode: string; scenarioName: string;
  mapName?: string | null; actorCount: number; npcVehicleCount: number; pedestrianCount: number;
  sortOrder: number; iteration: number; verdict: string; realViolation?: string | null; detectedAtS?: number | null;
};
type ScoreResponse = {
  runIds: string[];
  firstDetections: { violation: string; runId: string; position: number }[];
  apfd?: number | null;
  curve: { testsRun: number; faultsFound: number; fraction: number }[];
};
export type ReportResponse = Campaign & {
  status: Report["status"]; sourceChanged: boolean;
  reportId?: string | null; lastSavedStep?: Step | null; revision?: number | null;
  createdBy?: string | null; publishedAt?: string | null; publishedBy?: string | null;
  report: {
    rows: Run[]; sourceVersion: string; seed: number;
    proposed: ScoreResponse; random: ScoreResponse;
    errorRunIds: string[]; missingRunIds: string[]; blockedReason?: string | null;
  };
};

function check(valid: unknown): asserts valid {
  if (!valid) throw new Error("Invalid prioritization report. Reload the report and try again.");
}

const text = (value: unknown) => typeof value === "string" && value.trim().length > 0;
const count = (value: number) => Number.isInteger(value) && value >= 0;
const date = (value: string) => text(value) && Number.isFinite(Date.parse(value));
const hasCampaign = (value: Campaign) => text(value?.campaignId) && text(value.campaignCode) && text(value.campaignName);

function apfd(value?: number | null) {
  check(value == null || (Number.isFinite(value) && value >= 0 && value <= 1));
  return value ?? null;
}

function resultRows(runs: Run[]): TestResult["rows"] {
  const versions = new Map<string, number>();
  for (const run of runs) {
    check(text(run?.runId) && text(run.scenarioVersionId) && text(run.scenarioName) &&
      Number.isInteger(run.iteration) && run.iteration > 0 &&
      (run.mapName == null || typeof run.mapName === "string") &&
      [run.actorCount, run.npcVehicleCount, run.pedestrianCount].every(count) &&
      (run.verdict === "PASS" ? run.realViolation == null : run.verdict === "FAIL" && text(run.realViolation)));
    versions.set(run.scenarioVersionId, (versions.get(run.scenarioVersionId) ?? 0) + 1);
  }
  return runs.map(run => ({
    id: run.runId,
    name: versions.get(run.scenarioVersionId)! > 1 || run.iteration > 1
      ? `${run.scenarioName} · #${run.iteration}` : run.scenarioName,
    map: mapLabel(run.mapName) || "—",
    // Match the Flow 3 preview, including the ego and background traffic.
    objects: 1 + run.actorCount + run.npcVehicleCount + run.pedestrianCount,
    violation: run.realViolation ?? null,
  }));
}

// Both scores describe the same runs, including separate iterations of one scenario.
// Join by run ID and preserve the backend's rounded APFD and detection data.
function order(score: ScoreResponse, byId: Map<string, TestResult["rows"][number]>): OrderScore {
  check(Array.isArray(score?.runIds) && score.runIds.length === byId.size &&
    new Set(score.runIds).size === byId.size && Array.isArray(score.firstDetections) &&
    Array.isArray(score.curve) && score.curve.length === byId.size);
  const rows = score.runIds.map(id => {
    const row = byId.get(id);
    check(row);
    return row;
  });
  const first = score.firstDetections.map(item => {
    check(text(item?.violation) && Number.isInteger(item.position) &&
      rows[item.position - 1]?.id === item.runId && rows[item.position - 1]?.violation === item.violation);
    return { violation: item.violation, position: item.position };
  });
  const violations = new Set(first.map(item => item.violation));
  check(violations.size === first.length && rows.every(row => !row.violation || violations.has(row.violation)) &&
    (score.apfd == null) === (first.length === 0));
  const curve = score.curve.map((point, i) => {
    check(point?.testsRun === i + 1 && count(point.faultsFound) && point.faultsFound <= first.length &&
      (!i || point.faultsFound >= score.curve[i - 1].faultsFound));
    return point.faultsFound;
  });
  check((curve.at(-1) ?? 0) === first.length);
  return { rows, first, apfd: apfd(score.apfd), curve };
}

function readReport(data: ReportResponse): Report {
  check(hasCampaign(data) && typeof data.sourceChanged === "boolean" && data.report);
  const { campaignId, campaignCode, campaignName, reportId, revision, lastSavedStep, status,
    sourceChanged, createdBy, publishedAt, report } = data;
  if (status === "unsaved") {
    check(reportId == null && revision == null && lastSavedStep == null && createdBy == null);
  } else {
    check((status === "draft" || status === "published") && text(reportId) && revision != null &&
      Number.isInteger(revision) && revision > 0 && lastSavedStep && steps.includes(lastSavedStep) &&
      (createdBy == null || text(createdBy)));
  }
  check(!sourceChanged || status === "draft");
  check(status === "published" ? publishedAt && date(publishedAt) : publishedAt == null);
  const { sourceVersion, seed, blockedReason, errorRunIds, missingRunIds } = report;
  check(text(sourceVersion) && Number.isInteger(seed) && Array.isArray(report.rows) &&
    (blockedReason == null ? report.rows.length > 0 : text(blockedReason)) &&
    Array.isArray(errorRunIds) && errorRunIds.every(text) && Array.isArray(missingRunIds) && missingRunIds.every(text));
  const rows = resultRows(report.rows);
  const byId = new Map(rows.map(row => [row.id, row]));
  check(new Set([...byId.keys(), ...errorRunIds, ...missingRunIds]).size ===
    rows.length + errorRunIds.length + missingRunIds.length);
  const proposed = order(report.proposed, byId), random = order(report.random, byId);
  return {
    campaignId, status, sourceChanged, sourceVersion, seed, proposed, random, errorRunIds, missingRunIds,
    result: { id: campaignId, code: campaignCode, name: campaignName, rows: proposed.rows },
    randomRunIds: report.random.runIds, blockedReason: blockedReason ?? null, createdBy: createdBy ?? null,
    publishedAt: publishedAt ?? null, reportId: reportId ?? null, revision: revision ?? null, lastSavedStep: lastSavedStep ?? null,
  };
}

export function flow4Api(client: TeamApiClient) {
  const published = "/api/v1/prioritization-reports";
  const base = (id: string) => `/api/v1/campaigns/${encodeURIComponent(id)}/prioritization-report`;
  const read = <T>(path: string, signal?: AbortSignal) =>
    signal ? client.request<T>(path, { signal }) : client.request<T>(path);

  async function write(viewed: Report, action: "draft" | "publish", step?: Step) {
    const { campaignId, revision, sourceVersion, seed, randomRunIds } = viewed;
    check(!viewed.blockedReason && viewed.status !== "published" && randomRunIds.length > 0 &&
      randomRunIds.length === viewed.random.rows.length && randomRunIds.every((id, i) => id === viewed.random.rows[i].id));
    const saved = readReport(await client.request<ReportResponse>(`${base(campaignId)}/${action}`, {
      method: action === "draft" ? "PUT" : "POST",
      body: JSON.stringify({ step, revision, sourceVersion, seed, randomRunIds }),
    }));
    check(saved.campaignId === campaignId && (!viewed.reportId || saved.reportId === viewed.reportId) &&
      saved.revision != null && saved.revision > (revision ?? 0) &&
      (action === "draft" ? saved.status === "draft" && saved.lastSavedStep === step : saved.status === "published") &&
      !saved.sourceChanged && saved.sourceVersion === sourceVersion && saved.seed === seed &&
      saved.randomRunIds.length === randomRunIds.length && randomRunIds.every((id, i) => id === saved.randomRunIds[i]));
    return saved;
  }

  return {
    async list({ search, sort, page, pageSize }: ListQuery, signal?: AbortSignal): Promise<PublishedPage> {
      const query = new URLSearchParams({ search: search.trim(), sort, page: String(page), pageSize: String(pageSize) });
      const data = await read<PublishedPageResponse>(`${published}?${query}`, signal);
      check(Array.isArray(data?.items) && data.page === page && data.pageSize === pageSize &&
        count(data.totalCount) && data.items.length <= Math.min(pageSize, data.totalCount));
      const items = data.items.map(item => {
        check(hasCampaign(item) && text(item.reportId) && date(item.publishedAt));
        return { ...item, proposedApfd: apfd(item.proposedApfd), randomApfd: apfd(item.randomApfd) };
      });
      check(new Set(items.map(item => item.reportId)).size === items.length);
      return { items, page, pageSize, totalCount: data.totalCount };
    },
    async get(reportId: string, signal?: AbortSignal) {
      const result = readReport(await read<ReportResponse>(`${published}/${encodeURIComponent(reportId)}`, signal));
      check(result.status === "published" && result.reportId === reportId);
      return result;
    },
    async open(campaignId: string, signal?: AbortSignal) {
      const result = readReport(await read<ReportResponse>(base(campaignId), signal));
      check(result.campaignId === campaignId);
      return result;
    },
    save: (report: Report, step: Step) => write(report, "draft", step),
    publish: (report: Report) => write(report, "publish"),
  };
}
