import { teamObject, type TeamObject } from "./teamContracts";

export const minScenarioTimeout = 10;
export const maxScenarioTimeout = 3600;
export const timeUnits = { seconds: 1, minutes: 60 } as const;
export type TimeUnit = keyof typeof timeUnits;

export function isScenarioTimeout(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value)
    && value >= minScenarioTimeout && value <= maxScenarioTimeout;
}

export function scenarioTimeHasError(content: TeamObject) {
  const value = teamObject(content.execution).timeout_s;
  return value !== undefined && !isScenarioTimeout(value);
}

export function toScenarioSeconds(text: string, unit: TimeUnit) {
  const normalized = text.trim();
  if (!/^(?:\d+(?:[.,]\d*)?|[.,]\d+)$/.test(normalized)) return NaN;
  return Number(normalized.replace(",", ".")) * timeUnits[unit];
}

export function displayScenarioTime(value: number, unit: TimeUnit) {
  return String(Number((value / timeUnits[unit]).toPrecision(12)));
}
