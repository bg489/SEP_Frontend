import { teamObject, type TeamObject } from "./teamContracts";
import type { OracleConfig } from "./teamOperations";
import type { PlaybackRisk, PreviewRules } from "./scenarioPreviewRisk";
import type { freezingTimerAt } from "./scenarioDrivingChecks";

export interface OracleFrame {
  violations: readonly PlaybackRisk[];
  freezing?: ReturnType<typeof freezingTimerAt>;
}

/** Only the Oracle panel needs to refresh while the 2D stop timer is running. */
export function createOraclePlayback() {
  let frame: OracleFrame = { violations: [] };
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => frame,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    update(next: OracleFrame) {
      frame = next;
      listeners.forEach(listener => listener());
    },
  };
}

/** Record the preview version as editor metadata. The execution schema rejects
 * Oracle IDs, and campaigns resolve their own Oracle independently. */
export function normalizeScenarioOracle(content: TeamObject, latestId?: string): TeamObject {
  const execution = teamObject(content.execution);
  const extensions = teamObject(content.extensions);
  if (!("oracle_config_id" in execution) && extensions.oracle_config_id === latestId) return content;

  const next = { ...content };
  if ("oracle_config_id" in execution) {
    const { oracle_config_id: _legacy, ...rest } = execution;
    next.execution = rest;
  }
  if (latestId) {
    next.extensions = { ...extensions, oracle_config_id: latestId };
  } else if ("oracle_config_id" in extensions) {
    const { oracle_config_id: _stale, ...rest } = extensions;
    if (Object.keys(rest).length) next.extensions = rest;
    else delete next.extensions;
  }
  return next;
}

export function isOracleCheckEnabled(config: OracleConfig, check: string) {
  if (Array.isArray(config.disabledChecks)) return !config.disabledChecks.includes(check);
  return config.enabledChecks?.includes(check) ?? true;
}

export function scenarioOracle(configs: readonly OracleConfig[]) {
  // Scenario previews follow the highest version, independent of the campaign default.
  const latest = configs.reduce<OracleConfig | undefined>((best, config) =>
    !best || config.version > best.version ? config : best, undefined);
  const threshold = latest?.ttcThresholdS;
  const known = threshold != null && Number.isFinite(threshold) && threshold > 0;
  const still = latest?.freezingMaxStillS;
  const goal = latest?.routeGoalToleranceM;
  const rules: PreviewRules = {
    collision: !latest || isOracleCheckEnabled(latest, "collision"),
    laneInvasion: !latest || isOracleCheckEnabled(latest, "lane_invasion"),
    ttc: !latest || isOracleCheckEnabled(latest, "ttc"),
    redLight: !latest || isOracleCheckEnabled(latest, "red_light"),
    routeIncomplete: !latest || isOracleCheckEnabled(latest, "route_incomplete"),
    freezing: !latest || isOracleCheckEnabled(latest, "freezing"),
    freezingMaxStillS: still != null && Number.isFinite(still) && still > 0 ? still : 10,
    routeGoalToleranceM: goal != null && Number.isFinite(goal) && goal >= 0 ? goal : 5,
    // Same fallback as 108_flow3_oracle.sql. Only used for the 2D estimate.
    ttcThresholdS: known ? threshold : 2, estimated: !known,
  };
  return { latest, rules };
}
