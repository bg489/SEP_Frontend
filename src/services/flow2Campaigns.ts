import { getSessionGeneration } from "./authToken";
import type { TeamApiClient } from "./teamContracts";
import { operationsApi, type TeamCampaign } from "./teamOperations";
import { TeamApiError } from "./teamClient";

export const flow2Strategy = "flow2_v1";

function sameOrder(ids: string[], expected: string[]) {
  return ids.length === expected.length && ids.every((id, i) => id === expected[i]);
}

function changed(): never {
  throw new TeamApiError(409, {
    code: "CAMPAIGN_RANKING_CHANGED",
    title: "The campaign has changed. Refresh and check the order again.",
  });
}

/** Save only a permutation of the reviewed draft. Publish checks this same order against fresh history. */
export async function saveFlow2Order(client: TeamApiClient, draft: TeamCampaign, order: string[], publish: boolean) {
  const api = operationsApi(client);
  const generation = getSessionGeneration();
  const guard = (item: TeamCampaign, status: string, expected: string[]) => {
    if (getSessionGeneration() !== generation || item.id !== draft.id || item.strategy !== flow2Strategy ||
        item.status !== status || item.oracleConfigId !== draft.oracleConfigId || !sameOrder(item.scenarioVersionIds, expected)) changed();
  };
  const versions = new Set(order);
  if (!order.length || order.length !== draft.scenarioVersionIds.length || versions.size !== order.length ||
      !draft.scenarioVersionIds.every(id => versions.has(id))) changed();

  // Do not silently overwrite an order or scenario selection changed by another editor.
  const latest = await api.getCampaign(draft.id);
  guard(latest, "Draft", draft.scenarioVersionIds);
  const saved = publish && sameOrder(latest.scenarioVersionIds, order) ? latest :
    await api.updateCampaign(draft.id, { scenarioVersionIds: order });
  guard(saved, "Draft", order);
  if (!publish) return saved;

  const queued = await api.publishCampaign(draft.id, order, draft.oracleConfigId ?? undefined);
  guard(queued, "Queued", order);
  return queued;
}
