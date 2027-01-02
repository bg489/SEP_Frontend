import { describe, expect, it, vi } from "vitest";
import { activateVersion, confirmedVersion, createVersion, enabledCount, isDisabled, newDraft, ruleIds } from "../services/flow5Oracles";
import type { AdminOracle } from "../services/teamAdministration";

const draft = { ...newDraft(), name: "  Town driving  " };
const active: AdminOracle = {
  ...draft, name: "Default", version: 2, id: "v2", isActive: true, createdAt: "2026-12-30T08:00:00Z",
  description: null, ttcThresholdS: 2.5, speedingToleranceKmh: 0, speedingMinDurationS: 4,
  disabledChecks: ["speeding", "sync_missed", "collision"],
};
const saved: AdminOracle = {
  ...active, name: "Town driving", id: "v3", version: 3, isActive: false, ttcThresholdS: 1.5,
  disabledChecks: ["sync_missed", "speeding"],
};
const client = () => ({ request: vi.fn(), download: vi.fn() });

describe("Flow 5 Oracle configuration", () => {
  it("counts only the five visible rules, supporting both API switch formats", () => {
    expect(enabledCount(active)).toBe(4);
    expect(enabledCount(newDraft())).toBe(5);
    expect(enabledCount(saved)).toBe(5);
    expect(enabledCount({ ...saved, disabledChecks: ["ttc"] })).toBe(5);
    const older = { ...active, disabledChecks: undefined, enabledChecks: ["ttc", "speeding"] };
    expect(enabledCount(older)).toBe(0);
    expect(isDisabled(older, "freezing")).toBe(true);
    expect(isDisabled(older, "ttc")).toBe(false);
  });

  it("creates only a new version, with the active hidden thresholds and disabled checks", async () => {
    const api = client();
    const settings = { ...newDraft(), name: "Night traffic" };
    settings.disabledChecks.push("red_light");
    const response = { ...saved, name: settings.name, disabledChecks: ["sync_missed", "speeding", "red_light"] };
    api.request.mockResolvedValue(response);
    const version = await createVersion(api, settings, active);
    expect(version).toBe(response);
    expect(api.request).toHaveBeenCalledTimes(1);
    const [url, init] = api.request.mock.calls[0];
    expect(url).toBe("/api/v1/admin/oracle-configs");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({
      name: "Night traffic", description: null, disabledChecks: ["red_light", "speeding", "sync_missed"],
      ttcThresholdS: 1.5, routeGoalToleranceM: 15, freezingMaxStillS: 20, speedingToleranceKmh: 0, speedingMinDurationS: 4,
    });
    expect(confirmedVersion(version, settings, active)).toBe(true);
    expect(settings.disabledChecks).toEqual(["red_light"]);
  });

  it("turns off speeding and sync_missed even when the active version enabled them", async () => {
    const api = client();
    await createVersion(api, draft, { ...active, disabledChecks: ["future_rule"] });
    expect(JSON.parse(api.request.mock.calls[0][1].body).disabledChecks).toEqual(["speeding", "sync_missed", "future_rule"]);
    await createVersion(api, draft, { ...active, disabledChecks: undefined, enabledChecks: ["speeding"] });
    expect(JSON.parse(api.request.mock.calls[1][1].body).disabledChecks).toEqual(["speeding", "sync_missed"]);
    expect(confirmedVersion({ ...saved, disabledChecks: undefined, enabledChecks: [...ruleIds, "ttc"] }, draft, active)).toBe(true);
  });

  it("enables TTC at 1.5 seconds with Collision even if the previous version disabled it", async () => {
    const api = client();
    const previous = { ...active, disabledChecks: ["ttc", "future_rule"] };
    const staleDraft = { ...draft, ttcThresholdS: 4 };
    await createVersion(api, staleDraft, previous);
    expect(JSON.parse(api.request.mock.calls[0][1].body)).toMatchObject({
      ttcThresholdS: 1.5, disabledChecks: ["speeding", "sync_missed", "future_rule"],
    });
    expect(previous.disabledChecks).toEqual(["ttc", "future_rule"]);
    expect(confirmedVersion({ ...saved, disabledChecks: ["speeding", "sync_missed", "ttc"] }, draft, active)).toBe(false);
    expect(confirmedVersion({ ...saved, disabledChecks: undefined, enabledChecks: ruleIds }, draft, active)).toBe(false);
    expect(confirmedVersion({ ...saved, ttcThresholdS: 4 }, staleDraft, active)).toBe(false);
  });

  it("follows the Collision switch for hidden TTC without changing saved versions", async () => {
    const api = client();
    const settings = { ...newDraft(), name: saved.name };
    settings.disabledChecks.push("collision");
    expect(isDisabled(settings, "ttc")).toBe(true);
    expect(isDisabled(active, "ttc")).toBe(false);
    await createVersion(api, settings, active);
    expect(JSON.parse(api.request.mock.calls[0][1].body)).toMatchObject({
      ttcThresholdS: 1.5, disabledChecks: ["collision", "ttc", "speeding", "sync_missed"],
    });
    expect(settings.disabledChecks).toEqual(["collision"]);
    const bothOff = { ...saved, disabledChecks: ["speeding", "sync_missed", "collision", "ttc"] };
    expect(confirmedVersion(bothOff, settings, active)).toBe(true);
    expect(confirmedVersion({ ...saved, disabledChecks: active.disabledChecks }, settings, active)).toBe(false);
    const enabledChecks = ruleIds.filter(id => id !== "collision");
    expect(confirmedVersion({ ...saved, disabledChecks: undefined, enabledChecks }, settings, active)).toBe(true);
    settings.disabledChecks = [];
    expect(isDisabled(settings, "ttc")).toBe(false);
    await createVersion(api, settings, bothOff);
    expect(JSON.parse(api.request.mock.calls[1][1].body).disabledChecks).toEqual(["speeding", "sync_missed"]);
  });

  it("disables TTC for the first version with all visible switches off", async () => {
    const api = client();
    await createVersion(api, { ...draft, disabledChecks: [...ruleIds],
      routeGoalToleranceM: 100, freezingMaxStillS: 3600 });
    expect(JSON.parse(api.request.mock.calls[0][1].body)).toMatchObject({
      name: "Town driving", ttcThresholdS: 1.5, speedingToleranceKmh: 5, speedingMinDurationS: 2,
      disabledChecks: [...ruleIds, "ttc", "speeding", "sync_missed"],
    });
  });

  it.each([
    { name: "     " }, { name: "x".repeat(121) },
    { routeGoalToleranceM: -1 }, { routeGoalToleranceM: 101 },
    { freezingMaxStillS: NaN }, { freezingMaxStillS: 3601 },
  ])("rejects invalid Oracle inputs before POST %o", async changes => {
    const api = client();
    await expect(createVersion(api, { ...draft, ...changes })).rejects.toThrow();
    expect(api.request).not.toHaveBeenCalled();
  });

  it("does not confirm a missing or reused ID, changed thresholds or dropped switches", () => {
    expect(confirmedVersion(saved, draft, active)).toBe(true);
    for (const patch of [{ id: "" }, { id: active.id }, { ttcThresholdS: 2 }, { speedingMinDurationS: 1 },
      { disabledChecks: ["speeding"] }, { disabledChecks: ["sync_missed"] }, { disabledChecks: undefined }]) {
      expect(confirmedVersion({ ...saved, ...patch }, draft, active)).toBe(false);
    }
  });

  it("activates a selected version only after explicit request and checks the response ID", async () => {
    const api = client();
    api.request.mockResolvedValueOnce({ activeOracleConfigId: "v3" }).mockResolvedValueOnce({ activeOracleConfigId: "v2" });
    await activateVersion(api, saved.id);
    expect(api.request).toHaveBeenCalledWith("/api/v1/admin/oracle-configs/v3/activate", { method: "POST" });
    await expect(activateVersion(api, saved.id)).rejects.toThrow();
    await expect(activateVersion(api, "")).rejects.toThrow();
    expect(api.request).toHaveBeenCalledTimes(2);
  });
});
