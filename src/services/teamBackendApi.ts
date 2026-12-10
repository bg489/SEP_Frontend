import type { AutoScenarioApi, CarlaIntegrationConfig, OverviewData } from "../types";
import { mockApi } from "./mockApi";
import { TeamApiError, downloadTeamArtifact, readTeamMedia, refreshTeamSession, requestTeamApi, teamClient } from "./teamClient";
import { isTeamDevAuth } from "./authConfig";
import { TeamScenarioService, teamScenarioFromReady } from "./teamScenarios";
import { campaignToUi, operationsApi, runToUi } from "./teamOperations";

const scenarios = new TeamScenarioService(teamClient);
const operations = operationsApi(teamClient);

async function overviewScenarios() {
  try {
    const page = await scenarios.search({ pageSize: 5, status: "ACTIVE" });
    return { totalCount: page.totalCount, items: page.items.map(row => ({
      id: row.id, name: row.name, category: row.category,
      map: row.mapName ?? "", weather: row.weatherPreset ?? "",
      version: row.latestVersionNumber > 0 ? `v${row.latestVersionNumber}` : "Draft",
      status: row.latestVersionStatus === "READY" ? "Active" as const : "Draft" as const,
    })) };
  } catch (error) {
    if (!(error instanceof TeamApiError) || error.status !== 403) throw error;
    const page = await scenarios.ready({ pageSize: 5 });
    return { totalCount: page.totalCount, items: page.items.map(teamScenarioFromReady) };
  }
}

async function allUiScenarios(filters: Parameters<AutoScenarioApi["listScenarios"]>[0] = {}) {
  try { return await scenarios.listScenarios(filters); }
  catch (error) {
    // Non-authoring roles can consume published READY versions. A permission
    // response is the only fallback; connection/server errors remain visible.
    if (!(error instanceof TeamApiError) || error.status !== 403) throw error;
    const items = (await scenarios.allReady()).map(teamScenarioFromReady);
    const query = filters.query?.toLowerCase();
    return items.filter(item => (!query || `${item.name} ${item.id} ${item.map}`.toLowerCase().includes(query)) &&
      (!filters.status || filters.status === "All statuses" || filters.status === item.status || filters.status === "Approved"));
  }
}

/** Explicit capability split. Unsupported modules use local mocks; live methods
 * never replace API failures with successful mock responses. */
export const teamBackendApi: AutoScenarioApi = {
  ...mockApi,
  backendRequest: requestTeamApi,
  backendDownload: downloadTeamArtifact,
  backendMedia: readTeamMedia,
  async backendRefreshSession() {
    if (isTeamDevAuth) throw new Error("The Dev sign-in does not use a refresh token.");
    await refreshTeamSession();
  },
  listScenarios: allUiScenarios,
  createScenario: input => scenarios.createScenario(input),
  persistImportedScenario: (scenario, content) => scenarios.persistImportedScenario(scenario, content),
  updateScenario: (id, changes) => scenarios.updateScenario(id, changes),
  cloneScenario: id => scenarios.cloneScenario(id),
  updateScenarioStatus: (id, status, note) => scenarios.updateScenarioStatus(id, status, note),
  listScenarioVersions: id => scenarios.listScenarioVersions(id),
  async updateScenarioMetrics() { throw new Error("Scenario metrics are computed by the team backend from run results."); },
  async listCampaigns() { return (await operations.listCampaigns()).map(campaignToUi); },
  async createCampaign(input) {
    const ready = await scenarios.allReady();
    const scenarioVersionIds = input.scenarioIds.map(id => {
      const version = ready.find(item => item.scenarioId === id || item.scenarioVersionId === id);
      if (!version) throw new Error(`Scenario ${id} has no READY version. Publish a valid version first.`);
      return version.scenarioVersionId;
    });
    return campaignToUi(await operations.createCampaign({
      name: input.name, description: input.description, strategy: input.strategy,
      scenarioVersionIds, sutType: input.agent === "Autopilot" ? "autopilot" : "behavior_agent",
      sutBehavior: "normal", sutCarlaVersion: "0.9.16",
      iterations: input.repetitions, baseSeed: input.randomSeed,
    }));
  },
  async updateCampaign(id, changes) {
    const { name, description, strategy, repetitions: iterations, randomSeed: baseSeed } = changes;
    const allowed = { name, description, strategy, iterations, baseSeed };
    if (Object.values(allowed).every(value => value === undefined)) throw new Error("Campaign status and metrics are owned by the backend. Use Start run to execute a campaign.");
    return campaignToUi(await operations.updateCampaign(id, allowed));
  },
  async getCampaignRanking() { return null; },
  async saveCampaignRanking() { throw new Error("Use the live prioritization workspace to rank and save campaign version order."); },
  // The former global mock cluster model has confidence/labels that the backend
  // does not return. Live analysis pages load the actual campaign-scoped DTO
  // through failureAnalysisApi instead of inventing those legacy fields.
  async listFailures() { return []; },
  async addFailureCluster() { throw new Error("Failure groups are produced by the backend. Open Failure insights and group the campaign results."); },
  async confirmFailureCluster() { throw new Error("Use the backend report review workflow in Review queue to record a review decision."); },
  async listRuns() {
    const all = await operations.listCampaigns();
    return (await Promise.all(all.filter(item => item.runCount > 0).map(item => operations.listRuns(item.id)))).flat().map(runToUi);
  },
  async queueCampaignRuns(id, _scenarioIds, retryOf) {
    if (retryOf) throw new Error("Open the execution workspace to rerun a selected attempt or the entire campaign. Rerun preserves previous evidence.");
    await operations.startCampaign(id);
    return (await operations.listRuns(id)).map(runToUi);
  },
  async cancelCampaignRuns(id) {
    await operations.cancelCampaign(id);
    return (await operations.listRuns(id)).filter(run => run.status === "Cancelled" && run.isCurrent !== false).map(runToUi);
  },
  async downloadRunArtifact(runId, fileName) {
    const path = `/api/v1/runs/${encodeURIComponent(runId)}`;
    if (/\.mp4$/i.test(fileName)) return downloadTeamArtifact(`${path}/video`, fileName);
    if (fileName !== "oracle-result.json") throw new Error("This backend provides oracle-result.json and recorded run video.");
    const result = await requestTeamApi(`${path}/result`);
    const url = URL.createObjectURL(new Blob([JSON.stringify(result, null, 2)], { type: "application/json" }));
    const link = document.createElement("a"); link.href = url; link.download = `${runId}-oracle-result.json`; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
  async getCarlaIntegration(): Promise<CarlaIntegrationConfig> {
    return { ...await mockApi.getCarlaIntegration(), active: false, validated: false, connectionStatus: "Not tested" };
  },
  saveCarlaIntegration: config => mockApi.saveCarlaIntegration({ ...config, active: false, validated: false, connectionStatus: "Not tested" }),
  async testCarlaIntegration() { throw new Error("The team backend does not expose a CARLA connection or worker-management API. Start its existing worker manually and inspect real run results."); },
  async listWorkers() {
    const items = await requestTeamApi<import("./teamAdministration").ManagedWorker[]>("/api/v1/workers");
    return items.map(item => ({ id: item.id, name: item.name, host: item.host, port: item.rpcPort, carlaVersion: item.carlaVersion, scenarioRunnerVersion: "Direct Python API", status: item.health === "Offline" || !item.enabled ? "Offline" as const : item.activeRuns > 0 ? "Busy" as const : "Online" as const, capacity: item.capacity, activeRuns: item.activeRuns, lastHeartbeat: item.lastHeartbeatAt ?? "" }));
  },
  saveWorkers: workers => mockApi.saveWorkers(workers),
  async getOverview(): Promise<OverviewData> {
    const [all, scenarioPage] = await Promise.all([operations.listCampaigns(), overviewScenarios()]);
    const runs = (await Promise.all(all.filter(item => item.runCount > 0).map(item => operations.listRuns(item.id)))).flat();
    const terminal = runs.filter(item => item.verdict);
    const days = Array.from({ length: 7 }, (_, index) => { const date = new Date(); date.setDate(date.getDate() - 6 + index); return date; });
    const dayKey = (date: Date) => `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
    return { totalScenarios: scenarioPage.totalCount, activeCampaigns: all.filter(item => item.status === "Running").length,
      passRate: terminal.length ? Math.round(terminal.filter(item => item.verdict === "PASS").length / terminal.length * 1000) / 10 : 0,
      failureClusters: 0, weeklyRuns: days.map(date => runs.filter(run => run.finishedAt && dayKey(new Date(run.finishedAt)) === dayKey(date)).length),
      weeklyLabels: days.map(date => date.toLocaleDateString(undefined, { weekday: "short" })),
      recentActivity: all.slice(0, 5).map(item => ({ id: item.id, title: item.name, detail: `${item.code} · ${item.status} · ${item.runCount} runs`, time: item.createdAt, type: "info" })),
      preview: { campaigns: all.map(campaignToUi), scenarios: scenarioPage.items },
    };
  },
};
