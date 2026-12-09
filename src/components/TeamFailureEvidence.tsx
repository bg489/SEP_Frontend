import { useEffect, useRef, useState } from "react";
import { useAsyncAction } from "../hooks/useAsyncAction";
import { useModalDialog } from "../hooks/useModalDialog";
import { useLocale } from "../localeContext";
import type { FailureEvidenceWindow, failureAnalysisApi } from "../services/teamFailureAnalysis";
import type { OracleConfig, RunResult } from "../services/teamOperations";
import { Icon } from "./Icon";

export type FailureEvidenceTarget = { runId: string; check?: string; timeS?: number; oracleConfigId?: string | null };
type Violation = RunResult["evaluations"][number]["violations"][number];
type Api = ReturnType<typeof failureAnalysisApi>;
type Translate = (en: string, vi: string) => string;

const detail = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const measuredNumber = (value: unknown): number | null => typeof value === "number" && Number.isFinite(value) ? value : null;
const timeValue = (value: unknown) => {
  const time = measuredNumber(value);
  return time !== null && time >= 0 ? time : null;
};
const errorText = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);

function faultTime(result: RunResult, target: FailureEvidenceTarget): number | null {
  const firstTime = timeValue(target.timeS);
  if (firstTime !== null) return firstTime;
  if (!target.check) return null;
  const evaluations = target.oracleConfigId
    ? result.evaluations.filter(item => item.oracleConfigId === target.oracleConfigId)
    : result.evaluations;
  const times = evaluations.flatMap(item => item.violations.flatMap(violation =>
    violation.check === target.check && timeValue(violation.t) !== null ? [violation.t] : []));
  return times.length ? Math.min(...times) : null;
}

function violationFacts(violation: Violation, config: OracleConfig | undefined, t: Translate,
  format: (value: number, unit: string) => string) {
  const values = detail(violation.details);
  const field = (value: unknown, unit: string) => {
    const number = measuredNumber(value);
    return number === null ? null : format(number, unit);
  };
  const speedLimit = measuredNumber(values.limit_kmh);
  const actor = detail(values.other_actor);
  const actorId = actor.id ?? values.actor_id;
  const actorLabel = [actorId, actor.type].filter(value => typeof value === "string" || typeof value === "number").join(" · ");
  const duration = field(violation.durationS, "s");

  switch (violation.check) {
    case "speeding":
      return {
        value: field(values.max_speed_kmh, "km/h"),
        threshold: config && speedLimit !== null ? field(speedLimit + config.speedingToleranceKmh, "km/h") : null,
        actorLabel,
        extra: [
          { label: t("Speed limit at onset", "Giới hạn tốc độ lúc bắt đầu"), value: field(speedLimit, "km/h") },
          { label: t("Recorded duration", "Thời lượng ghi nhận"), value: duration },
          { label: t("Minimum speeding duration", "Thời lượng vượt tốc tối thiểu"), value: field(config?.speedingMinDurationS, "s") },
        ],
      };
    case "freezing":
      return { value: duration, threshold: field(config?.freezingMaxStillS, "s"), actorLabel };
    case "ttc":
      return { value: field(values.min_ttc_s, "s"), threshold: field(config?.ttcThresholdS, "s"), actorLabel };
    case "route_incomplete":
      return { value: field(values.distance_to_goal_m, "m"),
        threshold: values.reason === "goal_not_reached" ? field(config?.routeGoalToleranceM, "m") : null, actorLabel };
    case "collision":
      return { value: field(values.impulse, "N·s"), threshold: t("Any collision", "Mọi va chạm"), actorLabel };
    case "lane_invasion":
      return { value: Array.isArray(values.markings) ? values.markings.filter(value => typeof value === "string").join(", ") : null,
        threshold: "Solid / SolidSolid", actorLabel };
    case "red_light":
      return { value: typeof values.light_id === "number" ? `${t("Signal", "Đèn")} #${values.light_id}` : null,
        threshold: t("Crossing on red", "Qua vạch khi đèn đỏ"), actorLabel };
    default:
      return { value: null, threshold: null, actorLabel };
  }
}

export function TeamFailureEvidence({ api, target, onClose }: { api: Api; target: FailureEvidenceTarget; onClose: () => void }) {
  const { locale } = useLocale();
  const [result, setResult] = useState<RunResult | null>(null);
  const [recording, setRecording] = useState<FailureEvidenceWindow | null>(null);
  const [configs, setConfigs] = useState<OracleConfig[]>([]);
  const [eventStatus, setEventStatus] = useState<"idle" | "loading" | "missing">("idle");
  const [resultError, setResultError] = useState("");
  const [mediaError, setMediaError] = useState("");
  const [videoUrl, setVideoUrl] = useState("");
  const [outsideVideo, setOutsideVideo] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const seekTo = useRef<number | null>(null);
  const blobUrl = useRef("");
  const alive = useRef(true);
  const dismiss = useModalDialog(true, "[data-close-evidence]");
  const actions = useAsyncAction();
  const { runId } = target;
  const t: Translate = (en, vi) => locale === "vi" ? vi : en;
  const format = (number: number, unit: string) => `${number.toLocaleString(locale === "vi" ? "vi-VN" : "en-GB", { maximumFractionDigits: 3 })} ${unit}`;
  const moment = result ? faultTime(result, target) : null;

  useEffect(() => {
    let current = true;
    alive.current = true;
    void api.runResult(runId).then(data => {
      if (!current) return;
      if (data.runId !== runId) throw new Error("The backend returned evidence for a different run.");
      const evaluations = data.evaluations ?? [];
      setResult({ ...data, evaluations });
      if (evaluations.some(item => item.violations.some(violation => ["speeding", "ttc", "freezing", "route_incomplete"].includes(violation.check)))) {
        void api.oracleConfigs().then(values => { if (current && Array.isArray(values)) setConfigs(values); }).catch(() => {});
      }
    }).catch(cause => { if (current) setResultError(errorText(cause)); });
    return () => {
      current = false;
      alive.current = false;
      if (blobUrl.current) URL.revokeObjectURL(blobUrl.current);
    };
  }, [api, runId]);

  useEffect(() => {
    if (moment === null || !result?.telemetryReceivedAt) return;
    let current = true;
    setEventStatus("loading");
    void api.evidenceWindow(runId, moment).then(data => {
      if (!current) return;
      if (data.runId !== runId) throw new Error("Artifact run mismatch.");
      setRecording(data);
      setEventStatus("idle");
    }).catch(() => { if (current) setEventStatus("missing"); });
    return () => { current = false; };
  }, [api, moment, result?.telemetryReceivedAt, runId]);

  const seekVideo = (element: HTMLVideoElement) => {
    if (seekTo.current === null || element.readyState < 1 || !Number.isFinite(element.duration) || element.duration <= 0) return;
    const time = seekTo.current;
    // Clips made by the chase-camera recorder use approximately twelve captures per simulation second.
    const delta = measuredNumber(recording?.header?.fixed_delta_seconds);
    const stride = delta !== null && delta > 0 ? Math.max(1, Math.round(1 / Math.max(delta, .001) / 12)) : null;
    const position = stride !== null && delta !== null ? Math.max(0, time / (stride * delta * 12) - 1 / 12) : time;
    setOutsideVideo(position > element.duration);
    element.currentTime = Math.min(position, Math.max(0, element.duration - .05));
  };

  const runMedia = (key: string, operation: () => Promise<void>) => {
    setMediaError("");
    void actions.run(key, async () => {
      try { await operation(); }
      catch (cause) { if (alive.current) setMediaError(errorText(cause)); }
    });
  };
  const viewVideo = (time: number | null) => {
    seekTo.current = time;
    setOutsideVideo(false);
    if (video.current) {
      if (time === null) video.current.currentTime = 0;
      else seekVideo(video.current);
      return;
    }
    runMedia("preview", async () => {
      const blob = await api.video(runId);
      if (!alive.current) return;
      blobUrl.current = URL.createObjectURL(blob);
      setVideoUrl(blobUrl.current);
    });
  };

  return <dialog className="modal-backdrop fa-evidence-backdrop" ref={dismiss} aria-labelledby="fa-evidence-title"
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <section className="modal fa-evidence">
      <div className="fa-heading">
        <div><h3 id="fa-evidence-title">{t("Original Oracle evidence", "Bằng chứng Oracle gốc")}</h3><code>{runId}</code></div>
        <button type="button" className="icon-button" data-close-evidence aria-label={t("Close evidence", "Đóng bằng chứng")} onClick={onClose}><Icon name="close" /></button>
      </div>
      {!result && !resultError && <p className="fa-loading" role="status">{t("Loading run evidence…", "Đang tải bằng chứng lượt chạy…")}</p>}
      {(resultError || mediaError) && <p className="fa-message error" role="alert">{resultError || mediaError}</p>}
      {result && <>
        <p>{result.scenarioCode} · v{result.versionNumber} · <b>{result.verdict ?? "—"}</b> · {result.outcome ?? "—"}</p>
        {moment !== null && <p className="fa-explanation">{target.check} · {t("Fault time", "Thời điểm lỗi")} <strong>{format(moment, "s")}</strong></p>}
        <div className="fa-actions">
          <button className="btn btn-light" disabled={actions.isPending("result")} onClick={() => runMedia("result", () => api.downloadRun(runId))}>{t("Download result JSON", "Tải JSON kết quả")}</button>
          {result.hasVideo && <>
            <button className="btn btn-light" disabled={!api.supportsVideo || actions.isPending("preview")} onClick={() => viewVideo(moment)}>
              {moment === null ? t("View video", "Xem video") : t("View video at fault", "Xem video tại mốc lỗi")}
            </button>
            <button className="btn btn-light" disabled={actions.isPending("download")} onClick={() => runMedia("download", () => api.downloadVideo(runId))}>{t("Download video", "Tải video")}</button>
          </>}
        </div>
        {!result.hasVideo && <p className="fa-help">{t("No video is stored for this run.", "Lượt này chưa có video được lưu.")}</p>}
        {!result.telemetryReceivedAt && <p className="fa-help">{t("No telemetry is stored for this run.", "Lượt này chưa có telemetry được lưu.")}</p>}
        {videoUrl && <>
          <video ref={video} className="fa-video" src={videoUrl} controls preload="metadata" onLoadedMetadata={event => seekVideo(event.currentTarget)}
            onError={() => setMediaError(t("The browser cannot play this recording.", "Trình duyệt không phát được tệp video này."))} />
          {moment !== null && <p className="fa-help">{outsideVideo
            ? t("The fault time is beyond the recorded clip. Showing the end of the clip.", "Mốc lỗi nằm ngoài đoạn đã quay. Đang hiển thị cuối video.")
            : t("Video position is approximate because frame timestamps are unavailable.", "Vị trí trên video là ước lượng vì tệp không có mốc thời gian cho từng khung hình.")}</p>}
        </>}
        {moment !== null && <section className="fa-report-section">
          <h4>{t("Events near the fault", "Sự kiện gần mốc lỗi")}</h4>
          {eventStatus === "loading" ? <p role="status">{t("Loading nearby events…", "Đang tải sự kiện gần mốc lỗi…")}</p>
            : recording?.events?.length ? <ul className="fa-evidence-events">{recording.events.map((event, index) => {
              const actor = [event.actor_ref ?? event.other_actor?.id ?? event.actor_id, event.other_actor?.type]
                .filter(value => value != null).join(" · ");
              return <li key={index}><strong>{format(event.t, "s")}</strong> · {event.type}
                {event.action && ` · ${event.action}`}{event.event_id && ` · ${event.event_id}`}{actor && ` · Actor ${actor}`}</li>;
            })}</ul> : <p className="fa-help">{eventStatus === "missing" || !result.telemetryReceivedAt || recording?.missing?.length
              ? t("Nearby event data is unavailable.", "Chưa có dữ liệu sự kiện gần mốc lỗi.")
              : t("No events were recorded in this time window.", "Không có sự kiện trong khoảng thời gian này.")}</p>}
          {recording?.eventsTruncated && <p className="fa-help">{t("More events are present in the original recording.", "Tệp ghi gốc còn có thêm sự kiện.")}</p>}
        </section>}
        {!result.evaluations.length && <p className="fa-help">{t("No Oracle evaluation is stored for this run.", "Lượt này chưa có đánh giá Oracle.")}</p>}
        {result.evaluations.map(item => <article className="fa-report-section" key={item.id}>
          <h4>Oracle v{item.oracleVersion} · {item.verdict}{target.oracleConfigId === item.oracleConfigId
            && <> · {t("Campaign configuration", "Cấu hình của campaign")}</>}</h4>
          {item.errorReason && <p className="fa-message error">{item.errorReason}</p>}
          {item.violations.map(violation => {
            const facts = violationFacts(violation, configs.find(config => config.id === item.oracleConfigId), t, format);
            const unavailable = t("Unavailable", "Chưa có dữ liệu");
            const focused = violation.check === target.check && timeValue(violation.t) !== null && moment !== null
              && Math.abs(violation.t - moment) < .001 && (!target.oracleConfigId || target.oracleConfigId === item.oracleConfigId);
            return <div className={focused ? "fa-violation fa-current-fault" : "fa-violation"} key={violation.id}>
              <b>{violation.check} · {violation.severity} · {format(violation.t, "s")}</b>
              <dl className="fa-evidence-facts">
                <div><dt>{t("Measured value", "Giá trị đo")}</dt><dd>{facts.value || unavailable}</dd></div>
                <div><dt>{t("Oracle threshold", "Ngưỡng Oracle")}</dt><dd>{facts.threshold || unavailable}</dd></div>
                {facts.extra?.map(item => <div key={item.label}><dt>{item.label}</dt><dd>{item.value ?? unavailable}</dd></div>)}
                {facts.actorLabel && <div><dt>Actor</dt><dd>{facts.actorLabel}</dd></div>}
              </dl>
              {result.hasVideo && api.supportsVideo && timeValue(violation.t) !== null && <button className="btn btn-light"
                disabled={actions.isPending("preview")} onClick={() => viewVideo(violation.t)}>{t("Jump to", "Đến mốc")} {format(violation.t, "s")}</button>}
              <details><summary>{t("Raw measurement", "Số liệu gốc")}</summary><pre className="fa-json">{JSON.stringify(violation.details, null, 2)}</pre></details>
            </div>;
          })}
        </article>)}
        <details><summary>{t("Full run result JSON", "JSON đầy đủ của kết quả lượt chạy")}</summary>
          <pre className="fa-json">{JSON.stringify(result, null, 2)}</pre>
        </details>
      </>}
    </section>
  </dialog>;
}
