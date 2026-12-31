import { demoResults } from "../data/flow4Demo";
import { compareOrders, shuffledIds, type TestResult } from "./flow4Reports";

export const steps = ["proposed", "random", "curve"] as const;
export type Step = typeof steps[number];
export type Report = {
  result: TestResult;
  randomIds: string[];
  step: Step;
  publishedAt?: string;
};

// A versioned namespace keeps these mock publications away from live CARLA data.
const storageKey = (account: string, id: string) => "autoscenariox.flow4.demo.v1." + account + "." + id;

export function startReport(result: TestResult): Report {
  // Reproduce the five-scenario example in the design, including its 1, 2, 3 random detections.
  const seed = result.id === demoResults[0].id ? 949 : 42;
  return { result, step: "proposed", randomIds: shuffledIds(result.rows, seed) };
}

function readReport(account: string, result: TestResult): Report | undefined {
  try {
    const item = localStorage.getItem(storageKey(account, result.id));
    if (!item) return;
    const saved = JSON.parse(item) as Report;
    if (saved.result?.id !== result.id || !steps.includes(saved.step) ||
      typeof saved.result.name !== "string" || typeof saved.result.code !== "string" ||
      !Array.isArray(saved.randomIds) || !Array.isArray(saved.result.rows) ||
      (saved.publishedAt != null && !Number.isFinite(Date.parse(saved.publishedAt)))) return;
    compareOrders(saved.result, saved.randomIds);
    return saved;
  } catch { /* A corrupt entry must not hide other reports or prevent a fresh save. */ }
}

export function loadReports(account: string) {
  const reports = new Map<string, Report>();
  for (const result of demoResults.slice(4)) {
    reports.set(result.id, { ...startReport(result), step: "curve",
      publishedAt: new Date(Date.parse(result.createdAt) + 86400000).toISOString() });
  }
  for (const result of demoResults.slice(0, 4)) {
    const saved = readReport(account, result);
    if (saved) reports.set(result.id, saved);
  }
  return reports;
}

export function saveReport(account: string, report: Report) {
  const key = storageKey(account, report.result.id);
  if (readReport(account, report.result)?.publishedAt) return false;
  localStorage.setItem(key, JSON.stringify(report));
  return true;
}
