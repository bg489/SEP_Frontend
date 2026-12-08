import { useEffect, useId, useRef, useState } from "react";
import { useLocale } from "../localeContext";
import { readRunTelemetry, RunTelemetryIdentityError, type RunTelemetrySummary } from "../services/runTelemetry";
import { saveTeamArtifact, TeamApiError } from "../services/teamClient";
import { Icon } from "./Icon";

type TelemetryState =
  | { phase: "idle" | "loading" | "missing" | "unsupported" }
  | { phase: "error"; error: string; recording?: Blob }
  | { phase: "ready"; recording: Blob; summary: RunTelemetrySummary };

export function RunTelemetryPanel({ runId, available, loadRecording }: {
  runId: string;
  available: boolean;
  loadRecording?: (runId: string) => Promise<Blob>;
}) {
  const { locale } = useLocale();
  const titleId = useId();
  const active = useRef<AbortController | null>(null);
  const [state, setState] = useState<TelemetryState>({ phase: "idle" });
  const t = (en: string, vi: string) => locale === "vi" ? vi : en;
  const number = (value: number | null, unit: string) => value === null ? "—" :
    `${value.toLocaleString(locale === "vi" ? "vi-VN" : "en-GB", { maximumFractionDigits: 2 })} ${unit}`;
  const recording = state.phase === "ready" || state.phase === "error" ? state.recording : undefined;

  useEffect(() => () => active.current?.abort(), []);

  const load = async () => {
    if (!available || !loadRecording || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setState({ phase: "loading" });
    let artifact: Blob | undefined;
    try {
      artifact = await loadRecording(runId);
      if (controller.signal.aborted) return;
      const summary = await readRunTelemetry(artifact.stream(), runId, controller.signal);
      if (!controller.signal.aborted) setState({ phase: "ready", recording: artifact, summary });
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof TeamApiError && (error.status === 404 || error.status === 410)) {
        setState({ phase: "missing" });
      } else if (error instanceof TeamApiError && error.status === 405) {
        setState({ phase: "unsupported" });
      } else {
        setState({
          phase: "error",
          error: error instanceof Error ? error.message : String(error),
          recording: error instanceof RunTelemetryIdentityError ? undefined : artifact,
        });
      }
    } finally {
      active.current = null;
    }
  };

  return <section className="ops-telemetry" aria-labelledby={titleId}>
    <div className="ops-panel-heading">
      <h4 id={titleId}>{t("Run telemetry", "Telemetry lượt chạy")}</h4>
      {available && loadRecording && state.phase !== "unsupported" && <div className="ops-actions">
        {recording ? <button className="btn btn-secondary" type="button"
          onClick={() => saveTeamArtifact(recording, `telemetry-${runId}.ndjson`)}>
          <Icon name="download" />{t("Download telemetry (NDJSON)", "Tải telemetry (NDJSON)")}
        </button> : <button className="btn btn-secondary" type="button" disabled={state.phase === "loading"} onClick={() => void load()}>
          {state.phase === "missing" || state.phase === "error"
            ? t("Retry loading telemetry", "Thử tải lại telemetry")
            : t("Load telemetry", "Tải telemetry để xem")}
        </button>}
      </div>}
    </div>
    {!available && <p className="ops-note">{t("No telemetry was recorded for this run.", "Lượt này chưa có tệp telemetry.")}</p>}
    {available && (!loadRecording || state.phase === "unsupported") && <p className="ops-note">
      {t("Telemetry download is unavailable on this backend.", "Backend này chưa hỗ trợ đọc tệp telemetry.")}
    </p>}
    {state.phase === "loading" && <p className="ops-note" role="status">{t("Loading telemetry…", "Đang tải telemetry…")}</p>}
    {state.phase === "missing" && <p className="ops-note" role="status">
      {t("The telemetry file is unavailable for this run.", "Không tìm thấy tệp telemetry của lượt này.")}
    </p>}
    {state.phase === "error" && <p className="ops-run-error" role="alert">{state.error}</p>}
    {state.phase === "ready" && <>
      <dl className="ops-facts">
        <div><dt>{t("Peak speed", "Tốc độ cao nhất")}</dt><dd>{number(state.summary.peakSpeedKmh, "km/h")}</dd></div>
        <div><dt>{t("Distance traveled", "Quãng đường đã đi")}</dt><dd>{number(state.summary.distanceM, "m")}</dd></div>
        <div><dt>{t("Minimum TTC", "TTC nhỏ nhất")}</dt><dd>{number(state.summary.minTtcS, "s")}</dd></div>
      </dl>
      {state.summary.events.length ? <div className="ops-table-scroll">
        <table className="ops-table" aria-label={t("Recorded events", "Sự kiện đã ghi")}>
          <thead><tr><th scope="col">{t("Simulation time", "Thời điểm mô phỏng")}</th>
            <th scope="col">{t("Event", "Sự kiện")}</th><th scope="col">{t("Phase", "Giai đoạn")}</th></tr></thead>
          <tbody>{state.summary.events.map((event, index) => <tr key={index}>
            <td>{number(event.timeS, "s")}</td><td>{event.type}</td>
            <td>{event.postStop ? t("After stop", "Sau khi dừng") : t("During run", "Trong lượt chạy")}</td>
          </tr>)}</tbody>
        </table>
        {state.summary.eventCount > state.summary.events.length && <p className="ops-note">
          {t(`Showing ${state.summary.events.length} of ${state.summary.eventCount} events. Download the recording for all events.`,
            `Đang hiển thị ${state.summary.events.length}/${state.summary.eventCount} sự kiện. Tải tệp để xem toàn bộ.`)}
        </p>}
      </div> : <p className="ops-note">{t("No sensor events in this recording.", "Tệp này không có sự kiện cảm biến.")}</p>}
    </>}
  </section>;
}
