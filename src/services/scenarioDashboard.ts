import type { Scenario } from "../types";
import { savedScenarioVersions } from "./workflowStore";
import { teamObject, teamString, type TeamScenarioHistoryEvent, type TeamScenarioRow } from "./teamContracts";
import type { TeamScenarioService } from "./teamScenarios";

export interface DashboardDraft {
  id: string;
  name: string;
  description?: string | null;
  at: number;
  ready: boolean;
  hash?: string;
}

export interface ScenarioSnapshot {
  published: Map<string, number>;
  drafts: DashboardDraft[];
  incomplete: boolean;
}

// Profile.updatedAt does not track draft edits. Tags, exports and profile changes
// must not move a draft into a different period or invalidate a successful check.
function draftEvent(event: TeamScenarioHistoryEvent, id: string) {
  if (event.entityType === "DRAFT") return ["CREATE", "UPDATE_DRAFT", "VALIDATE", "DISCARD_DRAFT"].includes(event.action);
  if (event.entityType === "IMPORT") return event.action === "IMPORT";
  if (event.entityType === "VERSION") return event.action === "PUBLISH";
  return event.entityType === "SCENARIO" && event.entityId === id && ["CREATE", "CLONE"].includes(event.action);
}

async function latestDraftEvent(service: TeamScenarioService, id: string, signal: AbortSignal) {
  for (let page = 1; ; page++) {
    signal.throwIfAborted();
    const history = await service.history(id, page, 4);
    const event = history.items.find(item => draftEvent(item, id));
    if (event || !history.items.length || page >= history.totalPages) return event;
  }
}

async function draftState(service: TeamScenarioService, row: TeamScenarioRow, signal: AbortSignal): Promise<DashboardDraft> {
  const { id, name, description } = row;
  const event = await latestDraftEvent(service, id, signal);
  signal.throwIfAborted();
  if (!event || event.action === "PUBLISH" || event.action === "DISCARD_DRAFT") {
    // Legacy drafts have no audit trail. A report ID alone can also mean failed validation.
    const draft = await service.draft(id);
    return { id, name, description, at: Date.parse(draft.updatedAt), ready: false };
  }
  const details = teamObject(event.details);
  const hash = teamString(details.content_hash);
  let ready = (event.action === "VALIDATE" && details.is_valid === true)
    || event.action === "IMPORT" || (event.action === "CREATE" && details.origin_type === "variant");
  if (ready && row.latestVersionNumber > 0) {
    ready = !!hash && !(await service.versions(id)).some(version => version.contentHash === hash);
  }
  return { id, name, description, at: Date.parse(event.at), ready, hash };
}

async function activeDrafts(service: TeamScenarioService, signal: AbortSignal) {
  const rows = new Map<string, TeamScenarioRow>();
  for (let page = 1; ; page++) {
    signal.throwIfAborted();
    const result = await service.search({ status: "ACTIVE", hasDraft: true, pageSize: 100, page });
    for (const item of result.items) if (item.hasDraft && item.status === "ACTIVE") rows.set(item.id, item);
    if (!result.items.length || page >= result.totalPages) break;
  }
  const drafts: DashboardDraft[] = [];
  const pending = rows.values();
  // History is per scenario. Limit concurrency and never POST validation on page load.
  async function readNext() {
    for (const item of pending) {
      signal.throwIfAborted();
      try {
        const draft = await draftState(service, item, signal);
        if (Number.isFinite(draft.at)) drafts.push(draft);
      } catch {
        signal.throwIfAborted();
        // Keep other drafts usable and mark the result incomplete below.
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, rows.size) }, readNext));
  drafts.sort((a, b) => b.at - a.at || a.name.localeCompare(b.name));
  return { drafts, incomplete: drafts.length !== rows.size };
}

export async function loadScenarioSnapshot(service: TeamScenarioService, signal: AbortSignal): Promise<ScenarioSnapshot> {
  const [versions, draftResult] = await Promise.all([service.allReady(), activeDrafts(service, signal)]);
  const published = new Map<string, number>();
  for (const version of versions) {
    const at = Date.parse(version.publishedAt);
    if (at > (published.get(version.scenarioId) ?? -Infinity)) published.set(version.scenarioId, at);
  }
  return { published, ...draftResult };
}

export function localScenarioSnapshot(scenarios: Scenario[]): ScenarioSnapshot {
  const history = savedScenarioVersions();
  const published = new Map<string, number>();
  const drafts: DashboardDraft[] = [];
  for (const item of scenarios) {
    if (item.status === "Archived") continue;
    const version = history[item.id]?.find(record => record.version === item.version);
    const at = Date.parse(version?.savedAt ?? "");
    if (!Number.isFinite(at)) continue;
    if (item.status === "Active" || item.status === "Approved") published.set(item.id, at);
    if (item.status === "Draft") drafts.push({ id: item.id, name: item.name, at, ready: false });
  }
  return { published, drafts, incomplete: false };
}

export function selectPeriod(data: ScenarioSnapshot, from: string, to: string) {
  const start = new Date(from + "T00:00:00").getTime();
  const end = new Date(to + "T00:00:00");
  end.setDate(end.getDate() + 1);
  const inRange = (at: number) => at >= start && at < end.getTime();
  const drafts = data.drafts.filter(item => inRange(item.at));
  return {
    published: [...data.published.values()].filter(inRange),
    drafts: drafts.map(item => item.at),
    ready: drafts.filter(item => item.ready),
  };
}
