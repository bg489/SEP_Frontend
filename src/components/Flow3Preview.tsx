import { useEffect, useMemo, useState } from "react";
import { mapVariantLabel } from "../data/mapNames";
import { useLocale } from "../localeContext";
import {
  previewObjects, previewPackage, previewPredictions, previewTelemetry,
} from "../services/flow3Preview";
import { actorAppearance, editableActors } from "../services/scenarioComposer";
import { freezingTimerAt, type FreezingPeriod } from "../services/scenarioDrivingChecks";
import { teamNumber, teamObject, teamString, type TeamApiClient, type TeamExecutionPackage, type TeamObject } from "../services/teamContracts";
import type { OracleConfig } from "../services/teamOperations";
import { hasPreviewConfig, scenarioOracle } from "../services/teamScenarioOracle";
import { OracleReadings, OracleVersion } from "./TeamScenarioOracleRules";
import { Icon } from "./Icon";
import { ScenarioRouteCanvas, type ComparisonClock, type RoutePlayback } from "./ScenarioRouteCanvas";
import "./Flow3Preview.css";

type Props = { client: TeamApiClient; versionId: string; oracle?: OracleConfig; compact?: boolean; comparison?: ComparisonClock };
const noEdit = () => {};

export function Flow3Preview({ client, versionId, oracle, compact, comparison }: Props) {
  const { locale } = useLocale();
  const vi = locale === "vi";
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ client: TeamApiClient; versionId: string; retry: number; data?: TeamExecutionPackage }>();
  const { rules } = useMemo(() => scenarioOracle(oracle ? [oracle] : []), [oracle]);
  useEffect(() => {
    if (!hasPreviewConfig(oracle)) return;
    let active = true;
    void previewPackage(client, versionId).then(data => {
      if (active) setResult({ client, versionId, retry, data });
    }, () => { if (active) setResult({ client, versionId, retry }); });
    return () => { active = false; };
  }, [client, versionId, retry, oracle]);
  if (!hasPreviewConfig(oracle)) return <div className="f3p-message" role="status">
    {vi ? "Không tải được Oracle của chiến dịch. Hãy làm mới để thử lại." : "Campaign Oracle unavailable. Refresh to retry."}
  </div>;
  if (result?.client !== client || result.versionId !== versionId || result.retry !== retry) {
    return <div className="f3p-message" role="status"><i className="button-spinner" />
      {vi ? "Đang tải bản xem trước…" : "Loading preview…"}</div>;
  }
  const data = result.data;
  const content = data?.resolvedContent;
  const name = teamString(teamObject(content?.map).name);
  if (!data?.runnable || !content || !name) return <div className="f3p-message" role="alert">
    <span>{vi ? "Không thể xem trước kịch bản." : "Could not preview this scenario."} {data?.issues?.join(" ")}</span>
    <button type="button" className="btn btn-light" onClick={() => setRetry(n => n + 1)}>
      {vi ? "Thử lại" : "Try again"}
    </button>
  </div>;
  const actors = ["ego", ...editableActors(content).map(actor => teamString(actor.id))];
  return <div className={compact ? "f3p-preview f3p-compact" : "f3p-preview"}>
    <div className="f3p-grid">
      <ScenarioRouteCanvas key={versionId} client={client} content={content} readOnly activeActor="ego" comparison={comparison}
        onChange={noEdit} onSelectActor={noEdit} durationSeconds={teamNumber(teamObject(content.execution).timeout_s)}
        previewRules={rules} renderPlayback={frame =>
          <PreviewDetails frame={frame} content={content} oracle={oracle} replay={!!comparison} />} />
    </div>
    <div className="f3p-legend">
      <span><Icon name="map" size={14}/>{mapVariantLabel(name, locale)}</span>
      <span><Icon name="eye" size={14}/>{vi ? "Chỉ xem" : "Read-only"}</span>
      {actors.map(id => {
        const { label, color } = actorAppearance(content, id);
        return <span key={id}><i style={{ backgroundColor: color }} />{label}</span>;
      })}
    </div>
  </div>;
}

function PreviewDetails({ frame, content, oracle, replay }: {
  frame: RoutePlayback; content: TeamObject; oracle: OracleConfig; replay: boolean;
}) {
  const { locale } = useLocale();
  const t = (en: string, vi: string) => locale === "vi" ? vi : en;
  const { time, duration, drivers, simulation, markings } = frame;
  const valid = frame.valid && drivers[0].path.length >= 2 && duration > 0;
  const { predictions, periods } = useMemo(() => {
    const periods: FreezingPeriod[] = [];
    const predictions = valid ? previewPredictions(content, oracle, drivers, duration, simulation, markings, periods) : [];
    return { predictions, periods };
  }, [valid, content, oracle, drivers, duration, simulation, markings]);
  const timer = freezingTimerAt(periods, time);
  const live = previewTelemetry(drivers, simulation, time);
  const values = [
    [t("Time", "Thời gian"), time.toFixed(2) + " s"],
    [t("Objects", "Đối tượng"), previewObjects(content)],
    [t("Ego speed", "Tốc độ Ego"), valid && live.speed != null ? live.speed.toFixed(1) + " km/h" : "—"],
    [t("Acceleration", "Gia tốc"), valid && live.acceleration != null ? live.acceleration.toFixed(2) + " m/s²" : "—"],
  ];
  return <aside className="f3p-details">
    <div className="f3p-head"><Icon name="activity" size={16}/>{t("Information", "Thông tin")}
      <span>{t("Estimated", "Ước tính")}</span>
    </div>
    <dl className="f3p-readings">
      {values.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
    <div className="f3p-head"><Icon name="shield" size={16}/>Oracle</div>
    <OracleVersion oracle={oracle} />
    <OracleReadings className="f3p-rules" oracle={oracle} reading={key => {
      if (!valid) return { tone: "pending", status: t("Unavailable", "Không có dữ liệu") };
      const event = predictions.find(risk => risk.kind === key);
      if (event && event.at <= time) return {
        tone: "danger", triggeredAt: event.at, status: t("Risk", "Nguy cơ"), value: <span>{event.at.toFixed(2)} s</span>,
      };
      if (key === "freezing" && timer) return {
        tone: "warning", triggeredAt: timer.since, status: t("Counting", "Đang đếm"),
        value: <span role="timer" aria-live="off">{timer.seconds.toFixed(2)} s</span>,
      };
      if (!replay && event) return { tone: "pending", status: t("Monitoring", "Theo dõi") };
      return { tone: "clear", status: replay ? t("Clear", "Chưa thấy") : t("None predicted", "Chưa thấy") };
    }} />
    <p>{t("Estimates use planned routes.", "Ước tính theo tuyến đã lập.")}</p>
  </aside>;
}
