import type { TeamApiClient } from "./teamContracts";
import type { TeamRun } from "./teamOperations";

export interface ComparisonCampaign {
  id: string;
  code: string;
  name: string;
  oracleConfigId: string;
  oracleVersion: number | null;
  oracleName: string | null;
}

export interface VerdictRates {
  pass: number;
  fail: number;
  error: number;
  pending: number;
  total: number;
  passRate: number | null;
  failRate: number | null;
  errorRate: number | null;
}

export interface ComparisonVersion {
  scenarioVersionId: string;
  scenarioCode: string;
  scenarioName: string;
  versionNumber: number;
  iteration: number;
}

export interface ViolationDelta extends ComparisonVersion {
  check: string;
  baselineRunId: string | null;
  otherRunId: string | null;
}

export interface IncomparableCase {
  scenarioVersionId: string | null;
  scenarioCode: string | null;
  scenarioName: string | null;
  versionNumber: number | null;
  iteration: number | null;
  reason: string;
  detail: string;
}

export interface CampaignComparison {
  baseline: ComparisonCampaign;
  other: ComparisonCampaign;
  baselineRates: VerdictRates;
  otherRates: VerdictRates;
  commonVersions: ComparisonVersion[];
  newViolations: ViolationDelta[];
  fixedViolations: ViolationDelta[];
  incomparable: IncomparableCase[];
  warnings: string[];
}

export function campaignComparisonApi(client: TeamApiClient) {
  const id = encodeURIComponent;
  return {
    compare: (baselineId: string, otherId: string) =>
      client.request<CampaignComparison>(`/api/v1/campaigns/${id(baselineId)}/compare/${id(otherId)}`),
    requestRerun: (campaignId: string, runId: string, reason: string) =>
      client.request<TeamRun>(`/api/v1/campaigns/${id(campaignId)}/runs/${id(runId)}/rerun-requests`, {
        method: "POST", body: JSON.stringify({ reason }),
      }),
  };
}
