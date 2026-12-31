import { describe, expect, it, vi } from "vitest";
import { saveFlow2Order } from "../services/flow2Campaigns";
import type { TeamCampaign } from "../services/teamOperations";

const draft = { id: "city", strategy: "flow2_v1", status: "Draft", scenarioVersionIds: ["b", "a", "c"] } as TeamCampaign;
const order = ["a", "c", "b"];
const saved = { ...draft, scenarioVersionIds: order };
const queued = { ...saved, status: "Queued" };
const path = "/api/v1/campaigns/city";
function transport(...responses: TeamCampaign[]) {
  const request = vi.fn();
  for (const item of responses) request.mockResolvedValueOnce(item);
  return { request, download: vi.fn() };
}

describe("Flow 2 draft lifecycle", () => {
  it("saves only the version order and never starts a run when publishing", async () => {
    const api = transport(draft, saved, queued);
    await expect(saveFlow2Order(api, draft, order, true)).resolves.toBe(queued);
    expect(api.request.mock.calls).toEqual([
      [path],
      [path, { method: "PATCH", body: JSON.stringify({ scenarioVersionIds: order }) }],
      [path + "/publish", { method: "POST", body: JSON.stringify({ expectedOrder: order }) }],
    ]);
  });
  it("can save without publishing, and publish a matching draft without a second patch", async () => {
    const api = transport(draft, saved, saved, queued);
    await expect(saveFlow2Order(api, draft, order, false)).resolves.toBe(saved);
    expect(api.request).toHaveBeenCalledTimes(2);
    await saveFlow2Order(api, saved, order, true);
    expect(api.request.mock.calls.map(([url]) => url)).toEqual([path, path, path, path + "/publish"]);
  });
  it("rejects a changed Oracle and verifies the reviewed Oracle again at publish", async () => {
    const pinned = { ...saved, oracleConfigId: "v3" };
    const api = transport({ ...saved, oracleConfigId: "v4" }, pinned, { ...queued, oracleConfigId: "v3" });
    await expect(saveFlow2Order(api, pinned, order, true)).rejects.toMatchObject({ status: 409 });
    expect(api.request).toHaveBeenCalledTimes(1);
    await saveFlow2Order(api, pinned, order, true);
    expect(JSON.parse(api.request.mock.calls[2][1].body)).toEqual({ expectedOrder: order, expectedOracleConfigId: "v3" });
  });
  it.each([queued, saved, { ...draft, strategy: "risk_first" }])("does not overwrite a stale draft (%#)", async latest => {
    const api = transport(latest);
    await expect(saveFlow2Order(api, draft, order, true)).rejects.toMatchObject({ status: 409 });
    expect(api.request).toHaveBeenCalledTimes(1);
  });
  it("stops before publish if the server saves another order", async () => {
    const api = transport(draft, draft);
    await expect(saveFlow2Order(api, draft, order, true)).rejects.toMatchObject({ status: 409 });
    expect(api.request).toHaveBeenCalledTimes(2);
  });
  it("does not save a repeated or foreign version", async () => {
    const api = transport();
    for (const invalid of [["a", "b", "a"], ["a", "b", "z"]]) {
      await expect(saveFlow2Order(api, draft, invalid, true)).rejects.toMatchObject({ status: 409 });
    }
    expect(api.request).not.toHaveBeenCalled();
  });
});
