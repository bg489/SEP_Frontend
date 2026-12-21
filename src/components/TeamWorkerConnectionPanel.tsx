import { useCallback, useEffect, useRef, useState } from "react";
import { useAsyncAction } from "../hooks/useAsyncAction";
import { useLocale } from "../localeContext";
import { mapVariantLabel } from "../data/mapNames";
import type { administrationApi, ManagedWorker, WorkerConnectionTest } from "../services/teamAdministration";
import { TeamApiError } from "../services/teamClient";
import { pollWhileVisible } from "../utils/pollWhileVisible";

const pollIntervalMs = 2500;
type ConnectionApi = Pick<ReturnType<typeof administrationApi>, "requestWorkerConnectionTest" | "latestWorkerConnectionTest">;

function checkResponse(test: WorkerConnectionTest, workerId: string) {
  if (test?.workerId !== workerId || !["pending", "ok", "failed", "timed_out"].includes(test.status)) {
    throw new Error("The backend returned an invalid worker connection test.");
  }
  return test;
}

export function TeamWorkerConnectionPanel({ workers, api, busy }: { workers: ManagedWorker[]; api: ConnectionApi; busy: boolean }) {
  const [selectedId, setSelectedId] = useState("");
  const { locale } = useLocale();
  const t = (en: string, vi: string) => locale === "vi" ? vi : en;
  const worker = workers.find(item => item.id === selectedId);
  if (!workers.length) return null;

  return <section className="card admin-live-panel" aria-label={t("Worker connection test", "Thử kết nối worker")}>
    <h3>{t("Worker connection test", "Thử kết nối worker")}</h3>
    <p>{t("This test checks CARLA from the worker. The worker picks up test requests between runs. Heartbeat is shown in the worker list.",
      "Worker thử kết nối đến CARLA và nhận lệnh thử giữa các lượt chạy. Nhịp kết nối được hiển thị trong danh sách worker.")}</p>
    <div className="admin-live-toolbar">
      <label>{t("Worker to test", "Worker cần thử")}
        <select value={worker?.id ?? ""} onChange={event => setSelectedId(event.target.value)}>
          <option value="">{t("Select a registered worker", "Chọn worker đã đăng ký")}</option>
          {workers.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
    </div>
    {worker && <WorkerConnectionTestDetails key={worker.id} workerId={worker.id} api={api} busy={busy} />}
  </section>;
}

function WorkerConnectionTestDetails({ workerId, api, busy }: { workerId: string; api: ConnectionApi; busy: boolean }) {
  const { locale } = useLocale();
  const t = useCallback((en: string, vi: string) => locale === "vi" ? vi : en, [locale]);
  const action = useAsyncAction();
  const mounted = useRef(false);
  const [test, setTest] = useState<WorkerConnectionTest | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    const arrivedAt = Date.now();
    return pollWhileVisible(async isCurrent => {
      try {
        const latest = checkResponse(await api.latestWorkerConnectionTest(workerId), workerId);
        if (!isCurrent()) return false;
        setTest(latest);
        setError("");
        if (latest.status !== "pending") return false;
        if (Date.now() - arrivedAt <= latest.timeoutSeconds * 1000 + 2 * pollIntervalMs) return true;
        setError(t("The final result is not confirmed yet. Refresh the test status to check again.",
          "Chưa xác nhận được kết quả cuối. Bấm tải lại trạng thái để kiểm tra lại."));
      } catch (cause) {
        if (!isCurrent()) return false;
        if (cause instanceof TeamApiError && cause.status === 404) {
          setTest(null);
          setError("");
        } else {
          setError(cause instanceof Error ? cause.message : t("Unable to read the test result.", "Không đọc được kết quả thử."));
        }
      } finally {
        if (isCurrent()) setLoading(false);
      }
      return false;
    }, pollIntervalMs);
  }, [api, revision, workerId, t]);

  const refresh = () => {
    setError("");
    setLoading(true);
    setRevision(value => value + 1);
  };

  const start = () => void action.run("connection-test", async () => {
    setError("");
    try {
      const created = checkResponse(await api.requestWorkerConnectionTest(workerId), workerId);
      if (!mounted.current) return;
      setTest(created);
      if (created.status === "pending") setRevision(value => value + 1);
    } catch (cause) {
      if (!mounted.current) return;
      if (cause instanceof TeamApiError && cause.status === 409) {
        refresh();
      } else if (cause instanceof TeamApiError && (cause.status === 404 || cause.status === 405)) {
        setError(t("Connection test is unavailable. Check whether the worker is still registered and the backend supports connection tests.",
          "Chưa thử được kết nối. Kiểm tra worker còn được đăng ký và backend đã hỗ trợ thử kết nối."));
      } else {
        setError(cause instanceof Error ? cause.message : t("Unable to start the connection test.", "Không gửi được lệnh thử kết nối."));
      }
    }
  });

  const statuses = {
    pending: t("Waiting for worker", "Đang chờ worker"),
    ok: t("Connection succeeded", "Kết nối thành công"),
    failed: t("Connection failed", "Kết nối thất bại"),
    timed_out: t("Test timed out", "Hết thời gian chờ"),
  };
  const formatDate = (value: string) => new Date(value).toLocaleString(locale === "vi" ? "vi-VN" : "en-GB");
  return <>
    <div className="admin-worker-actions admin-worker-test-actions">
      <button className="btn btn-light" disabled={busy || loading || action.pending || test?.status === "pending"} onClick={start}>
        {action.pending ? t("Sending test request…", "Đang gửi lệnh thử…") : t("Test connection", "Thử kết nối")}
      </button>
      <button className="btn btn-light" disabled={busy || loading || action.pending} onClick={refresh}>
        {t("Refresh test status", "Tải lại trạng thái thử")}
      </button>
    </div>
    {error && <p className="auth-message auth-error" role="alert">{error}</p>}
    <p role="status">{loading ? t("Reading latest test…", "Đang đọc lần thử gần nhất…")
      : test ? <strong>{statuses[test.status]}</strong>
      : !error ? t("No connection test has been requested for this worker.", "Chưa có lần thử kết nối cho worker này.") : null}</p>
    {test && <dl className="admin-worker-test-details">
      <div><dt>{t("Requested at", "Thời điểm yêu cầu")}</dt><dd><time dateTime={test.requestedAt}>{formatDate(test.requestedAt)}</time></dd></div>
      <div><dt>{t("Finished at", "Thời điểm kết thúc")}</dt><dd>{test.finishedAt
        ? <time dateTime={test.finishedAt}>{formatDate(test.finishedAt)}</time> : "—"}</dd></div>
      <div><dt>{t("Current run ID at request", "ID lượt đang chạy lúc yêu cầu")}</dt>
        <dd>{test.currentRunId ? <code>{test.currentRunId}</code> : t("No run assigned", "Không có lượt đang chạy")}</dd></div>
      {test.version && <div><dt>{t("Observed CARLA version", "Phiên bản CARLA ghi nhận")}</dt><dd>{test.version}</dd></div>}
      {test.map && <div><dt>{t("Observed map", "Map ghi nhận")}</dt><dd>{mapVariantLabel(test.map, locale)}</dd></div>}
      {test.reason && <div><dt>{t("Details", "Chi tiết")}</dt><dd>{test.reason}</dd></div>}
    </dl>}
  </>;
}
