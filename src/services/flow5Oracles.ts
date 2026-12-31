import { administrationApi, type AdminOracle, type OracleInput } from "./teamAdministration";
import type { TeamApiClient } from "./teamContracts";
import { isOracleCheckEnabled } from "./teamScenarioOracle";

export const ruleIds = ["collision", "lane_invasion", "red_light", "route_incomplete", "freezing"] as const;
const managedChecks = [...ruleIds, "ttc"];
export type RuleId = typeof ruleIds[number];
export type ThresholdRule = "ttc" | "route_incomplete" | "freezing";
export const limits: Record<ThresholdRule, number> = { ttc: 60, route_incomplete: 100, freezing: 3600 };

export type OracleDraft = {
  name: string;
  disabledChecks: RuleId[];
  ttcThresholdS: number;
  routeGoalToleranceM: number;
  freezingMaxStillS: number;
};

export function newDraft(): OracleDraft {
  return { name: "", disabledChecks: [], ttcThresholdS: 1.5, routeGoalToleranceM: 15, freezingMaxStillS: 20 };
}

export function isDisabled(value: OracleDraft | AdminOracle, rule: string): boolean {
  return "id" in value ? !isOracleCheckEnabled(value, rule) : value.disabledChecks.some(id => id === rule);
}

export function enabledCount(value: OracleDraft | AdminOracle): number {
  return ruleIds.filter(id => !isDisabled(value, id)).length;
}

const within = (value: number, max: number) => Number.isFinite(value) && value > 0 && value <= max;

// TTC is managed by Flow 5 even though it has no switch in the Admin interface.
const alwaysDisabled = ["speeding", "sync_missed"];
function disabledChecks(config: AdminOracle): readonly string[] {
  return config.disabledChecks ?? [...managedChecks, ...alwaysDisabled].filter(id => isDisabled(config, id));
}

function requestBody(draft: OracleDraft, active?: AdminOracle) {
  const inherited = active ? disabledChecks(active).filter(id => !managedChecks.includes(id)) : [];
  return {
    name: draft.name.trim(), description: null,
    ttcThresholdS: draft.ttcThresholdS, routeGoalToleranceM: draft.routeGoalToleranceM,
    freezingMaxStillS: draft.freezingMaxStillS,
    speedingToleranceKmh: active?.speedingToleranceKmh ?? 5,
    speedingMinDurationS: active?.speedingMinDurationS ?? 2,
    disabledChecks: [...new Set([...draft.disabledChecks, ...alwaysDisabled, ...inherited])],
  } satisfies OracleInput;
}

export async function createVersion(client: TeamApiClient, draft: OracleDraft, active?: AdminOracle): Promise<AdminOracle> {
  const body = requestBody(draft, active);
  if (!body.name || body.name.length > 120 || !draft.disabledChecks.every(id => ruleIds.includes(id)) ||
    !within(body.ttcThresholdS, limits.ttc) || !within(body.routeGoalToleranceM, limits.route_incomplete) ||
    !within(body.freezingMaxStillS, limits.freezing)) throw new Error("Invalid Oracle configuration.");
  return administrationApi(client).createOracle(body);
}

export function confirmedVersion(version: AdminOracle, draft: OracleDraft, active?: AdminOracle): boolean {
  if (!version?.id?.trim() || version.id === active?.id ||
      (!Array.isArray(version.disabledChecks) && !Array.isArray(version.enabledChecks))) return false;
  const expected = requestBody(draft, active);
  const actual = disabledChecks(version);
  return version.name === expected.name && version.ttcThresholdS === expected.ttcThresholdS &&
    version.routeGoalToleranceM === expected.routeGoalToleranceM && version.freezingMaxStillS === expected.freezingMaxStillS &&
    version.speedingToleranceKmh === expected.speedingToleranceKmh &&
    version.speedingMinDurationS === expected.speedingMinDurationS &&
    actual.length === expected.disabledChecks.length && expected.disabledChecks.every(id => actual.includes(id));
}

export async function activateVersion(client: TeamApiClient, id: string): Promise<void> {
  if (!id.trim()) throw new Error("Missing Oracle version ID.");
  const settings = await administrationApi(client).activateOracle(id);
  if (settings?.activeOracleConfigId !== id) throw new Error("The server did not confirm Oracle activation.");
}
