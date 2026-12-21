import { describe, expect, it, vi } from "vitest";
import { loadScenarioSnapshot, selectPeriod } from "../services/scenarioDashboard";
import type { TeamScenarioService } from "../services/teamScenarios";

const at = new Date(2026, 1, 28, 23, 59, 59, 999);
const next = new Date(at.getTime() + 1);
const stamp = at.toISOString();
const row = (id: string, latestVersionNumber = 0) => ({
  id, name: id, status: "ACTIVE", latestVersionNumber, hasDraft: true, updatedAt: next.toISOString(),
});
const event = (action: string, details = {}, entityType = "DRAFT", entityId = "a") =>
  ({ action, at: stamp, details, entityType, entityId });
const checked = event("VALIDATE", { is_valid: true, content_hash: "hash-1" });
const page = (items: unknown[], totalPages = 1) => ({ items, totalPages });

function fixture() {
  return {
    allReady: vi.fn(async () => [
      { scenarioId: "a", publishedAt: stamp }, { scenarioId: "a", publishedAt: new Date(2024, 1, 12).toISOString() },
      { scenarioId: "b", publishedAt: next.toISOString() },
    ]),
    search: vi.fn(async ({ page: p }: { page: number }) => p === 1
      ? page([row("a", 1), row("b"), row("c")], 2) : page([row("d"), row("e"), row("f")])),
    history: vi.fn(async (id: string, p: number) => {
      switch (id) {
        case "a": return p === 1
          ? page([event("CLONE", {}, "SCENARIO", "other"), event("TAG", {}, "SCENARIO")], 2)
          : page([checked], 2);
        case "b": return page([event("VALIDATE", { is_valid: false }), checked]);
        case "c": return page([event("UPDATE_DRAFT"), checked]);
        case "d": return page([event("IMPORT", { content_hash: "imported" }, "IMPORT")]);
        case "e": return page([event("CREATE", { origin_type: "variant" }, "SCENARIO", "e")]);
        default: return page([]);
      }
    }),
    versions: vi.fn(async () => [{ contentHash: "old" }]),
    draft: vi.fn(async () => ({ updatedAt: next.toISOString(), lastValidationReportId: "unknown" })),
    validate: vi.fn(), publish: vi.fn(), detail: vi.fn(),
  };
}
const snapshot = (service: ReturnType<typeof fixture>) =>
  loadScenarioSnapshot(service as unknown as TeamScenarioService, new AbortController().signal);

describe("Scenario dashboard snapshots", () => {
  it("uses the latest relevant check, excludes stale and invalid reports and never validates on read", async () => {
    const service = fixture();
    const data = await snapshot(service);
    expect(data.incomplete).toBe(false);
    expect(data.drafts.filter(d => d.ready).map(d => d.id)).toEqual(["a", "d", "e"]);
    expect(service.history).toHaveBeenCalledWith("a", 2, 4);
    expect(service.search).toHaveBeenCalledTimes(2);
    expect(service.versions).toHaveBeenCalledTimes(1);
    expect(service.draft).toHaveBeenCalledWith("f");
    expect(service.validate).not.toHaveBeenCalled();
    expect(service.publish).not.toHaveBeenCalled();
    expect(service.detail).not.toHaveBeenCalled();
  });

  it("counts each scenario once per series, using local midnights and draft dates instead of profile changes", async () => {
    const data = await snapshot(fixture());
    const period = selectPeriod(data, "2026-02-28", "2026-02-28");
    expect(period.published).toEqual([at.getTime()]);
    expect(period.drafts).toEqual(Array(5).fill(at.getTime()));
    expect(selectPeriod(data, "2026-03-01", "2026-03-01")).toMatchObject({
      drafts: [next.getTime()], published: [next.getTime()], ready: [],
    });
    expect(selectPeriod(data, "2026-02-28", "2026-03-01").drafts).toHaveLength(6);
  });

  it("keeps a duplicate in Draft but does not offer to publish it", async () => {
    const service = fixture();
    service.versions.mockResolvedValue([{ contentHash: "hash-1" }]);
    const data = await snapshot(service);
    expect(data.drafts.find(d => d.id === "a")).toMatchObject({ ready: false });
  });

  it("marks incomplete history without losing the rest of the dashboard", async () => {
    const service = fixture();
    service.history.mockRejectedValueOnce(new Error("Unavailable"));
    const data = await snapshot(service);
    expect(data.incomplete).toBe(true);
    expect(data.drafts).toHaveLength(5);
    expect(data.published.size).toBe(2);
  });
});
