import { useLayoutEffect, useRef, useState } from "react";
import { useAsyncAction } from "../hooks/useAsyncAction";
import { useLocale } from "../localeContext";
import { TeamApiError } from "../services/teamClient";
import type { operationsApi, RunResult } from "../services/teamOperations";
import { Icon } from "./Icon";

const telemetryPreviewBytes = 64 * 1024;
const errorText = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);

type LogPreview = { text: string; truncated: boolean };

export function RunArtifacts({ api, result }: { api: ReturnType<typeof operationsApi>; result: RunResult }) {
  const { locale } = useLocale();
  const t = (en: string, vi: string) => locale === "vi" ? vi : en;
  const actions = useAsyncAction();
  const { runId, hasVideo, telemetryReceivedAt } = result;
  const loadTelemetry = api.runTelemetry;
  const [videoOpen, setVideoOpen] = useState(false);
  const [videoLoading, setVideoLoading] = useState(false);
  const [videoUrl, setVideoUrl] = useState("");
  const [videoError, setVideoError] = useState("");
  const mounted = useRef(false);
  const videoGeneration = useRef(0);
  const videoBlobUrl = useRef("");
  const [log, setLog] = useState<LogPreview | null>(null);
  const [logUnavailable, setLogUnavailable] = useState(false);
  const [logError, setLogError] = useState("");
  const [downloadError, setDownloadError] = useState("");
  const loadingLog = actions.isPending("telemetry");
  const spinner = <span className="button-spinner" aria-hidden="true" />;

  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      videoGeneration.current += 1;
      if (videoBlobUrl.current) URL.revokeObjectURL(videoBlobUrl.current);
    };
  }, []);

  const closeVideo = () => {
    videoGeneration.current += 1;
    setVideoOpen(false);
    setVideoLoading(false);
    if (videoBlobUrl.current) URL.revokeObjectURL(videoBlobUrl.current);
    videoBlobUrl.current = "";
    setVideoUrl("");
    setVideoError("");
  };
  const previewVideo = async () => {
    if (!hasVideo || !api.supportsVideoMedia) return;
    const generation = ++videoGeneration.current;
    setVideoOpen(true);
    setVideoLoading(true);
    setVideoUrl("");
    setVideoError("");
    try {
      const blob = await api.videoMedia(runId);
      if (generation === videoGeneration.current) {
        videoBlobUrl.current = URL.createObjectURL(blob);
        setVideoUrl(videoBlobUrl.current);
      }
    } catch (reason) {
      if (generation === videoGeneration.current) {
        setVideoError(reason instanceof TeamApiError && reason.status === 404
          ? t("The video file for this run is unavailable.", "Tệp video của lượt này hiện không có.") : errorText(reason));
      }
    } finally {
      if (generation === videoGeneration.current) setVideoLoading(false);
    }
  };
  const previewLog = () => void actions.run("telemetry", async () => {
    if (!loadTelemetry) return;
    setLogError("");
    setLogUnavailable(false);
    try {
      const blob = await loadTelemetry(runId);
      if (!mounted.current) return;
      if (!blob.size) { setLogUnavailable(true); return; }
      const text = await blob.slice(0, telemetryPreviewBytes).text();
      if (mounted.current) setLog({ text, truncated: blob.size > telemetryPreviewBytes });
    } catch (reason) {
      if (!mounted.current) return;
      if (reason instanceof TeamApiError && reason.status === 404) setLogUnavailable(true);
      else setLogError(errorText(reason));
    }
  });
  const download = (kind: "result" | "video") => void actions.run(`download-${kind}`, async () => {
    setDownloadError("");
    try {
      if (kind === "video") await api.downloadVideo(runId);
      else await api.downloadRunResult(runId);
    } catch (reason) {
      if (mounted.current) setDownloadError(errorText(reason));
    }
  });

  return <>
    <div className="ops-actions">
      <button className="btn btn-secondary" disabled={actions.isPending("download-result")} onClick={() => download("result")}>
        {actions.isPending("download-result") ? spinner : <Icon name="download" />}{t("Download result JSON", "Tải kết quả JSON")}
      </button>
      <button className="btn btn-secondary" disabled={!hasVideo || !api.supportsVideoMedia || videoOpen} onClick={() => void previewVideo()}>
        {videoLoading ? spinner : <Icon name="play" />}{t("Watch camera video", "Xem video camera")}
      </button>
      <button className="btn btn-secondary" disabled={!hasVideo || actions.isPending("download-video")} onClick={() => download("video")}>
        {actions.isPending("download-video") ? spinner : <Icon name="download" />}{t("Download camera video", "Tải video camera")}
      </button>
      <button className="btn btn-secondary" disabled={!telemetryReceivedAt || !loadTelemetry || loadingLog} onClick={log ? () => setLog(null) : previewLog}>
        {loadingLog ? spinner : <Icon name="eye" />}{log ? t("Hide telemetry log", "Ẩn log telemetry") : t("View telemetry log", "Xem log telemetry")}
      </button>
    </div>
    {!hasVideo && <p className="ops-note">{t("No video has been uploaded for this run.", "Lượt này chưa có video được tải lên.")}</p>}
    {!telemetryReceivedAt && <p className="ops-note">{t("No telemetry log has been uploaded for this run.", "Lượt này chưa có log telemetry được tải lên.")}</p>}
    {telemetryReceivedAt && logUnavailable && <p className="ops-note">{t("The telemetry log for this run is unavailable.", "Tệp log telemetry của lượt này hiện không có.")}</p>}
    {loadingLog && <div className="ops-loading" role="status">{spinner}{t("Loading telemetry log…", "Đang tải log telemetry…")}</div>}
    {logError && <div className="ops-message ops-error" role="alert">{logError}</div>}
    {downloadError && <div className="ops-message ops-error" role="alert">{downloadError}</div>}
    {log && <div className="ops-section-space">
      <h4>{t("Telemetry log", "Log telemetry")}</h4>
      {log.truncated && <p className="ops-note">{t("Preview shows the first 64 KB of the log.", "Bản xem trước hiển thị 64 KB đầu tiên của log.")}</p>}
      <pre className="ops-json" aria-label={t("Raw telemetry log", "Log telemetry gốc")}>{log.text}</pre>
    </div>}
    {videoOpen && <div className="modal-backdrop"><section className="modal ops-video-dialog" role="dialog" aria-modal="true" aria-labelledby="video-title">
      <div className="modal-head"><div><h2 id="video-title">{t("CARLA camera evidence", "Bằng chứng camera CARLA")}</h2><p className="ops-note">Run {runId}</p></div>
        <button type="button" className="icon-button" aria-label={t("Close video", "Đóng video")} onClick={closeVideo}><Icon name="close" /></button></div>
      {videoLoading && <div className="ops-loading" role="status">{spinner}{t("Loading authenticated video…", "Đang tải video đã xác thực…")}</div>}
      {videoError && <div className="ops-message ops-error" role="alert">{videoError}</div>}
      {videoUrl && <video className="ops-video" controls preload="metadata" src={videoUrl} onError={() => setVideoError(t("The browser cannot play this camera recording. Download the MP4 to inspect it with a compatible player.", "Trình duyệt không phát được bản ghi này. Tải MP4 để xem bằng trình phát tương thích."))} />}
    </section></div>}
  </>;
}
