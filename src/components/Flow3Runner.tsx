import { useEffect, useState } from "react";
import { useAsyncAction } from "../hooks/useAsyncAction";
import { useLocale } from "../localeContext";
import { getTokenSession } from "../services/authToken";
import { canStart, currentRuns, failureMessage, isActive, workerRequest, type LocalWorker } from "../services/flow3Campaigns";
import { refreshTeamSession } from "../services/teamClient";
import { operationsApi, type TeamCampaign, type TeamRun } from "../services/teamOperations";
import { pollWhileVisible } from "../utils/pollWhileVisible";
import { RunList, ScenarioPreviewList } from "./Flow3Scenarios";
import { Status, type CampaignProps } from "./Flow3Shared";
import { Icon } from "./Icon";

type Props = CampaignProps & { update: (campaign: TeamCampaign) => void; review: () => void };

export function CampaignRunner({ client, campaign, oracle, update, review }: Props) {
  const vi = useLocale().locale === "vi";
  const { id, status } = campaign;
  const preview = status === "Queued";
  const running = status === "Running";
  const [worker, setWorker] = useState<LocalWorker>();
  const [runs, setRuns] = useState<TeamRun[]>();
  const [readError, setReadError] = useState("");
  const [workerError, setWorkerError] = useState("");
  const [actionError, setActionError] = useState("");
  const { run, pending } = useAsyncAction();
  const active = runs?.find(r => r.status === "Running") ?? runs?.find(isActive);

  useEffect(() => {
    if (!running && !preview || pending) return;
    return pollWhileVisible(async current => {
      try {
        const response = await workerRequest(client, id);
        if (current()) { setWorker(response); setWorkerError(""); }
      } catch (e) {
        if (current()) { setWorker(undefined); setWorkerError(failureMessage(e)); }
      }
    }, 2000);
  }, [client, id, running, preview, pending]);

  useEffect(() => {
    if (preview) return;
    return pollWhileVisible(async current => {
      try {
        const api = operationsApi(client);
        const [latest, data] = await Promise.all([running ? api.getCampaign(id) : undefined, api.listRuns(id)]);
        if (!current()) return;
        if (latest) update(latest);
        setRuns(currentRuns(data));
        setReadError("");
        return running;
      } catch (e) { if (current()) setReadError(failureMessage(e)); }
    }, 1500);
  }, [client, id, running, preview, update]);

  function act(action: "check" | "start" | "stop" | "test") {
    void run("worker", async () => {
      setActionError("");
      try {
        // The launcher only receives the access token. Give it a fresh session if near expiry.
        const token = getTokenSession();
        if (action === "start" && token?.refreshToken && token.expiresAt && token.expiresAt < Date.now() + 600000) {
          await refreshTeamSession();
        }
        const next = await workerRequest(client, id, action === "test" || action === "check" ? undefined : action);
        setWorker(next);
        setWorkerError("");
        if (action === "test") {
          // Check again at click time. A Ready badge from a previous poll can already be stale.
          if (!canStart(next, campaign)) throw new Error(vi ? "Worker chưa sẵn sàng." : "The worker is not ready.");
          update(await operationsApi(client).startCampaign(id));
        }
      } catch (e) {
        setActionError(failureMessage(e));
        if (action === "test") {
          // A lost response after POST is ambiguous. Reconcile, but never retry a start automatically.
          try { update(await operationsApi(client).getCampaign(id)); } catch { /* list refresh will also reconcile */ }
        }
      }
    });
  }

  const ready = canStart(worker, campaign);
  const open = worker?.state === "Closed" || worker?.state === "Failed";
  return <section className="f3-card">
    <div className="cm-row">
      <div><div className="f3-caption">{campaign.code} · {campaign.estimatedDuration}</div><h2>{campaign.name}</h2></div>
      <Status value={preview ? "Preview" : status} />
    </div>
    {preview ? <ScenarioPreviewList client={client} campaign={campaign} oracle={oracle} />
      : runs ? <RunList client={client} campaign={campaign} oracle={oracle} runs={runs} />
      : !readError && <div role="status">{vi ? "Đang tải…" : "Loading…"}</div>}
    {readError && <div className="f3-error" role="alert">{readError}</div>}
    {preview || running ? <>
      <div className="f3-worker">
        <div>
          <div className="f3-choice"><Icon name="nodes" size={18} /><strong>Worker</strong>
            {worker && <Status value={worker.state} />}{pending && <i className="button-spinner" />}</div>
          <p role="status">{!oracle && preview
            ? vi ? "Cần tải Oracle của chiến dịch trước khi chạy." : "Load the campaign Oracle before starting."
            : workerError || (worker?.state === "Failed" && worker.message)
            || (ready ? vi ? "Sẵn sàng. Giữ cửa sổ CARLA hiển thị để ghi video." : "Ready for real testing. Keep the CARLA window visible for video capture."
              : open ? vi ? "Mở worker để chạy mô phỏng CARLA." : "Open the worker to run the CARLA simulation."
              : running && active ? (vi ? "Đang xử lý · " : "Processing · ") + active.scenarioName
              : worker?.message || (vi ? "Đang kiểm tra worker…" : "Checking the worker…"))}</p>
        </div>
        <div className="cm-actions">
          {ready && <button className="btn btn-light" disabled={pending} onClick={() => act("stop")}>
            {vi ? "Đóng worker" : "Close Worker"}</button>}
          {open ? <button className="btn btn-primary" disabled={pending || !oracle} onClick={() => act("start")}>
            <Icon name="nodes" size={16} />{vi ? "Mở worker" : "Open Worker"}</button>
            : <button className="btn btn-light" disabled={pending} onClick={() => act("check")}>
              <Icon name="refresh" size={15} />{vi ? "Kiểm tra lại" : "Check Again"}</button>}
          {ready && <button className="btn btn-primary" disabled={pending || !oracle} onClick={() => act("test")}>
            <Icon name="play" size={15} />{vi ? "Bắt đầu kiểm thử thực tế" : "Start Real Testing"}</button>}
        </div>
      </div>
      {actionError && <div className="f3-error" role="alert">{actionError}</div>}
    </> : status === "Completed" && <div className="cm-row f3-worker">
      <span>{vi ? "Kết quả đã có trong Kết quả kiểm thử." : "This campaign is now in Test Result."}</span>
      <button className="btn btn-primary" onClick={review}><Icon name="eye" size={16} />{vi ? "Xem lại" : "Review"}</button>
    </div>}
  </section>;
}
