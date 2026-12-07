import type { TeamApiClient } from "./teamContracts";
import type { OracleConfig, RunResult, TeamCampaign } from "./teamOperations";

export interface FailureArtifactEvent {
  t: number;
  type: string;
  other_actor?: { id?: string | number | null; type?: string | null } | null;
  actor_ref?: string | null;
  actor_id?: number | string | null;
  event_id?: string | null;
  action?: string | null;
}

export interface FailureEvidenceWindow {
  runId: string;
  header: { fixed_delta_seconds?: number } | null;
  events: FailureArtifactEvent[];
  eventsTruncated: boolean;
  missing: string[];
}

export interface DetectionPoint {
  testsRun: number;
  faultsFound: number;
  fraction: number;
}
export interface OrderEffectiveness {
  label: string;
  apfd: number | null;
  apfdc: number | null;
  curve: DetectionPoint[];
}
export interface FailureEffectiveness {
  proposed: OrderEffectiveness;
  reverseBaseline: OrderEffectiveness;
  randomBaseline: OrderEffectiveness;
  apfdGainVsReverse: number | null;
}
export interface RunFeature {
  runId: string;
  sortOrder: number;
  scenarioCode: string;
  scenarioName: string;
  verdict: string;
  outcome: string | null;
  durationS: number | null;
  hasVideo: boolean;
  failingChecks: string[];
  warningChecks: string[];
}
export interface FaultGroup {
  rootScenarioId: string;
  rootScenarioCode: string;
  rootScenarioName: string;
  check: string;
  runIds: string[];
  firstDetectedRunId: string;
  firstT: number;
  explanation: string | null;
  report: string | null;
  needsAdditionalVerification: boolean;
  status: string;
  similarRunIds: string[];
  faultId?: string | null;
  classification?: string | null;
  classificationNote?: string | null;
  classifiedBy?: string | null;
  classifiedAt?: string | null;
}
export interface PriorRunMatch {
  runId: string;
  score: number;
  finishedAt: string | null;
  eventTimes: number[];
  evidenceUrl: string;
  videoUrl: string | null;
}
export interface PriorRunsResponse {
  faultId: string;
  check: string;
  limit: number;
  runs: PriorRunMatch[];
}
export interface FailureAnalysis {
  analysisId: string;
  campaignId: string;
  campaignCode: string;
  campaignName: string;
  step: string;
  runsJudged: number;
  passCount: number;
  failCount: number;
  errorExcluded: number;
  pendingCount: number;
  summary: string;
  reviewNote: string | null;
  features: RunFeature[];
  faults: FaultGroup[];
  effectiveness: FailureEffectiveness | null;
}
export type FailureReviewDecision = "needs_more" | "complete";
export type FailureAnalysisAction = "group" | "verify" | "similar" | "explainability" | "return-to-flow3" | "generate" | "review" | "evaluation";

/** Mirror the backend transition gates; the server remains authoritative. */
export function failureActionAllowed(action: FailureAnalysisAction, step: string | null | undefined): boolean {
  if (action === "group") return true;
  if (action === "verify") return step === "grouped";
  if (action === "similar") return step === "verified";
  if (action === "explainability") return step === "similar_found";
  if (action === "return-to-flow3") return step === "unexplained";
  if (action === "generate") return step === "explainable";
  if (action === "review") return step === "report_draft" || step === "needs_more";
  return action === "evaluation" && step === "evaluated";
}

/** Every request retains the injected, authenticated Redux Saga transport. */
export function failureAnalysisApi(client: TeamApiClient) {
  const segment = encodeURIComponent;
  const base = (campaignId: string) => `/api/v1/campaigns/${segment(campaignId)}/failure-analysis`;
  const faultPath = (campaignId: string, faultId: string) => `${base(campaignId)}/faults/${segment(faultId)}`;
  const post = (campaignId: string, suffix = "") => client.request<FailureAnalysis>(`${base(campaignId)}${suffix}`, { method: "POST" });
  return {
    campaigns: () => client.request<TeamCampaign[]>("/api/v1/campaigns"),
    get: (campaignId: string) => client.request<FailureAnalysis>(base(campaignId)),
    group: (campaignId: string) => post(campaignId),
    verify: (campaignId: string) => post(campaignId, "/verify"),
    similar: (campaignId: string) => post(campaignId, "/similar"),
    explainability: (campaignId: string) => post(campaignId, "/explainability"),
    returnToFlow3: (campaignId: string) => post(campaignId, "/return-to-flow3"),
    generate: (campaignId: string) => post(campaignId, "/generate"),
    classify: (campaignId: string, faultId: string, classification: string, note: string | null) =>
      client.request<FailureAnalysis>(faultPath(campaignId, faultId), {
        method: "PATCH", body: JSON.stringify({ classification, note }),
      }),
    priorRuns: (campaignId: string, faultId: string, limit = 10) =>
      client.request<PriorRunsResponse>(`${faultPath(campaignId, faultId)}/prior-runs?limit=${limit}`),
    review: (campaignId: string, decision: FailureReviewDecision, note?: string | null) => client.request<FailureAnalysis>(`${base(campaignId)}/review`, {
      method: "POST", body: JSON.stringify({ decision, note: note ?? null }),
    }),
    evaluation: (campaignId: string) => client.request<FailureEffectiveness>(`${base(campaignId)}/evaluation`),
    download: (campaignId: string, fileName = `failure-analysis-${campaignId}.json`) => client.download(base(campaignId), fileName),
    runResult: (runId: string) => client.request<RunResult>(`/api/v1/runs/${segment(runId)}/result`),
    oracleConfigs: () => client.request<OracleConfig[]>("/api/v1/oracle-configs"),
    evidenceWindow: (runId: string, timeS: number) => {
      const query = new URLSearchParams({ from: String(Math.max(0, timeS - 2)), to: String(timeS + 2), maxSamples: "1" });
      return client.request<FailureEvidenceWindow>(`/api/v1/runs/${segment(runId)}/artifacts?${query}`);
    },
    downloadRun: (runId: string) => client.download(`/api/v1/runs/${segment(runId)}/result`, `oracle-${runId}.json`),
    downloadVideo: (runId: string) => client.download(`/api/v1/runs/${segment(runId)}/video`, `carla-${runId}.mp4`),
    video: (runId: string) => client.media ? client.media(`/api/v1/runs/${segment(runId)}/video`) : Promise.reject(new Error("Authenticated video preview is unavailable.")),
    supportsVideo: Boolean(client.media),
  };
}
