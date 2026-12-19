import { useCallback, useEffect, useRef, useState } from "react";
import { useAsyncAction } from "../hooks/useAsyncAction";
import { useLocale } from "../localeContext";
import type { ManagedWorker } from "../services/teamAdministration";
import { TeamApiError } from "../services/teamClient";
import type { TeamApiClient } from "../services/teamContracts";
import { pollWhileVisible } from "../utils/pollWhileVisible";

const runtimePath = "/api/v1/workers/local-runtime";
const states = ["Unavailable", "Stopped", "Starting", "Running", "Failed"] as const;
type RuntimeState = typeof states[number];

interface WorkerRuntime {
  state: RuntimeState;
  workerId: string | null;
  startedAt: string | null;
  message: string | null;
}

const unavailable: WorkerRuntime = { state: "Unavailable", workerId: null, startedAt: null, message: null };

function isUnavailable(error: unknown) {
  return error instanceof TeamApiError && (error.status === 404 || error.status === 405);
}

function readRuntime(runtime: WorkerRuntime) {
  if (!runtime || !states.includes(runtime.state)) {
    throw new Error("The backend returned an invalid local worker status.");
  }
  return runtime;
}

export function TeamManagedWorkerPanel({ client, workers, onStart }: {
  client: TeamApiClient;
  workers: ManagedWorker[];
  onStart: () => void;
}) {
  const { locale } = useLocale();
  const t = useCallback((en: string, vi: string) => locale === "vi" ? vi : en, [locale]);
  const [runtime, setRuntime] = useState<WorkerRuntime | null>(null);
  const [readError, setReadError] = useState("");
  const [startError, setStartError] = useState("");
  const action = useAsyncAction();
  const mounted = useRef(false);
  const starting = useRef(false);
  const revision = useRef(0);

  useEffect(() => {
    mounted.current = true;
    const stop = pollWhileVisible(async isCurrent => {
      if (starting.current) return;
      const requestedRevision = revision.current;
      try {
        const result = readRuntime(await client.request<WorkerRuntime>(runtimePath));
        if (!isCurrent() || requestedRevision !== revision.current) return;
        setRuntime(result);
        setReadError("");
        if (result.state === "Unavailable") return false;
      } catch (cause) {
        if (!isCurrent() || requestedRevision !== revision.current) return;
        if (isUnavailable(cause)) {
          setRuntime(unavailable);
          setReadError("");
          return false;
        }
        setReadError(cause instanceof Error ? cause.message
          : t("Unable to read the worker status.", "Không đọc được trạng thái worker."));
      }
    }, 5000);
    return () => {
      mounted.current = false;
      stop();
    };
  }, [client, t]);

  const start = () => void action.run("start-local-worker", async () => {
    starting.current = true;
    revision.current += 1;
    setStartError("");
    try {
      const result = readRuntime(await client.request<WorkerRuntime>(`${runtimePath}/start`, { method: "POST" }));
      if (!mounted.current) return;
      setRuntime(result);
      setReadError("");
      if (result.state === "Starting" || result.state === "Running") onStart();
    } catch (cause) {
      if (!mounted.current) return;
      if (isUnavailable(cause)) {
        setRuntime(unavailable);
      } else {
        setStartError(cause instanceof Error ? cause.message
          : t("Unable to start the local worker.", "Không khởi động được worker local."));
      }
    } finally {
      starting.current = false;
    }
  });

  const status: Record<RuntimeState, { label: string; tone: string }> = {
    Unavailable: { label: t("Unavailable", "Không khả dụng"), tone: "disabled" },
    Stopped: { label: t("Stopped", "Đã dừng"), tone: "disabled" },
    Starting: { label: t("Starting", "Đang khởi động"), tone: "untested" },
    Running: { label: t("Running", "Đang chạy"), tone: "healthy" },
    Failed: { label: t("Failed", "Lỗi"), tone: "offline" },
  };
  const current = runtime ? status[runtime.state] : undefined;
  const worker = workers.find(item => item.id === runtime?.workerId);
  const canStart = runtime?.state === "Stopped" || runtime?.state === "Failed";
  const error = startError || readError;

  return <section className="card admin-live-panel" aria-label={t("Local CARLA worker", "Worker CARLA local")}>
    <div className="admin-live-toolbar">
      <div className="admin-worker-runtime-title">
        <h3>{t("Local CARLA worker", "Worker CARLA local")}</h3>
        <span role="status" className={`admin-worker-health ${current?.tone ?? "untested"}`}>
          {current?.label ?? t("Checking status…", "Đang kiểm tra…")}
        </span>
      </div>
      <button className="btn btn-primary" disabled={!canStart || action.pending || Boolean(readError)} onClick={start}>
        {action.pending ? t("Starting worker…", "Đang khởi động worker…")
          : t("Start local worker", "Khởi động worker cục bộ")}
      </button>
    </div>
    {error && <p role="alert" className="auth-message auth-error">{error}</p>}
    {runtime?.message && <p>{runtime.message}</p>}
    {runtime?.state === "Unavailable" && !runtime.message && <p>{t(
      "Local worker startup is unavailable on this backend.",
      "Backend này chưa hỗ trợ khởi động worker local.")}</p>}
    {worker && <p>
      <strong>{worker.name}</strong>{" "}
      {t("Active runs", "Lượt đang chạy")} {worker.activeRuns} / {worker.capacity}
    </p>}
    {runtime?.startedAt && <small>
      {t("Started at", "Khởi động lúc")}{" "}
      <time dateTime={runtime.startedAt}>{new Date(runtime.startedAt).toLocaleString(locale === "vi" ? "vi-VN" : "en-GB")}</time>
    </small>}
  </section>;
}
