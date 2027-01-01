import type { TeamApiClient } from "./teamContracts";
import type { OracleConfig, RunResult, TeamCampaign, TeamRun } from "./teamOperations";
import { isOracleCheckEnabled } from "./teamScenarioOracle";
import type { TimedFinding } from "./flow3Findings";

export const campaignStorageKey = (account: string) => "autoscenariox.flow3.campaign." + account;

export function rememberCampaign(account: string, id: string) {
  sessionStorage.setItem(campaignStorageKey(account), id);
}

export function dateLabel(value?: string) {
  if (!value || !Number.isFinite(Date.parse(value))) return "—";
  return new Date(value).toLocaleDateString("en-GB");
}

export function timeLimitLabel(seconds?: number) {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return "—";
  const whole = Math.round(seconds);
  return String(Math.floor(whole / 60)).padStart(2, "0") + " m " + String(whole % 60).padStart(2, "0") + " s";
}

export function failureMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export interface LocalWorker {
  state: "Closed" | "Starting" | "Ready" | "Processing" | "Failed";
  campaignId?: string;
  workerId?: string;
  message?: string;
}

export async function workerRequest(client: TeamApiClient, campaignId: string, action?: "start" | "stop") {
  const path = "/api/v1/flow3/worker";
  const data = await client.request<LocalWorker>(
    path + (action ? "/" + action : "?campaignId=" + encodeURIComponent(campaignId)),
    action ? { method: "POST", body: JSON.stringify({ campaignId }) } : { cache: "no-store" },
  );
  if (!data?.state) throw new Error("Local worker service unavailable.");
  return data;
}

export function canStart(worker: LocalWorker | undefined, campaign: TeamCampaign) {
  return campaign.status === "Queued" && worker?.state === "Ready" && worker.campaignId === campaign.id;
}

export function currentRuns(runs: TeamRun[]) {
  return runs.filter(r => r.isCurrent !== false && r.status !== "Cancelled")
    .sort((a, b) => a.sortOrder - b.sortOrder || (a.iteration ?? 1) - (b.iteration ?? 1));
}

export function isActive(run: TeamRun) {
  return run.status === "Running" || run.status === "Claimed";
}

export function verdict(run: TeamRun) {
  if (isActive(run) || run.status === "Queued") return run.status;
  // Infrastructure failures must never be counted as a failed driving check.
  if (run.status === "Error") return "ERROR";
  return run.verdict?.toUpperCase() || (["Failed", "TimedOut"].includes(run.status) ? "ERROR" : "—");
}

export function outcomeCounts(runs: TeamRun[]) {
  const counts = { PASS: 0, FAIL: 0, ERROR: 0 };
  for (const run of runs) {
    const value = verdict(run);
    if (value === "PASS" || value === "FAIL" || value === "ERROR") counts[value]++;
  }
  return counts;
}

// A subsequent re-evaluation under another Oracle must not rewrite the campaign's report.
export function campaignEvaluation(campaign: TeamCampaign, result?: RunResult) {
  const evaluations = result?.evaluations ?? [];
  if (campaign.oracleConfigId) return evaluations.find(e => e.oracleConfigId === campaign.oracleConfigId);
  return evaluations.length === 1 ? evaluations[0] : undefined;
}

// Keep the worker's tie order. Older files store the start of a stop or speeding
// interval, so use its first over-limit sample when available.
const stopOrder = ["collision", "red_light", "lane_invasion", "speeding", "freezing", "route_incomplete"];
export function firstFailure(evaluation: RunResult["evaluations"][number] | undefined,
  oracle?: OracleConfig, measured: TimedFinding[] = []) {
  const enabled = (check: string) => !oracle || isOracleCheckEnabled(oracle, check);
  const failures = evaluation?.violations.filter(v =>
    enabled(v.check) && v.check !== "ttc" && v.check !== "sync_missed" && v.severity?.toUpperCase() !== "WARNING") ?? [];
  const candidates = failures.map(v => {
    const threshold = v.check === "freezing" ? oracle?.freezingMaxStillS
      : v.check === "speeding" ? oracle?.speedingMinDurationS : undefined;
    const detected = (v.details as { detected_at_s?: number } | null)?.detected_at_s;
    const tick = detected ?? (threshold == null ? undefined : measured.find(f => f.check === v.check)?.at);
    return { check: v.check, at: tick ?? v.t + (threshold ?? 0), after: threshold != null && tick == null };
  });
  // The table stays on the final result as the replay cursor moves. In live mode
  // only confirmed findings can be shown until the server evaluation arrives.
  if (!evaluation) {
    for (const f of measured) if (enabled(f.check) && stopOrder.includes(f.check)) candidates.push({ ...f, after: false });
  }
  return candidates.sort((a, b) => a.at - b.at || Number(a.after) - Number(b.after) ||
    stopOrder.indexOf(a.check) - stopOrder.indexOf(b.check))[0]?.check;
}

export function filteredCampaigns(items: TeamCampaign[], query: string, sort: string) {
  const needle = query.trim().toLowerCase();
  return items.filter(item => (item.name + " " + item.code).toLowerCase().includes(needle)).sort((a, b) => {
    if (sort === "az" || sort === "za") {
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }) * (sort === "az" ? 1 : -1);
    }
    return (Date.parse(b.createdAt) - Date.parse(a.createdAt)) * (sort === "oldest" ? -1 : 1);
  });
}
