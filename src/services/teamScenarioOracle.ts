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

/** Match campaign creation. Older servers do not return an active flag. */
export function activeOracle(configs: readonly OracleConfig[]) {
  return configs.find(config => config.isActive) ?? configs.reduce<OracleConfig | undefined>(
    (best, config) => !best || config.version > best.version ? config : best, undefined);
}

export function hasPreviewConfig(config?: OracleConfig): config is OracleConfig {
  return !!config?.id && (Array.isArray(config.disabledChecks) || Array.isArray(config.enabledChecks)) &&
    [config.freezingMaxStillS, config.ttcThresholdS, config.routeGoalToleranceM]
      .every(value => Number.isFinite(value) && value > 0);
}

export function scenarioOracle(configs: readonly OracleConfig[]) {
  const selected = activeOracle(configs);
  const latest = hasPreviewConfig(selected) ? selected : undefined;
  const enabled = (check: string) => !!latest && isOracleCheckEnabled(latest, check);
  // Empty or invalid responses must never enable a check, even during loading.
  const rules: PreviewRules = {
    collision: enabled("collision"),
    laneInvasion: enabled("lane_invasion"),
    ttc: enabled("ttc"),
    redLight: enabled("red_light"),
    routeIncomplete: enabled("route_incomplete"),
    freezing: enabled("freezing"),
    freezingMaxStillS: latest?.freezingMaxStillS ?? 0,
    routeGoalToleranceM: latest?.routeGoalToleranceM ?? 0,
    ttcThresholdS: latest?.ttcThresholdS ?? 0,
  };
  return { latest, rules };
}
