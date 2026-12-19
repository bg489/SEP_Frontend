import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useLocale } from "../localeContext";
import { useAsyncAction } from "../hooks/useAsyncAction";
import { useModalDialog } from "../hooks/useModalDialog";
import { pollWhileVisible } from "../utils/pollWhileVisible";
import type { AppPage, UserRole } from "../types";
import type { TeamApiClient, TeamCatalog, TeamMap, TeamPage } from "../services/teamContracts";
import type { CampaignUpdateInput, OracleConfig, RankResult, ReadyVersion, RunResult, TeamCampaign, TeamRun, WorkerIntegration } from "../services/teamOperations";
import { operationsApi, workerDefaults } from "../services/teamOperations";
import { TeamApiError } from "../services/teamClient";
import { Icon } from "./Icon";
import { RunArtifacts } from "./RunArtifacts";
import { RunOracleEvaluations } from "./RunOracleEvaluations";
import { RunProgressPanel } from "./RunProgressPanel";
import { RunTelemetryPanel } from "./RunTelemetryPanel";
import { RankingHistory } from "./RankingHistory";
import "./TeamOperationsWorkspace.css";

type Props = {
  client: TeamApiClient; page: AppPage; role?: UserRole;
  onNavigate?: (page: AppPage) => void;
  onChanged?: () => void | Promise<void>;
  onNotify?: (message: string) => void;
};
type Strategy = { id: string; label: string; description: string };
type CampaignForm = {
  id: string; name: string; description: string; strategy: string;
  sutType: string; sutBehavior: string; sutCarlaVersion: string; oracleConfigId: string;
  iterations: string; baseSeed: string; originalIterations: number; originalBaseSeed: number | null;
  scenarioVersionIds: string[]; suiteLocked: boolean;
};
const MAX_ITERATIONS = 20;
const MAX_SEED = 2147483647;
const newForm = (): CampaignForm => ({
  id: "", name: "", description: "", strategy: "proposed_failure_history",
  sutType: "behavior_agent", sutBehavior: "normal", sutCarlaVersion: "0.9.16", oracleConfigId: "",
  iterations: "1", baseSeed: "", originalIterations: 1, originalBaseSeed: null,
  scenarioVersionIds: [], suiteLocked: false,
});
const json = (value: unknown) => JSON.stringify(value);
const pretty = (value: unknown) => JSON.stringify(value, null, 2);
const safeDate = (value: string | null | undefined, locale: string) => value ? new Date(value).toLocaleString(locale === "vi" ? "vi-VN" : "en-GB") : "—";
const editable = (campaign: TeamCampaign) => !["running", "completed"].includes(campaign.status.toLowerCase());
const suiteEditable = (campaign: TeamCampaign) => ["draft", "queued"].includes(campaign.status.toLowerCase())
  && campaign.runCount === 0 && !campaign.startedAt;
const inFlightRun = (run: TeamRun) => run.status === "Claimed" || run.status === "Running";
const activeRun = (run: TeamRun) => run.status === "Queued" || inFlightRun(run);
const finishedRun = (run: TeamRun) => ["Completed", "Failed", "TimedOut", "Error", "Cancelled"].includes(run.status);
const routeUnavailable = (reason: unknown) => reason instanceof TeamApiError
  && (reason.code === "HTTP_404" || reason.status === 405);
const compareRuns = (a: TeamRun, b: TeamRun) => a.sortOrder - b.sortOrder
  || (a.iteration ?? 0) - (b.iteration ?? 0) || (a.attempt ?? 0) - (b.attempt ?? 0);
const hasRunConfiguration = (campaign: TeamCampaign) => typeof campaign.iterations === "number" && campaign.baseSeed !== undefined;
const canStartCampaign = (campaign: TeamCampaign) => campaign.runCount === 0 && ["Draft", "Queued"].includes(campaign.status);
const canRerunCampaign = (campaign: TeamCampaign) => campaign.runCount > 0 && hasRunConfiguration(campaign)
  && !["Running", "Cancelled"].includes(campaign.status);
const cancellable = (campaign: TeamCampaign) => ["Draft", "Queued", "Running"].includes(campaign.status);
const reevaluationKey = (runId: string) => `reevaluate-${runId}`;
const campaignExecutionKey = (campaign: TeamCampaign) => `execution-${campaign.id}`;
const campaignRefreshMs = 30_000;
const queueRefreshMs = 15_000;
const videoArrivalWindowMs = 90_000;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const workerProfileKey = "autoscenariox.team-worker.mock-profile";
const loadLocalWorkerProfile = (): WorkerIntegration => {
  let saved: Partial<WorkerIntegration> = {};
  try { saved = JSON.parse(localStorage.getItem(workerProfileKey) ?? "{}") as Partial<WorkerIntegration>; } catch { /* Local settings are optional. */ }
  return { ...workerDefaults, ...saved, qualityLevel: "Low", validated: false, active: false, workerRunning: false, workerPid: null, connectionStatus: "mock / local only", message: "" };
};
const psQuote = (value: string) => `'${value.replace(/'/g, "''")}'`;

/** All requests use the injected Redux Saga client, including binary artifacts. */
export function TeamOperationsWorkspace({ client, page, role, onNavigate, onChanged, onNotify }: Props) {
  const { locale } = useLocale();
  const api = useMemo(() => operationsApi(client), [client]);
  const t = (en: string, vi: string) => locale === "vi" ? vi : en;
  const action = useAsyncAction();
  const canManage = role === "Test Engineer" || role === "Administrator";
  const [campaigns, setCampaigns] = useState<TeamCampaign[]>([]);
  const [orderConflicts, setOrderConflicts] = useState<string[]>([]);
  const [campaignId, setCampaignId] = useState("");
  const [campaignFilter, setCampaignFilter] = useState("");
  const [runs, setRuns] = useState<TeamRun[]>([]);
  const [runId, setRunId] = useState("");
  const [receivedResult, setResult] = useState<RunResult | null>(null);
  const [resultError, setResultError] = useState<{ runId: string; message: string } | null>(null);
  const resultWriteVersion = useRef(0);
  const [rerunErrors, setRerunErrors] = useState<Record<string, string>>({});
  const executionVersion = useRef(0);
  const inspectionVersion = useRef(0);
  const [strategies, setStrategies] = useState<Strategy[]>([]);
  const [strategy, setStrategy] = useState("proposed_failure_history");
  const [rankSeed, setRankSeed] = useState("42");
  const [riskWeight, setRiskWeight] = useState(0.55);
  const [diversityWeight, setDiversityWeight] = useState(0.45);
  const [rankSource, setRankSource] = useState<"campaign" | "ready" | "versions">("campaign");
  const [rankVersionIds, setRankVersionIds] = useState("");
  const [rankLimit, setRankLimit] = useState(40);
  const [storedRank, setRank] = useState<(RankResult & { requestScope: string }) | null>(null);
  const [oracles, setOracles] = useState<OracleConfig[]>([]);
  const [worker, setWorker] = useState<WorkerIntegration>(loadLocalWorkerProfile);
  const [workerForm, setWorkerForm] = useState<WorkerIntegration>(loadLocalWorkerProfile);
  const [workerDirty, setWorkerDirty] = useState(false);
  const [loading, setLoading] = useState(true);
  const [runsLoading, setRunsLoading] = useState(false);
  const [resultLoading, setResultLoading] = useState(false);
  const [updatedAt, setUpdatedAt] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [revision, setRevision] = useState(0);
  const [builderOpen, setBuilderOpen] = useState(false);
  const [runSettingsWarning, setRunSettingsWarning] = useState("");
  const builderDialogRef = useModalDialog(builderOpen, 'input[name="campaignName"]');
  const [campaignForm, setForm] = useState<CampaignForm>(newForm);
  const [runsOpen, setRunsOpen] = useState(false);
  const runsPanelRef = useRef<HTMLElement>(null);
  const [readyPage, setReadyPage] = useState<TeamPage<ReadyVersion> | null>(null);
  const [readyCache, setReadyCache] = useState<Record<string, ReadyVersion>>({});
  const [readyLoading, setReadyLoading] = useState(false);
  const [readyError, setReadyError] = useState("");
  const [readyQuery, setReadyQuery] = useState("");
  const [readyMap, setReadyMap] = useState("");
  const [readyCategory, setReadyCategory] = useState("");
  const [readyScenarioId, setReadyScenarioId] = useState("");
  const [readyPageNumber, setReadyPageNumber] = useState(1);
  const [readyPageSize, setReadyPageSize] = useState(12);
  const [maps, setMaps] = useState<TeamMap[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [rerunTarget, setRerunTarget] = useState<TeamCampaign | null>(null);
  const [rerunAccepted, setRerunAccepted] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<TeamCampaign | null>(null);
  const [cancelError, setCancelError] = useState("");
  const cancelDialogRef = useModalDialog(Boolean(cancelTarget), "[data-keep-campaign]");
  const selected = campaigns.find(item => item.id === campaignId) ?? null;
  const canChangeOrder = (campaign: TeamCampaign) => suiteEditable(campaign) && !orderConflicts.includes(campaign.id);
  const canRankCampaign = Boolean(selected && canChangeOrder(selected));
  const formCampaign = campaigns.find(item => item.id === campaignForm.id);
  const formOrderBlocked = Boolean(campaignForm.id && (!formCampaign || !editable(formCampaign)
    || orderConflicts.includes(campaignForm.id) || (!campaignForm.suiteLocked && !suiteEditable(formCampaign))));
  const form = formOrderBlocked
    ? { ...campaignForm, suiteLocked: true, scenarioVersionIds: formCampaign?.scenarioVersionIds ?? campaignForm.scenarioVersionIds }
    : campaignForm;
  const rankTarget = rankSource === "campaign" ? [campaignId, selected?.scenarioVersionIds]
    : rankSource === "ready" ? rankLimit : rankVersionIds;
  const seed = Number(rankSeed);
  const rankScope = json([rankSource, rankTarget, strategy, rankSeed, riskWeight, diversityWeight]);
  const rank = storedRank?.requestScope === rankScope && (rankSource !== "campaign" || canRankCampaign) ? storedRank : null;
  const visibleCampaigns = useMemo(() => campaigns.filter(item => `${item.code} ${item.name} ${item.status}`.toLowerCase().includes(campaignFilter.toLowerCase())), [campaigns, campaignFilter]);
  const isWorkerPage = page === "nodes";
  const isOraclePage = page === "oracles";
  const isPriorityPage = page === "priority";
  const isCampaignPage = page === "campaigns";
  const isExecutionPage = (isCampaignPage && runsOpen)
    || ["execution", "run-detail", "failures", "review", "report"].includes(page);
  const iterations = Number(form.iterations);
  const baseSeed = form.baseSeed === "" ? null : Number(form.baseSeed);
  const iterationsValid = Number.isInteger(iterations) && iterations >= 1 && iterations <= MAX_ITERATIONS;
  const maxBaseSeed = iterationsValid ? MAX_SEED - (iterations - 1) : MAX_SEED;
  const baseSeedValid = baseSeed === null || (Number.isInteger(baseSeed) && baseSeed >= 0 && baseSeed <= maxBaseSeed);
  const canSaveCampaign = canManage && !formOrderBlocked
    && (form.suiteLocked || (form.scenarioVersionIds.length > 0 && iterationsValid && baseSeedValid));
  const campaignRuns = runs.filter(item => item.campaignId === campaignId);
  const campaignCancelled = selected?.status === "Cancelled";
  const waitingForWorker = (run: TeamRun) => campaignCancelled && run.isCurrent !== false && inFlightRun(run);
  const hasWorkerStopPending = campaignRuns.some(waitingForWorker);
  const selectedRun = campaignRuns.find(item => item.id === runId);
  const previousRun = selectedRun?.previousRunId ? campaignRuns.find(item => item.id === selectedRun.previousRunId) : undefined;
  const newerRun = selectedRun && campaignRuns.find(item => item.previousRunId === selectedRun.id);
  const selectedRunId = selectedRun?.id;
  const result = receivedResult?.runId === selectedRunId && receivedResult?.campaignId === campaignId ? receivedResult : null;
  const selectedRunStatus = selectedRun?.status;
  const selectedRunVerdict = selectedRun?.verdict;
  const hasActiveCampaign = hasWorkerStopPending
    || campaigns.some(item => item.status === "Running" || (item.status === "Queued" && item.runCount > 0));
  const rankInputsValid = rankSeed.trim() !== "" && Number.isInteger(seed) && seed >= -2147483648 && seed <= 2147483647
    && Number.isFinite(riskWeight) && riskWeight >= 0 && riskWeight <= 1
    && Number.isFinite(diversityWeight) && diversityWeight >= 0 && diversityWeight <= 1
    && (rankSource !== "ready" || (Number.isInteger(rankLimit) && rankLimit >= 1 && rankLimit <= 100))
    && (rankSource !== "campaign" || canRankCampaign)
    && (rankSource !== "versions" || Boolean(rankVersionIds.trim()));
  const manualWorkerCommand = [
    `$env:CARLA_ROOT = ${psQuote(workerForm.carlaRoot)}`,
    `$env:ASX_PYTHON = ${psQuote(workerForm.pythonExecutable)}`,
    "$env:ASX_DEV_ROLE = 'TEST_ENGINEER'",
    `.\\tools\\run_worker.ps1 --api 'http://localhost:5080' --host ${psQuote(workerForm.host)} --port ${workerForm.rpcPort} --tm-port ${workerForm.trafficManagerPort}${workerForm.recordVideo ? "" : " --no-video"}`,
  ].join("\n");
  const errorText = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);
  const announce = (message: string) => { setNotice(message); onNotify?.(message); };
  const changed = () => { setRevision(value => value + 1); void onChanged?.(); };
  const perform = async (key: string, task: () => Promise<void>) => {
    setError(""); setNotice("");
    try { await action.run(key, task); } catch (reason) { setError(errorText(reason)); }
  };
  const pending = (key: string) => action.isPending(key);
  const cancelling = Boolean(cancelTarget && pending(campaignExecutionKey(cancelTarget)));
  const spinner = <span className="button-spinner" aria-hidden="true" />;
  const campaignStatusLabel = (campaign: TeamCampaign) => {
    if (cancelling && cancelTarget?.id === campaign.id) return t("Cancelling…", "Đang hủy…");
    return campaign.status === "Cancelled" ? t("Cancelled", "Đã hủy") : campaign.status;
  };

  useEffect(() => { setNotice(""); }, [page]);
  useEffect(() => {
    if (!isCampaignPage) setRunsOpen(false);
  }, [isCampaignPage]);
  useEffect(() => {
    if (isCampaignPage && runsOpen) runsPanelRef.current?.scrollIntoView?.({ block: "start" });
  }, [isCampaignPage, runsOpen, campaignId]);
  useLayoutEffect(() => () => { inspectionVersion.current += 1; }, [api, campaignId, page, runId]);

  useEffect(() => {
    let alive = true;
    setLoading(true); setError("");
    if (isWorkerPage) { setLoading(false); return () => { alive = false; }; }
    const timer = window.setTimeout(() => {
      const version = executionVersion.current;
      const requests = isOraclePage ? [api.listOracleConfigs()]
        : [api.listCampaigns(), api.listStrategies()];
      void Promise.allSettled(requests).then(values => {
        if (!alive || version !== executionVersion.current) return;
        if (isOraclePage) {
          if (values[0].status === "fulfilled") setOracles(values[0].value as OracleConfig[]);
        } else {
          if (values[0].status === "fulfilled") {
            const data = values[0].value as TeamCampaign[];
            setCampaigns(data);
            setOrderConflicts([]);
            setCampaignId(current => data.some(item => item.id === current) ? current : data[0]?.id ?? "");
          }
          if (values[1].status === "fulfilled") setStrategies(values[1].value as Strategy[]);
        }
        const rejected = values.find(value => value.status === "rejected");
        if (rejected?.status === "rejected") setError(errorText(rejected.reason));
        setUpdatedAt(new Date().toISOString()); setLoading(false);
      });
    }, 0);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [api, page, isOraclePage, isWorkerPage, revision]);

  useEffect(() => {
    if (!isExecutionPage || !hasActiveCampaign || loading) return;
    return pollWhileVisible(async isCurrent => {
      const version = executionVersion.current;
      try {
        const data = await api.listCampaigns();
        if (isCurrent() && version === executionVersion.current) {
          setCampaigns(data); setUpdatedAt(new Date().toISOString());
        }
      } catch (reason) {
        if (isCurrent() && version === executionVersion.current) setError(errorText(reason));
      }
    }, campaignRefreshMs, false);
  }, [api, isExecutionPage, hasActiveCampaign, loading, revision]);

  useEffect(() => {
    setRuns([]); setRunId(""); setResult(null);
  }, [campaignId, isExecutionPage]);

  useEffect(() => {
    if (!isExecutionPage || !campaignId) return;
    setRunsLoading(true);
    return pollWhileVisible(async isCurrent => {
      const version = executionVersion.current;
      try {
        const data = (await api.listRuns(campaignId)).slice().sort(compareRuns);
        if (!isCurrent() || version !== executionVersion.current) return false;
        setRuns(data);
        setRunId(current => data.some(item => item.id === current)
          ? current : (data.find(item => item.isCurrent !== false) ?? data[0])?.id ?? "");
        setUpdatedAt(new Date().toISOString());
        return data.some(activeRun);
      } catch (reason) {
        if (isCurrent() && version === executionVersion.current) setError(errorText(reason));
      } finally {
        if (isCurrent() && version === executionVersion.current) setRunsLoading(false);
      }
    }, queueRefreshMs);
  }, [api, campaignId, isExecutionPage, revision]);

  useEffect(() => {
    setResultError(null);
    if (!selectedRunId || !isExecutionPage) { setResult(null); return; }
    setResultLoading(true);
    const deadline = Date.now() + videoArrivalWindowMs;
    let videoCheckUntil: number | undefined;
    let consecutiveFailures = 0;
    return pollWhileVisible(async isCurrent => {
      if (videoCheckUntil !== undefined && Date.now() >= videoCheckUntil) return false;
      const version = resultWriteVersion.current;
      try {
        const data = await api.getRunResult(selectedRunId);
        if (!isCurrent()) return false;
        if (version !== resultWriteVersion.current) return;
        if (data.runId !== selectedRunId || data.campaignId !== campaignId) {
          throw new Error(locale === "vi" ? "Backend trả về kết quả của lượt chạy khác." : "The backend returned a result for a different run.");
        }
        setResult(data);
        setResultError(null);
        consecutiveFailures = 0;
        // Telemetry and verdict arrive before the worker finishes uploading the recording.
        videoCheckUntil = Math.min(deadline, Date.parse(data.finishedAt ?? "") + videoArrivalWindowMs);
        return !data.hasVideo && Date.now() < videoCheckUntil;
      } catch (reason) {
        if (!isCurrent()) return false;
        if (version !== resultWriteVersion.current) return;
        setResultError({ runId: selectedRunId, message: errorText(reason) });
        consecutiveFailures += 1;
        return consecutiveFailures < 2;
      } finally { if (isCurrent()) setResultLoading(false); }
    }, queueRefreshMs);
  }, [api, campaignId, selectedRunId, selectedRunStatus, selectedRunVerdict, isExecutionPage, revision, locale]);

  useEffect(() => {
    if (!builderOpen || form.suiteLocked) return;
    setReadyPage(null);
    setReadyError("");
    if (readyScenarioId.trim() && !uuidPattern.test(readyScenarioId.trim())) { setReadyLoading(false); return; }
    let alive = true;
    setReadyLoading(true);
    const query = { page: readyPageNumber, pageSize: readyPageSize, latestOnly: true, q: readyQuery, map: readyMap, category: readyCategory, scenarioId: readyScenarioId.trim() };
    const timer = window.setTimeout(() => {
      void api.availableReady(query).then(data => {
        if (!alive) return;
        setReadyPage(data); setReadyCache(current => ({ ...current, ...Object.fromEntries(data.items.map(item => [item.scenarioVersionId, item])) }));
      }).catch(reason => { if (alive) setReadyError(errorText(reason)); }).finally(() => { if (alive) setReadyLoading(false); });
    }, 250);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [api, builderOpen, form.suiteLocked, readyQuery, readyMap, readyCategory, readyScenarioId, readyPageNumber, readyPageSize]);

  const openBuilder = (campaign?: TeamCampaign) => {
    if (!canManage || (campaign && !editable(campaign))) return;
    const suiteLocked = Boolean(campaign && !suiteEditable(campaign));
    setError(""); setNotice(""); setReadyPageNumber(1); setReadyQuery(""); setReadyMap(""); setReadyCategory(""); setReadyScenarioId("");
    setRunSettingsWarning("");
    setForm(campaign ? {
      id: campaign.id, name: campaign.name, description: campaign.description ?? "", strategy: campaign.strategy,
      sutType: campaign.sut.type, sutBehavior: campaign.sut.behavior, sutCarlaVersion: campaign.sut.carlaVersion,
      oracleConfigId: campaign.oracleConfigId ?? "",
      iterations: String(campaign.iterations ?? 1), baseSeed: String(campaign.baseSeed ?? ""),
      originalIterations: campaign.iterations ?? 1, originalBaseSeed: campaign.baseSeed ?? null,
      scenarioVersionIds: [...campaign.scenarioVersionIds], suiteLocked,
    } : newForm());
    setBuilderOpen(true);
    void perform("oracle-options", async () => { setOracles(await api.listOracleConfigs()); });
    if (suiteLocked) return;
    void perform("references", async () => {
      const [catalog, mapList] = await Promise.all([client.request<TeamCatalog>("/api/v1/reference/catalog"), client.request<TeamMap[]>("/api/v1/reference/maps")]);
      setCategories(catalog.categories); setMaps(mapList);
    });
  };
  const updateCampaign = async (id: string, input: CampaignUpdateInput) => {
    try {
      return await api.updateCampaign(id, input);
    } catch (cause) {
      if (input.scenarioVersionIds && cause instanceof TeamApiError && [409, 422].includes(cause.status)) {
        // Current backend uses 422 for a started campaign. Refresh the exact
        // campaign for both business-rule and conflict responses before retry.
        setOrderConflicts(current => current.includes(id) ? current : [...current, id]);
        const current = await api.getCampaign(id).catch(() => undefined);
        if (current?.id === id) {
          setCampaigns(campaigns => campaigns.map(campaign => campaign.id === id ? current : campaign));
          setOrderConflicts(conflicts => conflicts.filter(conflict => conflict !== id));
        }
      }
      throw cause;
    }
  };
  const saveCampaign = (event: FormEvent) => {
    event.preventDefault();
    if (!canSaveCampaign) return;
    void perform("save-campaign", async () => {
      const payload = {
        name: form.name.trim(), description: form.description, strategy: form.strategy,
        sutType: form.sutType, sutBehavior: form.sutBehavior, sutCarlaVersion: form.sutCarlaVersion.trim(),
        oracleConfigId: !form.suiteLocked && form.oracleConfigId ? form.oracleConfigId : undefined,
      };
      const iterationChanges = form.suiteLocked ? {} : {
        ...(!form.id || iterations !== form.originalIterations ? { iterations } : {}),
        ...(!form.id || baseSeed !== form.originalBaseSeed ? { baseSeed } : {}),
      };
      const saved = form.id
        ? await updateCampaign(form.id, { ...payload, ...iterationChanges, scenarioVersionIds: form.suiteLocked ? undefined : form.scenarioVersionIds })
        : await api.createCampaign({ ...payload, ...iterationChanges, scenarioVersionIds: form.scenarioVersionIds });
      setCampaigns(current => current.some(item => item.id === saved.id)
        ? current.map(item => item.id === saved.id ? saved : item)
        : [saved, ...current]);
      setCampaignId(saved.id);
      setBuilderOpen(false);
      changed();
      // Older servers may omit default values on creation. An edit that
      // explicitly changes a value still needs confirmation in the response.
      const iterationsConfirmed = iterationChanges.iterations === undefined
        || (form.id ? saved.iterations : saved.iterations ?? 1) === iterations;
      const seedConfirmed = iterationChanges.baseSeed === undefined
        || (form.id ? saved.baseSeed : saved.baseSeed ?? null) === baseSeed;
      if (iterationsConfirmed && seedConfirmed) {
        announce(t("Campaign saved to the backend.", "Đã lưu campaign vào backend."));
      } else {
        setRunSettingsWarning(t(
          "Campaign details were saved, but the backend did not confirm the requested repetitions or seed. Check the saved settings before starting.",
          "Đã lưu thông tin campaign, nhưng backend chưa xác nhận số lần lặp hoặc seed đã yêu cầu. Kiểm tra cấu hình đã lưu trước khi chạy.",
        ));
      }
    });
  };
  const chooseCampaign = (id: string) => { setCampaignId(id); setRank(null); };
  const openRuns = (id: string) => {
    chooseCampaign(id);
    if (isCampaignPage && runsOpen && campaignId === id) {
      runsPanelRef.current?.scrollIntoView?.({ block: "start" });
    }
    if (isCampaignPage || !isExecutionPage) setRunsOpen(true);
    if (!isCampaignPage && !isExecutionPage) onNavigate?.("campaigns");
  };
  const startCampaign = (campaign: TeamCampaign, rerun = false) => {
    if (!canManage || (rerun ? !canRerunCampaign(campaign) : !canStartCampaign(campaign))) return;
    void perform(campaignExecutionKey(campaign), async () => {
      const started = await (rerun ? api.rerunCampaign(campaign.id) : api.startCampaign(campaign.id));
      executionVersion.current += 1;
      if (started?.id === campaign.id) {
        setCampaigns(current => current.map(item => item.id === campaign.id ? started : item));
      }
      openRuns(campaign.id); setRerunTarget(null); setRerunAccepted(false); changed();
      const workerPage = role === "Administrator" ? t("Simulation nodes", "Máy mô phỏng") : t("Worker setup", "Cấu hình worker");
      announce(t(
        `Runs queued in the database. Open ${workerPage} to check the worker and select Start local worker if available.`,
        `Đã đưa các lượt chạy vào hàng đợi. Mở ${workerPage} để xem trạng thái và chọn Khởi động worker cục bộ nếu có.`,
      ));
    });
  };
  const confirmCancellation = async () => {
    if (!canManage || !cancelTarget || !cancellable(cancelTarget)) return;
    const inspection = inspectionVersion.current;
    await action.run(campaignExecutionKey(cancelTarget), async () => {
      setCancelError("");
      setNotice("");
      setError("");
      try {
        const saved = await api.cancelCampaign(cancelTarget.id);
        if (saved?.id !== cancelTarget.id || saved.status !== "Cancelled") {
          setCancelError(t("The server did not confirm cancellation. Refresh before trying again.", "Máy chủ chưa xác nhận hủy. Hãy làm mới rồi thử lại."));
          return;
        }
        executionVersion.current += 1;
        setCampaigns(current => current.map(campaign => campaign.id === saved.id ? saved : campaign));
        if (inspectionVersion.current === inspection) setCampaignId(saved.id);
        setCancelTarget(null);
        changed();
        announce(t("Campaign cancelled. Completed evidence is kept.", "Đã hủy campaign. Bằng chứng của các lượt đã hoàn tất được giữ lại."));
      } catch (reason) {
        setCancelError(routeUnavailable(reason)
          ? t("Campaign cancellation is unavailable on this backend.", "Backend này chưa hỗ trợ hủy campaign.")
          : errorText(reason));
      }
    });
  };
  const rerunRun = (run: TeamRun) => {
    if (!canManage || !selected || campaignCancelled || run.isCurrent === false || run.campaignId !== campaignId) return;
    const inspection = inspectionVersion.current;
    void action.run(`rerun-run-${run.id}`, async () => {
      setRerunErrors(current => ({ ...current, [run.id]: "" }));
      setNotice("");
      if (!finishedRun(run)) throw new Error(t(
        "This run has not finished yet. Wait until it ends before rerunning.",
        "Lượt chạy này chưa kết thúc. Hãy đợi lượt kết thúc rồi chạy lại.",
      ));
      const next = await api.rerunRun(run.campaignId, run.id);
      const matchesRun = next?.previousRunId === run.id && next.campaignId === run.campaignId
        && next.scenarioVersionId === run.scenarioVersionId && next.iteration === run.iteration
        && next.sortOrder === run.sortOrder && next.seed === run.seed;
      // The backend reloads the attempt after committing, so a worker may have already claimed it.
      if (!matchesRun || !next.id || next.id === run.id || next.isCurrent !== true
        || next.attempt !== (run.attempt ?? 1) + 1 || typeof next.status !== "string" || !next.status.trim()) {
        throw new Error(t("The backend did not return a new attempt linked to this run.", "Backend chưa trả về lần thử mới liên kết với lượt chạy này."));
      }
      // A poll started before the mutation can still return the old current attempt.
      executionVersion.current += 1;
      setRuns(current => {
        if (current.some(item => item.id === next.id) || !current.some(item => item.id === run.id && item.isCurrent !== false)) return current;
        const history = current.map(item => item.id === run.id ? { ...item, isCurrent: false } : item);
        return [...history, next].sort(compareRuns);
      });
      changed();
      if (inspectionVersion.current === inspection) {
        setRunId(current => current === runId ? next.id : current);
        announce(t("New run attempt created.", "Đã tạo lần thử mới."));
      }
    }).catch(reason => {
      const message = routeUnavailable(reason)
        ? t("Single-run rerun is unavailable on this backend.", "Backend này chưa hỗ trợ chạy lại từng lượt.")
        : errorText(reason);
      setRerunErrors(current => ({ ...current, [run.id]: message }));
      if (reason instanceof TeamApiError && reason.status === 409) {
        executionVersion.current += 1;
        changed();
      }
    });
  };
  const reevaluateRun = (source: RunResult, oracleConfigId: string) => action.run(reevaluationKey(source.runId), async () => {
    const inspection = inspectionVersion.current;
    const evaluated = await api.reevaluateRun(source.runId, oracleConfigId);
    if (inspection !== inspectionVersion.current) return false;
    const returnedIds = new Set(evaluated.evaluations.map(evaluation => evaluation.id));
    if (evaluated.runId !== source.runId || evaluated.campaignId !== source.campaignId
      || evaluated.scenarioVersionId !== source.scenarioVersionId || evaluated.verdict !== source.verdict
      || !evaluated.evaluations.some(evaluation => evaluation.oracleConfigId === oracleConfigId)
      || !source.evaluations.every(evaluation => returnedIds.has(evaluation.id))) {
      throw new Error(t("The backend did not return the expected reevaluation and run history.",
        "Backend chưa trả kết quả đánh giá lại và lịch sử của lượt chạy như mong đợi."));
    }
    resultWriteVersion.current += 1;
    setResult(evaluated);
    setResultError(null);
    return true;
  });
  const analyzeSavedVersions = (campaign: TeamCampaign) => {
    setRankVersionIds(campaign.scenarioVersionIds.join("\n"));
    setRankSource("versions");
    setRank(null);
    setError("");
  };
  const rankCampaign = () => void perform("rank", async () => {
    if (!rankInputsValid) return;
    const ids = rankSource === "campaign" ? selected!.scenarioVersionIds : rankSource === "versions" ? [...new Set(rankVersionIds.trim().split(/[\s,;]+/))] : [];
    if (ids.length > 100 || ids.some(id => !uuidPattern.test(id))) throw new Error(t("Enter up to 100 valid scenario version UUIDs, separated by commas or new lines.", "Nhập tối đa 100 UUID phiên bản scenario hợp lệ, ngăn cách bằng dấu phẩy hoặc dòng mới."));
    const data = await api.rank({
      scenarioVersionIds: ids, strategy,
      params: { seed, riskWeight, diversityWeight, ...(rankSource === "ready" ? { limit: rankLimit } : {}) },
    });
    setRank({ ...data, requestScope: rankScope });
  });
  const applyRank = () => void perform("apply-rank", async () => {
    if (!canManage || !selected || !rank || rankSource !== "campaign" || !canRankCampaign) return;
    const orderedIds = rank.ordered.map(item => item.scenarioVersionId);
    const uniqueIds = new Set(orderedIds);
    if (orderedIds.length !== selected.scenarioVersionIds.length || uniqueIds.size !== orderedIds.length
      || !selected.scenarioVersionIds.every(id => uniqueIds.has(id))) {
      throw new Error(t("The ranking must contain every campaign version exactly once.", "Kết quả xếp hạng phải có đủ mỗi phiên bản của campaign đúng một lần."));
    }
    const saved = await updateCampaign(selected.id, { strategy: rank.strategy, scenarioVersionIds: orderedIds });
    if (saved?.id !== selected.id || json(saved.scenarioVersionIds) !== json(orderedIds)) {
      throw new Error(t("The backend did not confirm the new execution order.", "Backend chưa xác nhận thứ tự thực thi mới."));
    }
    setCampaigns(current => current.map(campaign => campaign.id === saved.id ? saved : campaign));
    setRank(null);
    changed(); announce(t("Ranked execution order saved to the campaign.", "Đã lưu thứ tự thực thi vào campaign."));
  });
  const saveLocalWorker = () => void perform("worker-save", async () => {
    if (!workerForm.carlaRoot.trim() || !workerForm.pythonExecutable.trim() || !workerForm.host.trim()) throw new Error(t("Provide the CARLA folder, Python executable and host.", "Nhập thư mục CARLA, tệp Python và host."));
    if (![workerForm.rpcPort, workerForm.trafficManagerPort].every(port => Number.isInteger(port) && port > 0 && port <= 65535)) throw new Error(t("Ports must be integers between 1 and 65535.", "Cổng phải là số nguyên từ 1 đến 65535."));
    const data = { ...workerForm, qualityLevel: "Low" as const, updatedAt: new Date().toISOString(), validated: false, active: false, workerRunning: false, workerPid: null, connectionStatus: "mock / local only" };
    localStorage.setItem(workerProfileKey, json(data));
    setWorker(data); setWorkerForm(data); setWorkerDirty(false);
    announce(t("Mock profile saved in this browser only. No worker was started and no backend settings were changed.", "Đã lưu hồ sơ mock trong trình duyệt này. Chưa chạy worker và chưa thay đổi cấu hình backend."));
  });
  const workerField = <K extends keyof WorkerIntegration>(key: K, value: WorkerIntegration[K]) => { setWorkerForm(current => ({ ...current, [key]: value })); setWorkerDirty(true); };
  const moveVersion = (index: number, direction: number) => setForm(current => {
    if (form.suiteLocked) return current;
    const ids = [...current.scenarioVersionIds]; const target = index + direction;
    if (target < 0 || target >= ids.length) return current;
    [ids[index], ids[target]] = [ids[target], ids[index]];
    return { ...current, scenarioVersionIds: ids };
  });
  const versionLabel = (id: string) => {
    const item = readyCache[id];
    const existing = campaigns.find(campaign => campaign.id === form.id)?.scenarios.find(version => version.scenarioVersionId === id);
    return item ? `${item.scenarioCode} · ${item.scenarioName} · v${item.versionNumber}` : existing ? `${existing.scenarioCode} · ${existing.scenarioName} · v${existing.versionNumber}` : id;
  };

  const savedOrder = selected && <div className="ops-version-chips">
    {selected.scenarioVersionIds.map((id, index) => {
      const scenario = selected.scenarios.find(item => item.scenarioVersionId === id);
      return <span key={id}><b>{index + 1}</b>{scenario && <>
        {scenario.scenarioName} · v{scenario.versionNumber}
        <small>{scenario.scenarioCode} · {scenario.category}</small>
        <small>{scenario.mapName ?? "—"} · {scenario.weatherPreset ?? "—"}</small>
      </>}<small>{id}</small></span>;
    })}
  </div>;

  return <div className="team-operations">
    {isPriorityPage && rank && <RankingHistory metrics={rank.metrics} />}
    {isExecutionPage && selectedRunId && (selectedRunStatus === "Claimed" || selectedRunStatus === "Running") && <RunProgressPanel client={client} runId={selectedRunId} />}
    <section className="ops-intro card">
      <div><span className="ops-eyebrow">AUTOSCENARIOX · {t("CONNECTED WORKSPACE", "KHÔNG GIAN KẾT NỐI")}</span>
        <h2>{isWorkerPage ? t("CARLA worker", "Worker CARLA") : isOraclePage ? t("Oracle configurations", "Cấu hình Oracle") : isPriorityPage ? t("Scenario prioritization", "Ưu tiên scenario") : isCampaignPage ? t("Test campaigns", "Chiến dịch kiểm thử") : t("Execution & evidence", "Thực thi & bằng chứng")}</h2>
        <p>{isWorkerPage ? t("Save a local reference profile and follow the manual worker instructions. The current backend does not expose worker management APIs.", "Lưu hồ sơ tham khảo cục bộ và làm theo hướng dẫn chạy worker thủ công. Backend hiện chưa có API quản lý worker.") : t("READY scenario versions, campaign configuration and simulation results come from the team backend.", "Phiên bản scenario READY, cấu hình campaign và kết quả mô phỏng được lấy từ backend của nhóm.")}</p>
      </div>
      <div className="ops-actions"><button className="btn btn-secondary" disabled={loading} onClick={() => { if (isWorkerPage) { const profile = loadLocalWorkerProfile(); setWorker(profile); setWorkerForm(profile); setWorkerDirty(false); setNotice(""); } else setRevision(value => value + 1); }}>{loading ? spinner : <Icon name="refresh" />}{t("Refresh", "Làm mới")}</button>
        {!isWorkerPage && !isOraclePage && canManage && <button className="btn btn-primary" onClick={() => openBuilder()}><Icon name="plus" />{t("Build campaign", "Tạo campaign")}</button>}
      </div>
    </section>
    {error && !builderOpen && <div className="ops-message ops-error" role="alert"><Icon name="warning" /><span>{error}</span><button aria-label={t("Dismiss error", "Đóng lỗi")} onClick={() => setError("")}>×</button></div>}
    {notice && <div className="ops-message ops-success" role="status"><Icon name="circle-check" /><span>{notice}</span><button aria-label={t("Dismiss notification", "Đóng thông báo")} onClick={() => setNotice("")}>×</button></div>}
    {runSettingsWarning && <div className="ops-message ops-error" role="alert"><Icon name="warning" /><span>{runSettingsWarning}</span><button aria-label={t("Dismiss run settings warning", "Đóng cảnh báo cấu hình")} onClick={() => setRunSettingsWarning("")}>×</button></div>}
    {!canManage && <p className="ops-note">{t("Your role can inspect campaign data and results. Test Engineers and Administrators can configure and execute campaigns.", "Role của bạn có thể xem campaign và kết quả. Test Engineer và Administrator được cấu hình và chạy campaign.")}</p>}
    {loading && <div className="ops-loading" role="status">{spinner}{t("Loading backend data…", "Đang tải dữ liệu backend…")}</div>}

    {isWorkerPage ? <>
      <section className="card ops-panel">
        <div className="ops-panel-heading"><div><h3>{t("Local reference profile", "Hồ sơ tham khảo cục bộ")}</h3><p>{t("MOCK: these values are saved only in this browser. They do not configure the backend, check Python, launch CARLA or report live worker health.", "MOCK: thông tin chỉ được lưu trong trình duyệt này. Form không cấu hình backend, kiểm tra Python, mở CARLA hay báo trạng thái worker thực tế.")}</p></div><span className="ops-status estimate">{t("MOCK · BROWSER ONLY", "MOCK · TRÌNH DUYỆT")}</span></div>
        <div className="ops-form-grid">
          <label className="ops-span-2">{t("CARLA installation folder", "Thư mục cài đặt CARLA")}<input value={workerForm.carlaRoot} onChange={event => workerField("carlaRoot", event.target.value)} disabled={!canManage || action.pending} /></label>
          <label className="ops-span-2">{t("Python executable (.exe)", "Tệp thực thi Python (.exe)")}<input value={workerForm.pythonExecutable} onChange={event => workerField("pythonExecutable", event.target.value)} disabled={!canManage || action.pending} /><small>{t("Use the Python environment with the matching CARLA 0.9.16 package and worker requirements.", "Dùng môi trường Python đã cài gói CARLA 0.9.16 tương ứng và các thư viện worker.")}</small></label>
          <label>Host / IP<input value={workerForm.host} onChange={event => workerField("host", event.target.value)} disabled={!canManage || action.pending} /></label>
          <label>{t("CARLA RPC port", "Cổng CARLA RPC")}<input type="number" min={1} max={65535} value={workerForm.rpcPort} onChange={event => workerField("rpcPort", Number(event.target.value))} disabled={!canManage || action.pending} /></label>
          <label>{t("Traffic Manager port", "Cổng Traffic Manager")}<input type="number" min={1} max={65535} value={workerForm.trafficManagerPort} onChange={event => workerField("trafficManagerPort", Number(event.target.value))} disabled={!canManage || action.pending} /></label>
          <label>{t("Quality level", "Chất lượng")}<input className="ops-low" value="Low" readOnly /><small>{t("Locked to Low for every run.", "Cố định Low cho mọi lần chạy.")}</small></label>
          <label className="ops-check"><input type="checkbox" checked={workerForm.recordVideo} onChange={event => workerField("recordVideo", event.target.checked)} disabled={!canManage || action.pending} />{t("Record camera video for run evidence", "Ghi video camera làm bằng chứng")}</label>
        </div>
        <div className="ops-toolbar"><span className="ops-note">{workerDirty ? t("Unsaved local changes.", "Chưa lưu thay đổi cục bộ.") : t("Reference settings only. Worker state cannot be checked through the current API.", "Chỉ là cấu hình tham khảo. API hiện tại không kiểm tra được trạng thái worker.")}</span>
          {canManage && <div className="ops-actions">
            <button className="btn btn-secondary" disabled={action.pending} onClick={saveLocalWorker}>{pending("worker-save") ? spinner : <Icon name="check" />}{t("Save local mock profile", "Lưu hồ sơ mock cục bộ")}</button>
          </div>}
        </div>
        <dl className="ops-facts"><div><dt>{t("Storage", "Nơi lưu")}</dt><dd>{t("This browser (mock)", "Trình duyệt này (mock)")}</dd></div><div><dt>{t("Live worker state", "Trạng thái worker thực tế")}</dt><dd>{t("Unavailable in backend API", "Backend API chưa hỗ trợ")}</dd></div><div><dt>{t("Profile saved", "Hồ sơ được lưu")}</dt><dd>{safeDate(worker.updatedAt, locale)}</dd></div></dl>
        <div className="ops-callout"><b>{t("Run the existing worker manually", "Chạy worker hiện có thủ công")}</b><br />{t("Start the .NET API (port 5080 by default) and queue a campaign using Start. On the machine with CARLA, open PowerShell in the AutoScenarioX backend repository containing Start-ASX-Worker.bat, then run the command below using a Python environment with CARLA 0.9.16 and the recorder dependencies. Adjust the Python/CARLA paths and API URL for that worker machine; localhost refers to that machine. Stop with Ctrl+C and read the terminal logs. Web buttons do not launch CARLA on another computer.", "Khởi động API .NET (mặc định cổng 5080) và bấm Chạy campaign để tạo hàng đợi. Trên máy cài CARLA, mở PowerShell tại repository backend AutoScenarioX chứa Start-ASX-Worker.bat, rồi chạy lệnh dưới bằng môi trường Python đã cài CARLA 0.9.16 và các thư viện recorder. Sửa đường dẫn Python/CARLA và URL API theo máy worker; localhost chỉ chính máy đó. Dừng bằng Ctrl+C và xem log tại terminal. Nút web không mở CARLA trên máy khác.")}</div>
        <p className="ops-note">{t("Worker authentication currently requires backend Auth:Mode=Dev. Set ASX_DEV_ROLE=TEST_ENGINEER (or ADMIN); campaign_worker.py sends X-Asx-Dev-Role without an email/password login. Signing in to the web does not sign in the worker, which does not send Supabase Bearer tokens. The launcher starts CARLA with -quality-level=Low; browser settings do not change the worker code.", "Worker hiện yêu cầu backend Auth:Mode=Dev. Đặt ASX_DEV_ROLE=TEST_ENGINEER (hoặc ADMIN); campaign_worker.py gửi X-Asx-Dev-Role, không cần đăng nhập email/mật khẩu trong chế độ Dev. Đăng nhập web không đăng nhập cho worker; worker hiện không gửi Bearer token Supabase. Launcher khởi động CARLA với -quality-level=Low; cấu hình trình duyệt không thay đổi mã worker.")}</p>
        <pre className="ops-log">{manualWorkerCommand}</pre>
        <p className="ops-note">{t("Supported maps: Town01, Town01_Opt; Town02, Town02_Opt; Town03, Town03_Opt; Town04, Town04_Opt; Town05, Town05_Opt; Town10HD, Town10HD_Opt. The worker selects the exact map from each run's execution package, including campaigns with different maps. Plain maps and _Opt variants are distinct; a missing map is reported as an infrastructure error without substituting another map. Stored SUT and event settings still depend on recorder support; inspect the actual telemetry and terminal logs. Do not use --simulate or --fixture when collecting real CARLA evidence.", "12 map được hỗ trợ: Town01, Town01_Opt; Town02, Town02_Opt; Town03, Town03_Opt; Town04, Town04_Opt; Town05, Town05_Opt; Town10HD, Town10HD_Opt. Worker chọn đúng map từ execution package của từng run, kể cả campaign có nhiều map. Map thường và bản _Opt là hai lựa chọn riêng; thiếu map sẽ báo lỗi hạ tầng, không tự thay map khác. Cấu hình SUT và event vẫn phụ thuộc hỗ trợ của recorder; hãy xem telemetry thực tế và log terminal. Không dùng --simulate hoặc --fixture khi cần bằng chứng CARLA thực tế.")}</p>
        {onNavigate && <div className="ops-actions"><button className="btn btn-secondary" onClick={() => onNavigate("campaigns")}>{t("Open campaigns", "Mở danh sách campaign")}<Icon name="arrow-right" /></button></div>}
      </section>
    </> : isOraclePage ? <section className="card ops-panel"><h3>{t("Versioned test oracles", "Test Oracle có phiên bản")}</h3><p className="ops-note">{t("These are the actual backend thresholds. Editing oracle configurations is not exposed by the current backend API.", "Đây là ngưỡng thực tế từ backend. API backend hiện chưa hỗ trợ chỉnh sửa cấu hình Oracle.")}</p><div className="ops-oracle-grid">{oracles.map(config => <article className="ops-oracle" key={config.id}><span className="ops-status">v{config.version}</span><h4>{config.name}</h4><p>{config.description}</p><dl><div><dt>{t("Speed tolerance", "Dung sai tốc độ")}</dt><dd>{config.speedingToleranceKmh} km/h</dd></div><div><dt>{t("Minimum speeding duration", "Thời gian vượt tốc tối thiểu")}</dt><dd>{config.speedingMinDurationS} s</dd></div><div><dt>{t("Maximum standstill", "Dừng xe tối đa")}</dt><dd>{config.freezingMaxStillS} s</dd></div><div><dt>TTC</dt><dd>{config.ttcThresholdS} s</dd></div><div><dt>{t("Goal tolerance", "Dung sai đích đến")}</dt><dd>{config.routeGoalToleranceM} m</dd></div></dl><small>{safeDate(config.createdAt, locale)}<br />{config.id}</small></article>)}</div>{!loading && !oracles.length && <div className="ops-empty">{t("No oracle configuration returned by the backend. Apply the backend database migrations.", "Backend chưa có cấu hình Oracle. Cần áp dụng migration database của backend.")}</div>}</section> : <>
      <section className="ops-stats"><article className="card"><Icon name="campaigns" /><span>{t("Campaigns", "Campaign")}</span><strong>{campaigns.length}</strong></article><article className="card"><Icon name="play" /><span>{t("Running", "Đang chạy")}</span><strong>{campaigns.filter(item => item.status === "Running").length}</strong></article><article className="card"><Icon name="clock" /><span>{t("Queued", "Trong hàng đợi")}</span><strong>{campaigns.filter(item => ["Draft", "Queued"].includes(item.status)).length}</strong></article><article className="card"><Icon name="check" /><span>{t("Completed", "Hoàn tất")}</span><strong>{campaigns.filter(item => ["Completed", "NeedsReview"].includes(item.status)).length}</strong></article></section>
      {isPriorityPage ? <section className="card ops-panel">
        <div className="ops-panel-heading"><div><h3>{t("Rank the execution suite", "Xếp thứ tự bộ kiểm thử")}</h3><p>{t("Ranking uses scenario features and available Oracle history. Estimated metrics and observed history metrics are shown separately.", "Xếp hạng sử dụng đặc trưng scenario và lịch sử Oracle hiện có. Chỉ số ước lượng và chỉ số từ lịch sử được hiển thị riêng.")}</p></div><span className="ops-status estimate">{t("PRIORITIZATION", "ƯU TIÊN KIỂM THỬ")}</span></div>
        <div className="ops-form-grid">
          <label>{t("Scenario source", "Nguồn scenario")}<select value={rankSource} onChange={event => setRankSource(event.target.value as typeof rankSource)}><option value="campaign">{t("Selected campaign", "Campaign đã chọn")}</option><option value="ready">{t("Latest READY versions in the library", "Phiên bản READY mới nhất trong kho")}</option><option value="versions">{t("Explicit scenario version IDs", "Chỉ định ID phiên bản scenario")}</option></select></label>
          <label>{t("Strategy", "Chiến lược")}<select value={strategy} onChange={event => setStrategy(event.target.value)}>{strategies.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
          {rankSource === "campaign" && <label className="ops-span-2">{t("Campaign", "Campaign")}<select value={campaignId} onChange={event => chooseCampaign(event.target.value)}><option value="">{t("Select campaign", "Chọn campaign")}</option>{campaigns.map(item => <option key={item.id} value={item.id}>{item.code} · {item.name}</option>)}</select></label>}
          {rankSource === "ready" && <label className="ops-span-2">{t("Maximum latest READY versions (1–100)", "Số phiên bản READY mới nhất tối đa (1–100)")}<input type="number" min={1} max={100} step={1} value={rankLimit} onChange={event => setRankLimit(Number(event.target.value))} /><small>{t("The backend selects the latest READY version of each active scenario. Limit applies only to automatic selection.", "Backend chọn phiên bản READY mới nhất của từng scenario đang hoạt động. Giới hạn chỉ áp dụng khi tự chọn.")}</small></label>}
          {rankSource === "versions" && <label className="ops-span-2">{t("Scenario version UUIDs (up to 100)", "UUID phiên bản scenario (tối đa 100)")}<textarea rows={3} value={rankVersionIds} onChange={event => setRankVersionIds(event.target.value)} placeholder={t("One UUID per line, or separated by commas", "Mỗi dòng một UUID, hoặc ngăn cách bằng dấu phẩy")} /><small>{t("Explicit IDs also allow historical versions to be analyzed. Ranking does not publish versions or create a campaign.", "ID chỉ định cho phép phân tích cả phiên bản lịch sử. Xếp hạng không xuất bản phiên bản hoặc tạo campaign.")}</small></label>}
          <label>{t("Random seed (32-bit integer)", "Seed ngẫu nhiên (số nguyên 32 bit)")}<input type="number" step={1} min={-2147483648} max={2147483647} value={rankSeed} onChange={event => setRankSeed(event.target.value)} /></label>
          <label>{t("Risk weight", "Trọng số rủi ro")}<input type="number" min={0} max={1} step={0.05} value={riskWeight} onChange={event => setRiskWeight(Number(event.target.value))} /></label>
          <label>{t("Diversity weight", "Trọng số đa dạng")}<input type="number" min={0} max={1} step={0.05} value={diversityWeight} onChange={event => setDiversityWeight(Number(event.target.value))} /><small>{t("Risk and diversity weights are independent inputs (0–1); the backend normalizes their sum. Both zero uses 0.55 / 0.45.", "Hai trọng số độc lập (0–1); backend chuẩn hóa theo tổng. Cả hai bằng 0 sẽ dùng 0.55 / 0.45.")}</small></label>
        </div>
        <p className="ops-note">{strategies.find(item => item.id === strategy)?.description}</p>
        <div className="ops-actions">
          <button className="btn btn-primary" disabled={!rankInputsValid || pending("rank") || pending("apply-rank")} onClick={rankCampaign}>
            {pending("rank") ? spinner : <Icon name="priority" />}{t("Calculate ranking", "Tính thứ tự ưu tiên")}
          </button>
          {rank && canManage && rankSource === "campaign" && <button className="btn btn-secondary" disabled={pending("rank") || pending("apply-rank")} onClick={applyRank}>
            {pending("apply-rank") ? spinner : <Icon name="check" />}{t("Save order to campaign", "Lưu thứ tự vào campaign")}
          </button>}
          {rankSource === "campaign" && selected && !canRankCampaign && selected.scenarioVersionIds.length > 0
            && <button className="btn btn-secondary" onClick={() => analyzeSavedVersions(selected)}>
              {t("Analyze saved version IDs", "Phân tích theo ID phiên bản đã lưu")}
            </button>}
        </div>
        {rankSource === "campaign" && selected && !canRankCampaign && <p className="ops-note">
          {orderConflicts.includes(selected.id)
            ? t("Refresh to check whether the campaign order can still be edited.", "Làm mới để kiểm tra còn có thể sửa thứ tự của campaign hay không.")
            : t("This campaign’s execution order is locked.", "Thứ tự thực thi của campaign này đã bị khóa.")}
        </p>}
        {rankSource === "campaign" && selected && <div className="ops-section-space">
          <h4>{t("Saved execution order", "Thứ tự thực thi đã lưu")}</h4>
          <p className="ops-note">{t("Strategy", "Chiến lược")} · {strategies.find(item => item.id === selected.strategy)?.label ?? selected.strategy}</p>
          {savedOrder}
        </div>}
        {rank && <div className="ops-ranking">
          <p className="ops-note">{t("Ranking", "Lần xếp hạng")} {rank.runId} · {safeDate(rank.createdAt, locale)} · {rank.ordered.length} {t("versions", "phiên bản")}</p>
          <div className="ops-metrics"><div><span>APFD ({t("estimate", "ước lượng")})</span><strong>{rank.metrics.apfdEstimate.toFixed(3)}</strong></div><div><span>APFDc ({t("estimate", "ước lượng")})</span><strong>{rank.metrics.apfdcEstimate.toFixed(3)}</strong></div><div><span>{t("Early faults (estimate)", "Lỗi sớm (ước lượng)")}</span><strong>{rank.metrics.faultsFoundEarlyEstimate} / {rank.metrics.faultsTotalEstimate}</strong></div><div><span>{t("Suite duration (estimate)", "Thời gian bộ test (ước lượng)")}</span><strong>{rank.metrics.estimatedSuiteMinutes.toFixed(1)} min</strong></div></div><p className="ops-callout">{rank.metrics.note}</p>
          <div className="ops-table-scroll"><table className="ops-table"><thead><tr><th>#</th><th>Scenario</th><th>{t("Severity / failure signal", "Mức độ / tín hiệu lỗi")}</th><th>{t("Score", "Điểm")}</th><th>{t("Estimated cost", "Chi phí ước lượng")}</th><th>{t("Rationale", "Lý do")}</th></tr></thead><tbody>{rank.ordered.map(item => <tr key={item.scenarioVersionId}><td>{item.rank}</td><td><b>{item.scenarioName}</b><small>{item.scenarioCode} · {item.category}</small><small>{item.mapName ?? "—"} · {item.weatherPreset ?? "—"}</small><small>{item.scenarioVersionId}</small></td><td>{item.severity}<small>{item.failureSignalEstimate} {t("estimated signals", "tín hiệu ước lượng")}</small></td><td>{item.score.toFixed(3)}</td><td>{item.estimatedCostMinutes.toFixed(1)} min</td><td>{item.rationale}</td></tr>)}</tbody></table></div>
          <details><summary>{t("Feature names and distance matrix", "Đặc trưng và ma trận khoảng cách")}</summary>{rank.distanceMatrix === null && <p className="ops-note">{t("The backend omits the distance matrix for suites with more than 40 versions.", "Backend không trả ma trận khoảng cách cho bộ test có hơn 40 phiên bản.")}</p>}<pre className="ops-json">{pretty({ featureNames: rank.featureNames, distanceMatrix: rank.distanceMatrix })}</pre></details>
          <details className="ops-section-space"><summary>{t("Full ranking response", "Phản hồi xếp hạng đầy đủ")}</summary><pre className="ops-json">{pretty({ ...rank, requestScope: undefined })}</pre></details>
        </div>}
      </section> : <>
        <section className="card ops-panel"><div className="ops-panel-heading"><div><h3>{t("Campaign library", "Danh sách campaign")}</h3><p>{t("Select a campaign to inspect its versioned scenarios and runs.", "Chọn campaign để xem phiên bản scenario và các run.")}</p></div><label className="ops-search"><Icon name="search" /><input placeholder={t("Search name, code or status…", "Tìm tên, mã hoặc trạng thái…")} value={campaignFilter} onChange={event => setCampaignFilter(event.target.value)} /></label></div>
          <div className="ops-table-scroll"><table className="ops-table"><thead><tr><th>{t("Campaign", "Campaign")}</th><th>{t("Status", "Trạng thái")}</th><th>{t("Scenarios / SUT", "Scenario / SUT")}</th><th>{t("Progress", "Tiến độ")}</th><th>{t("Estimate", "Ước lượng")}</th><th>{t("Actions", "Thao tác")}</th></tr></thead><tbody>{visibleCampaigns.map(campaign => <tr key={campaign.id} className={campaign.id === campaignId ? "selected" : ""}><td><button className="ops-text-button" onClick={() => chooseCampaign(campaign.id)}>{campaign.name}</button><small>{campaign.code} · {campaign.owner}</small></td><td><span className={`ops-status ${campaign.status === "Completed" ? "good" : ""}`}>{campaignStatusLabel(campaign)}</span></td><td>{campaign.scenarioVersionIds.length} {t("versions", "phiên bản")}<small>{campaign.sut.type} · {campaign.sut.behavior}</small></td><td><div className="ops-progress"><span style={{ width: `${Math.min(100, Math.max(0, campaign.progress))}%` }} /></div><small>{campaign.progress}% · PASS {campaign.passRate}% · {campaign.failedRuns} {t("failed", "lỗi")}</small></td><td>{campaign.estimatedDuration}<small>{t("Content-based estimate", "Ước lượng theo nội dung")}</small></td><td><div className="ops-actions"><button className="btn btn-secondary" onClick={() => openRuns(campaign.id)}><Icon name="eye" />{t("Runs", "Run")}</button>{canManage && editable(campaign) && <button className="btn btn-secondary" onClick={() => openBuilder(campaign)}>{t("Edit", "Sửa")}</button>}{canManage && canStartCampaign(campaign) && <button className="btn btn-primary" disabled={pending(campaignExecutionKey(campaign))} onClick={() => startCampaign(campaign)}>{pending(campaignExecutionKey(campaign)) ? spinner : <Icon name="play" />}{t("Start", "Chạy")}</button>}
          {canManage && canRerunCampaign(campaign) && <button className="btn btn-secondary" disabled={pending(campaignExecutionKey(campaign))} onClick={() => { setRerunTarget(campaign); setRerunAccepted(false); }}>{t("Rerun…", "Chạy lại…")}</button>}
          {canManage && cancellable(campaign) && <button className="btn btn-danger" disabled={pending(campaignExecutionKey(campaign))} onClick={() => { setCancelError(""); setCancelTarget(campaign); }}>{t("Cancel campaign", "Hủy campaign")}</button>}</div></td></tr>)}</tbody></table></div>{!loading && !visibleCampaigns.length && <div className="ops-empty">{campaignFilter ? t("No campaign matches your search.", "Không có campaign khớp tìm kiếm.") : t("No campaigns yet. Build a campaign from published READY scenario versions.", "Chưa có campaign. Hãy tạo từ các phiên bản scenario READY đã xuất bản.")}</div>}
        </section>
        {selected && <section className="card ops-panel"><div className="ops-panel-heading"><div><span className="ops-eyebrow">{selected.code}</span><h3>{selected.name}</h3><p>{selected.description || t("No description provided.", "Chưa có mô tả.")}</p></div><span className="ops-status">{campaignStatusLabel(selected)}</span></div><dl className="ops-facts"><div><dt>SUT</dt><dd>{selected.sut.type} / {selected.sut.behavior}</dd></div><div><dt>CARLA</dt><dd>{selected.sut.carlaVersion}</dd></div><div><dt>{t("Strategy", "Chiến lược")}</dt><dd>{selected.strategy}</dd></div><div><dt>{t("Created", "Ngày tạo")}</dt><dd>{safeDate(selected.createdAt, locale)}</dd></div><div><dt>{t("Started", "Bắt đầu")}</dt><dd>{safeDate(selected.startedAt, locale)}</dd></div><div><dt>{t("Runs", "Run")}</dt><dd>{selected.runCount}</dd></div>
          <div><dt>{t("Repetitions per scenario", "Số lần lặp mỗi kịch bản")}</dt><dd>{selected.iterations ?? "—"}</dd></div>
          <div><dt>{t("Base seed", "Seed gốc")}</dt><dd>{selected.baseSeed ?? (selected.baseSeed === null ? t("Scenario seed", "Seed của kịch bản") : "—")}</dd></div>
        </dl>{savedOrder}
          {!hasRunConfiguration(selected) && <p className="ops-callout">
            {t("This backend version does not report campaign repetitions or base seed.", "Phiên bản backend này chưa trả số lần lặp hoặc seed gốc của campaign.")}
            {canManage && selected.runCount > 0 && t(" Rerunning with retained history requires the current backend.", " Cần backend hiện hành để chạy lại campaign và giữ lịch sử.")}
          </p>}
          {isCampaignPage && <div className="ops-actions ops-section-space">
            {canRankCampaign ? <button className="btn btn-secondary" onClick={() => {
              setRankSource("campaign"); setRank(null); onNavigate?.("priority");
            }}><Icon name="priority" />{t("Prioritize this suite", "Ưu tiên bộ test")}</button>
              : selected.scenarioVersionIds.length > 0 && <button className="btn btn-secondary" onClick={() => {
                analyzeSavedVersions(selected); onNavigate?.("priority");
              }}><Icon name="priority" />{t("Analyze saved version IDs", "Phân tích theo ID phiên bản đã lưu")}</button>}
          </div>}
          <details className="ops-section-space"><summary>{t("Full campaign details", "Chi tiết campaign đầy đủ")}</summary><pre className="ops-json">{pretty(selected)}</pre></details>
        </section>}
        {isExecutionPage && selected && <section className="card ops-panel" ref={runsPanelRef}>
          <div className="ops-panel-heading"><div><h3>{t("Scenario runs", "Các run scenario")}</h3><p>{t("The list includes previous attempts. Active runs refresh about every 15 seconds while this tab is visible.", "Danh sách gồm cả các lần thử trước. Các lượt đang hoạt động được cập nhật khoảng 15 giây một lần khi tab đang mở.")}</p></div>{onNavigate && <button className="btn btn-secondary" onClick={() => onNavigate("nodes")}><Icon name="nodes" />{t("Worker status", "Trạng thái worker")}</button>}</div>
          {hasWorkerStopPending && <p className="ops-callout" role="status">
            <strong>{t("Waiting for worker confirmation.", "Đang chờ worker xác nhận.")}</strong>{" "}
            {t("Runs already claimed or running will update when the backend receives their final status.",
              "Các lượt đã được nhận hoặc đang chạy sẽ cập nhật khi backend nhận được trạng thái cuối cùng.")}
          </p>}
          {runsLoading && <div className="ops-loading">{spinner}{t("Loading runs…", "Đang tải run…")}</div>}
          {hasRunConfiguration(selected) && campaignRuns.some(run => run.iteration == null) && <p className="ops-callout">
            {t("The backend did not return an iteration number for every run.", "Backend chưa trả số lần lặp cho tất cả các lượt chạy.")}
          </p>}
          <div className="ops-table-scroll"><table className="ops-table">
            <thead><tr><th>Scenario</th><th>{t("Iteration", "Lần lặp")}</th><th>{t("State", "Trạng thái")}</th><th>{t("Verdict", "Kết luận")}</th><th>Seed</th><th>{t("Started / finished", "Bắt đầu / kết thúc")}</th><th>{t("Evidence", "Bằng chứng")}</th></tr></thead>
            <tbody>{campaignRuns.map(run => <tr key={run.id} className={runId === run.id ? "selected" : ""}>
              <td><b>{run.scenarioName}</b><small>#{run.sortOrder + 1} · {run.scenarioCode} · v{run.versionNumber} · {run.category}</small><small>{run.mapName ?? "—"} · {run.weatherPreset ?? "—"}</small>
                {waitingForWorker(run) && <small>{t("Waiting for worker to stop", "Đang chờ worker dừng lượt chạy")}</small>}
                {run.errorMessage && <p className="ops-run-error">{run.errorMessage}</p>}
              </td>
              <td>{run.iteration ?? "—"}{run.attempt != null && (run.attempt > 1 || run.isCurrent === false) && <small>{t("Attempt", "Lần thử")} {run.attempt}</small>}</td>
              <td><span className={`ops-status ${activeRun(run) ? "active" : ""}`}>{run.status === "Cancelled" ? t("Cancelled", "Đã hủy") : run.status}</span>{run.isCurrent === false && <small>{t("Previous attempt", "Lần thử trước")}</small>}</td>
              <td><span className={`ops-verdict ${run.verdict?.toLowerCase() ?? "pending"}`}>{run.verdict ?? (run.status === "Cancelled" ? t("Not evaluated", "Chưa đánh giá") : t("Pending", "Chưa có"))}</span></td>
              <td>{run.seed ?? (selected.baseSeed === null ? t("Scenario seed", "Seed của kịch bản") : "—")}</td>
              <td>{safeDate(run.startedAt, locale)}<small>{safeDate(run.finishedAt, locale)}</small></td>
              <td>
                <div className="ops-actions">
                  <button className="btn btn-secondary" onClick={() => setRunId(run.id)}><Icon name="eye" />{t("Inspect", "Xem chi tiết")}</button>
                  {canManage && !campaignCancelled && run.isCurrent !== false && <button className="btn btn-secondary" disabled={pending(`rerun-run-${run.id}`)} onClick={() => rerunRun(run)}>
                    {pending(`rerun-run-${run.id}`) ? spinner : <Icon name="refresh" />}{t("Rerun run", "Chạy lại lượt này")}
                  </button>}
                </div>
                {rerunErrors[run.id] && <p className="ops-run-error" role="alert">{rerunErrors[run.id]}</p>}
              </td>
            </tr>)}</tbody>
          </table></div>
          {!runsLoading && !campaignRuns.length && <div className="ops-empty">{selected.status === "Cancelled" ? t("This campaign was cancelled before any runs were created.", "Campaign đã bị hủy trước khi tạo lượt chạy.") : t("No runs exist for this campaign. Start the campaign, then activate the worker to execute queued runs.", "Campaign chưa có run. Hãy chạy campaign, rồi kích hoạt worker để thực thi run trong hàng đợi.")}</div>}
        </section>}
        {isExecutionPage && selectedRun && <section className="card ops-panel">{resultLoading && !result ? <div className="ops-loading">{spinner}{t("Loading oracle result…", "Đang tải kết quả Oracle…")}</div> : result && <><div className="ops-panel-heading"><div><span className="ops-eyebrow">{t("ACTUAL BACKEND RESULT", "KẾT QUẢ THỰC TẾ BACKEND")}</span><h3>{result.scenarioName} · v{result.versionNumber}</h3><p>{result.campaignCode ?? result.campaignName} · {result.scenarioCode} · {selectedRun.status}</p></div><span className={`ops-verdict large ${result.verdict?.toLowerCase() ?? "pending"}`}>{result.verdict ?? (selectedRun.status === "Cancelled" ? t("Not evaluated", "Chưa đánh giá") : t("Awaiting oracle", "Đợi Oracle"))}</span></div><dl className="ops-facts"><div><dt>Run ID</dt><dd className="ops-id">{result.runId}</dd></div>
          <div><dt>{t("Iteration", "Lần lặp")}</dt><dd>{result.iteration ?? selectedRun.iteration ?? "—"}</dd></div>
          <div><dt>{t("Attempt", "Lần thử")}</dt><dd>{result.attempt ?? selectedRun.attempt ?? "—"}</dd></div>
          <div><dt>{t("Duration", "Thời gian")}</dt><dd>{result.durationS === null ? "—" : `${result.durationS.toFixed(2)} s`}</dd></div><div><dt>{t("Outcome", "Kết quả thực thi")}</dt><dd>{result.outcome ?? "—"}</dd></div><div><dt>{t("Infrastructure retries", "Lần thử lại hạ tầng")}</dt><dd>{result.infraRetryCount}</dd></div><div><dt>{t("Telemetry received", "Đã nhận telemetry")}</dt><dd>{safeDate(result.telemetryReceivedAt, locale)}</dd></div><div><dt>{t("Started / finished", "Bắt đầu / kết thúc")}</dt><dd>{safeDate(result.startedAt, locale)}<br />{safeDate(result.finishedAt, locale)}</dd></div><div><dt>Seed</dt><dd>{result.seed ?? (selected?.baseSeed === null ? t("Scenario seed", "Seed của kịch bản") : "—")}</dd></div><div><dt>{t("Content hash", "Mã băm nội dung")}</dt><dd className="ops-id">{selectedRun.contentHash ?? "—"}</dd></div></dl>
          <RunArtifacts key={json([page, result.runId, result.telemetryReceivedAt, result.infraRetryCount])} api={api} result={result} />
          <RunTelemetryPanel key={json([result.runId, result.telemetryReceivedAt, result.infraRetryCount])} runId={result.runId}
            available={Boolean(result.telemetryReceivedAt)} loadRecording={api.runTelemetry} />
          {!result.evaluations.length && <div className="ops-callout">
            {waitingForWorker(selectedRun)
              ? t("Waiting for the worker to confirm that this run has stopped.", "Đang chờ worker xác nhận lượt này đã dừng.")
              : result.status === "Cancelled"
                ? result.outcome === "CANCELLED"
                  ? t("The worker confirmed this run was stopped. Recorded evidence is available when uploaded.", "Worker đã xác nhận lượt này đã dừng. Có thể xem bằng chứng đã ghi sau khi tải lên.")
                  : t("This run was cancelled before execution.", "Lượt này đã bị hủy trước khi thực thi.")
                : t("No oracle evaluation is available yet. Queued/running runs have no verdict; inspect worker logs if progress stops.", "Chưa có đánh giá Oracle. Run đang đợi/đang chạy chưa có kết luận; hãy xem nhật ký worker nếu tiến độ dừng.")}
          </div>}
          <RunOracleEvaluations key={json([page, result.runId])} result={result}
            originalOracleConfigId={selected?.oracleConfigId} loadConfigs={api.listOracleConfigs}
            canReevaluate={canManage && finishedRun(selectedRun) && selectedRun.status !== "Cancelled"}
            reevaluating={pending(reevaluationKey(result.runId))} onReevaluate={oracleConfigId => reevaluateRun(result, oracleConfigId)} />
          <details className="ops-section-space"><summary>{t("Raw result JSON", "JSON kết quả đầy đủ")}</summary><pre className="ops-json">{pretty(result)}</pre></details>
        </>}
          {resultError?.runId === selectedRun.id && <div className="ops-message ops-error" role="alert">{resultError.message}</div>}
          {(previousRun || newerRun) && <div className="ops-actions ops-section-space">
            {previousRun && <button className="btn btn-secondary" onClick={() => setRunId(previousRun.id)}>{t("Previous run", "Lượt chạy trước")}</button>}
            {newerRun && <button className="btn btn-secondary" onClick={() => setRunId(newerRun.id)}>{t("Newer run", "Lượt chạy mới hơn")}</button>}
          </div>}
        </section>}
      </>}
    </>}
    <footer className="ops-footer"><span>AutoScenarioX · {t("Team backend", "Backend của nhóm")}</span><span>{updatedAt && `${t("Updated", "Cập nhật")} ${safeDate(updatedAt, locale)}`}</span></footer>

    {builderOpen && <dialog ref={builderDialogRef} className="modal-backdrop ops-modal-backdrop create-dialog-backdrop" aria-labelledby="campaign-builder-title" onCancel={event => { event.preventDefault(); if (!pending("save-campaign")) setBuilderOpen(false); }}><form className="modal ops-builder" onSubmit={saveCampaign} aria-busy={pending("save-campaign")} aria-label={t("Campaign builder", "Tạo campaign")}><div className="modal-head"><div><h2 id="campaign-builder-title">{form.id ? t("Edit campaign", "Chỉnh sửa campaign") : t("Build a campaign", "Tạo campaign")}</h2><p>{form.suiteLocked ? t("Runs already exist. Update campaign metadata and SUT settings; the scenario list is locked by the backend.", "Campaign đã có run. Cập nhật thông tin và SUT; backend đã khóa danh sách scenario.") : t("Choose published READY versions and save the SUT configuration to the backend.", "Chọn phiên bản READY đã xuất bản và lưu cấu hình SUT vào backend.")}</p></div><button type="button" className="icon-button" aria-label={t("Close", "Đóng")} disabled={pending("save-campaign")} onClick={() => setBuilderOpen(false)}><Icon name="close" /></button></div>
      <div className="ops-form-grid"><label>{t("Campaign name", "Tên campaign")}<input name="campaignName" disabled={pending("save-campaign")} required minLength={3} maxLength={120} value={form.name} onChange={event => setForm(current => ({ ...current, name: event.target.value }))} /></label><label>{t("Strategy", "Chiến lược")}<select disabled={pending("save-campaign")} value={form.strategy} onChange={event => setForm(current => ({ ...current, strategy: event.target.value }))}>{strategies.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label><label className="ops-span-2">{t("Description", "Mô tả")}<textarea disabled={pending("save-campaign")} rows={2} value={form.description} onChange={event => setForm(current => ({ ...current, description: event.target.value }))} /></label><label>{t("SUT agent", "Tác nhân SUT")}<select disabled={pending("save-campaign")} value={form.sutType} onChange={event => setForm(current => ({ ...current, sutType: event.target.value }))}><option value="behavior_agent">Behavior Agent</option><option value="autopilot">Traffic Manager Autopilot</option></select></label><label>{t("Driving behavior", "Hành vi lái xe")}<select value={form.sutBehavior} onChange={event => setForm(current => ({ ...current, sutBehavior: event.target.value }))} disabled={pending("save-campaign") || form.sutType === "autopilot"}><option value="cautious">{t("Cautious", "Thận trọng")}</option><option value="normal">{t("Normal", "Bình thường")}</option><option value="aggressive">{t("Aggressive", "Quyết liệt")}</option></select></label><label className="ops-span-2">{t("SUT CARLA version", "Phiên bản CARLA của SUT")}<input disabled={pending("save-campaign")} required maxLength={32} value={form.sutCarlaVersion} onChange={event => setForm(current => ({ ...current, sutCarlaVersion: event.target.value }))} /><small>{t("Stored on the campaign. The existing recorder requires a matching CARLA installation and currently targets 0.9.16.", "Được lưu vào campaign. Recorder cần bản cài CARLA tương ứng và hiện hướng tới 0.9.16.")}</small></label></div><p className="ops-note"> {t("The worker executes the selected Ego controller with Low graphics quality.", "Worker thực thi bộ điều khiển Ego đã chọn với chất lượng đồ họa Low.")}</p>
      <div className="ops-form-grid">
        <div>
          <label>{t("Repetitions", "Số lần lặp")}
            <input name="iterations" type="number" required min={1} max={MAX_ITERATIONS} step={1}
              value={form.iterations} disabled={form.suiteLocked || pending("save-campaign")} aria-invalid={!iterationsValid}
              aria-describedby="campaign-repetitions-hint"
              onChange={event => setForm(current => ({ ...current, iterations: event.target.value }))} />
          </label>
          <small id="campaign-repetitions-hint" className={iterationsValid ? "ops-note" : "ops-run-error"}>
            {form.suiteLocked
              ? t("Repetitions and seed are locked for this campaign.", "Số lần lặp và seed đã bị khóa với campaign này.")
              : t("Enter a whole number from 1 to 20 per scenario version.", "Nhập số nguyên từ 1 đến 20 cho mỗi phiên bản scenario.")}
          </small>
        </div>
        <div>
          <label>{t("Seed (optional)", "Seed (tùy chọn)")}
            <input name="baseSeed" type="number" min={0} max={maxBaseSeed} step={1}
              value={form.baseSeed} disabled={form.suiteLocked || pending("save-campaign")} aria-invalid={!baseSeedValid}
              aria-describedby="campaign-seed-hint"
              onChange={event => setForm(current => ({ ...current, baseSeed: event.target.value }))} />
          </label>
          <small id="campaign-seed-hint" className={baseSeedValid ? "ops-note" : "ops-run-error"}>
            {baseSeedValid
              ? t("Leave blank to use each scenario's seed. A custom seed increases by 1 on each repetition.", "Để trống để dùng seed của từng scenario. Seed tùy chỉnh tăng thêm 1 ở mỗi lần lặp.")
              : t(`Enter a whole number from 0 to ${maxBaseSeed.toLocaleString(locale)} for this repetition count.`,
                `Nhập số nguyên từ 0 đến ${maxBaseSeed.toLocaleString(locale)} với số lần lặp hiện tại.`)}
          </small>
        </div>
      </div>
      <label className="ops-oracle-select">{t("Oracle configuration", "Cấu hình Oracle")}
        <select disabled={form.suiteLocked || pending("save-campaign") || pending("oracle-options")} value={form.oracleConfigId}
          onChange={event => setForm(current => ({ ...current, oracleConfigId: event.target.value }))}>
          {!form.id && <option value="">{t("Use active default", "Dùng mặc định đang hoạt động")}</option>}
          {form.id && !form.oracleConfigId && <option value="">{t("Keep assigned configuration", "Giữ cấu hình đã gán")}</option>}
          {form.oracleConfigId && !oracles.some(config => config.id === form.oracleConfigId) && <option value={form.oracleConfigId}>{form.oracleConfigId}</option>}
          {oracles.map(config => <option key={config.id} value={config.id}>{config.name} · v{config.version}</option>)}
        </select>
        <small>{t("The first run pins this version to the campaign.", "Lượt chạy đầu tiên sẽ cố định phiên bản Oracle của campaign.")}</small>
      </label>
      <p className="ops-note">
        <strong>{t("Estimated runs", "Tổng lượt dự kiến")}</strong>{" "}
        <output aria-label={t("Estimated runs", "Tổng lượt dự kiến")}>
          {iterationsValid ? (form.scenarioVersionIds.length * iterations).toLocaleString(locale) : "—"}
        </output>
      </p>
      {!form.suiteLocked && <fieldset className="ops-ready-picker" disabled={pending("save-campaign")} aria-busy={readyLoading}><legend>{t("Ready for testing", "Sẵn sàng kiểm thử")}</legend><div className="ops-ready-filters"><label>{t("Search", "Tìm kiếm")}<input value={readyQuery} onChange={event => { setReadyQuery(event.target.value); setReadyPageNumber(1); }} placeholder={t("Scenario name / code", "Tên / mã scenario")} /></label><label>{t("Map", "Bản đồ")}<select value={readyMap} onChange={event => { setReadyMap(event.target.value); setReadyPageNumber(1); }}><option value="">{t("All maps", "Tất cả bản đồ")}</option>{maps.map(map => <option key={map.mapName}>{map.mapName}</option>)}</select></label><label>{t("Category", "Loại scenario")}<select value={readyCategory} onChange={event => { setReadyCategory(event.target.value); setReadyPageNumber(1); }}><option value="">{t("All categories", "Tất cả loại")}</option>{categories.map(category => <option key={category}>{category}</option>)}</select></label><label>{t("Versions per page", "Số phiên bản mỗi trang")}<select value={readyPageSize} onChange={event => { setReadyPageSize(Number(event.target.value)); setReadyPageNumber(1); }}>{[12, 24, 48, 100].map(size => <option key={size} value={size}>{size}</option>)}</select></label><label className="ops-span-2">{t("Scenario ID (optional UUID)", "ID scenario (UUID, tùy chọn)")}<input value={readyScenarioId} pattern="[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}" onChange={event => { setReadyScenarioId(event.target.value); setReadyPageNumber(1); }} placeholder={t("Restrict results to one scenario", "Chỉ lấy phiên bản của một scenario")} /></label></div>
        {readyScenarioId.trim() && !uuidPattern.test(readyScenarioId.trim()) && <p className="ops-run-error">{t("Enter a complete valid scenario UUID to filter by ID.", "Nhập UUID scenario đầy đủ và hợp lệ để lọc theo ID.")}</p>}
        {readyError && <p className="ops-message ops-error" role="alert">{readyError}</p>}
        {readyLoading ? <div className="ops-loading" role="status">{spinner}{t("Finding READY versions…", "Đang tìm phiên bản READY…")}</div> : <div className="ops-ready-list">{readyPage?.items.map(item => <label key={item.scenarioVersionId} className={`ops-ready-card ${form.scenarioVersionIds.includes(item.scenarioVersionId) ? "selected" : ""}`}><input type="checkbox" checked={form.scenarioVersionIds.includes(item.scenarioVersionId)} disabled={!form.scenarioVersionIds.includes(item.scenarioVersionId) && form.scenarioVersionIds.length >= 100} onChange={event => setForm(current => ({ ...current, scenarioVersionIds: event.target.checked ? [...current.scenarioVersionIds, item.scenarioVersionId] : current.scenarioVersionIds.filter(id => id !== item.scenarioVersionId) }))} /><span><b>{item.scenarioName} <em>v{item.versionNumber}</em></b><small>{item.scenarioCode} · {item.category}</small><small>{item.mapName} · {item.weatherPreset} · {item.actorCount} {t("actors", "actor")} · {item.eventCount} {t("events", "sự kiện")}</small><small>{item.egoBlueprint ?? "—"}{item.speedLimitKmh !== null ? ` · ${item.speedLimitKmh} km/h` : ""}</small><small>{item.npcVehicleCount ?? 0} NPC · {item.pedestrianCount ?? 0} {t("pedestrians", "người đi bộ")} · {item.eventTypes.join(", ") || "—"}</small><small>{safeDate(item.publishedAt, locale)} · {t("Latest READY", "READY mới nhất")}</small></span><span className="ops-status good">READY</span></label>)}</div>}
        {readyPage?.items.length === 0 && <div className="ops-empty">{t("No READY version matches. Publish a valid scenario version or adjust the filters.", "Không có phiên bản READY phù hợp. Hãy xuất bản phiên bản scenario hợp lệ hoặc đổi bộ lọc.")}</div>}
        {readyPage && <div className="ops-pagination"><span>{readyPage.totalCount} {t("matches", "kết quả")}</span><button type="button" className="btn btn-secondary" aria-label={t("Previous page", "Trang trước")} disabled={readyLoading || readyPageNumber <= 1} onClick={() => setReadyPageNumber(value => value - 1)}>←</button><span>{readyPageNumber} / {Math.max(1, readyPage.totalPages)}</span><button type="button" className="btn btn-secondary" aria-label={t("Next page", "Trang sau")} disabled={readyLoading || readyPageNumber >= readyPage.totalPages} onClick={() => setReadyPageNumber(value => value + 1)}>→</button></div>}
      </fieldset>}
      <div className="ops-selection"><h4>{t("Execution order", "Thứ tự thực thi")} · {form.scenarioVersionIds.length} / 100</h4>{form.scenarioVersionIds.map((id, index) => <div className="ops-selection-row" key={id}><b>{index + 1}</b><span>{versionLabel(id)}</span><button type="button" disabled={pending("save-campaign") || form.suiteLocked || index === 0} aria-label={t("Move up", "Đưa lên")} onClick={() => moveVersion(index, -1)}>↑</button><button type="button" disabled={pending("save-campaign") || form.suiteLocked || index === form.scenarioVersionIds.length - 1} aria-label={t("Move down", "Đưa xuống")} onClick={() => moveVersion(index, 1)}>↓</button><button type="button" disabled={pending("save-campaign") || form.suiteLocked} aria-label={t("Remove scenario", "Bỏ scenario")} onClick={() => setForm(current => ({ ...current, scenarioVersionIds: current.scenarioVersionIds.filter(value => value !== id) }))}>×</button></div>)}{!form.scenarioVersionIds.length && <p className="ops-note">{t("Select at least one version above.", "Chọn ít nhất một phiên bản phía trên.")}</p>}</div>
      {error && <div className="ops-message ops-error" role="alert">{error}</div>}<div className="modal-actions"><button type="button" className="btn btn-secondary" disabled={pending("save-campaign")} onClick={() => setBuilderOpen(false)}>{t("Cancel", "Hủy")}</button><button className="btn btn-primary" type="submit" disabled={!canSaveCampaign || pending("save-campaign")}>{pending("save-campaign") ? spinner : <Icon name="check" />}{t("Save campaign", "Lưu campaign")}</button></div>
    </form></dialog>}
    {cancelTarget && <dialog ref={cancelDialogRef} className="modal-backdrop ops-modal-backdrop create-dialog-backdrop" aria-labelledby="cancel-campaign-title" aria-describedby="cancel-campaign-description" onCancel={event => {
      event.preventDefault();
      if (!cancelling) setCancelTarget(null);
    }}>
      <section className="modal ops-confirm" aria-busy={cancelling}>
        <div className="modal-head"><h2 id="cancel-campaign-title">{t("Cancel campaign?", "Hủy campaign?")}</h2></div>
        <p id="cancel-campaign-description">{t(`Cancel “${cancelTarget.name}”? Queued runs will be cancelled. Runs already claimed or running stay active until the worker reports their final status. Completed results are kept.`, `Hủy “${cancelTarget.name}”? Các lượt trong hàng chờ sẽ bị hủy. Các lượt đã được nhận hoặc đang chạy giữ trạng thái hiện tại cho đến khi worker báo trạng thái cuối cùng. Kết quả đã hoàn tất được giữ lại.`)}</p>
        {cancelError && <div className="ops-message ops-error" role="alert">{cancelError}</div>}
        <div className="modal-actions">
          <button type="button" className="btn btn-secondary" data-keep-campaign disabled={cancelling} onClick={() => setCancelTarget(null)}>{t("Keep campaign", "Giữ campaign")}</button>
          <button type="button" className="btn btn-danger" disabled={!canManage || cancelling} onClick={() => void confirmCancellation()}>
            {cancelling && spinner}{cancelling ? t("Cancelling…", "Đang hủy…") : t("Confirm cancellation", "Xác nhận hủy")}
          </button>
        </div>
      </section>
    </dialog>}
    {rerunTarget && <div className="modal-backdrop"><section className="modal ops-confirm" role="dialog" aria-modal="true" aria-labelledby="rerun-title"><div className="modal-head"><div><span className="ops-eyebrow">{t("PRESERVES RUN HISTORY", "GIỮ NGUYÊN LỊCH SỬ RUN")}</span><h2 id="rerun-title">{t("Rerun campaign?", "Chạy lại campaign?")}</h2></div></div><p>{t(`A new attempt will be queued for “${rerunTarget.name}”. Its ${rerunTarget.runCount} existing runs, Oracle evaluations, video and telemetry remain available. The new runs link to the previous attempt.`, `Lần chạy mới sẽ được tạo cho “${rerunTarget.name}”. ${rerunTarget.runCount} run hiện tại, đánh giá Oracle, video và telemetry được giữ lại. Run mới có liên kết tới lần trước.`)}</p><p className="ops-callout">{t("A CARLA worker must execute the new queued runs.", "Worker CARLA cần thực thi các run mới trong hàng đợi.")}</p><label className="ops-check"><input type="checkbox" checked={rerunAccepted} onChange={event => setRerunAccepted(event.target.checked)} />{t("I want to create another attempt and keep the existing evidence.", "Tôi muốn tạo lần chạy mới và giữ lại bằng chứng hiện tại.")}</label>{error && <div className="ops-message ops-error">{error}</div>}<div className="modal-actions"><button className="btn btn-secondary" disabled={pending(campaignExecutionKey(rerunTarget))} onClick={() => setRerunTarget(null)}>{t("Cancel", "Hủy")}</button><button className="btn btn-primary" disabled={!rerunAccepted || pending(campaignExecutionKey(rerunTarget))} onClick={() => startCampaign(rerunTarget, true)}>{pending(campaignExecutionKey(rerunTarget)) ? spinner : <Icon name="refresh" />}{t("Queue a new attempt", "Tạo lần chạy mới")}</button></div></section></div>}
  </div>;
}
