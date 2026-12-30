import { describe, expect, it } from "vitest";
import { demoResults } from "../data/flow4Demo";
import { loadReports, saveReport, startReport, steps } from "../services/flow4Workspace";

describe("Flow 4 demo storage", () => {
  const [first, second] = demoResults;

  it.each(steps)("restores %s independently by account and Test Result", step => {
    const draft = { ...startReport(first), step };
    saveReport("a", draft);
    saveReport("a", startReport(second));
    expect(loadReports("a").get(first.id)).toEqual(draft);
    expect(loadReports("a").get(second.id)?.step).toBe("proposed");
    expect(loadReports("b").has(first.id)).toBe(false);
  });

  it("prevents a stale draft overwriting the published snapshot", () => {
    const draft = startReport(first);
    const published = { ...draft, step: "curve" as const, publishedAt: new Date().toISOString() };
    expect(saveReport("a", published)).toBe(true);
    expect(saveReport("a", draft)).toBe(false);
    expect(loadReports("a").get(first.id)).toEqual(published);
  });

  it("lets a fresh save replace a broken record", () => {
    const draft = startReport(first);
    saveReport("a", draft);
    localStorage.setItem(localStorage.key(0)!, "{");
    expect(loadReports("a").has(first.id)).toBe(false);
    expect(saveReport("a", draft)).toBe(true);
    expect(loadReports("a").get(first.id)).toEqual(draft);
  });
});
