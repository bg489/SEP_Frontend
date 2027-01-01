import { useEffect, useMemo, useState } from "react";
import { mapVariantLabel } from "../data/mapNames";
import { useLocale } from "../localeContext";
import {
  previewObjects, previewPackage, previewPredictions, previewTelemetry, speedThreshold,
} from "../services/flow3Preview";
import { actorAppearance, editableActors } from "../services/scenarioComposer";
import { freezingTimerAt, type FreezingPeriod } from "../services/scenarioDrivingChecks";
import { teamNumber, teamObject, teamString, type TeamApiClient, type TeamExecutionPackage, type TeamObject } from "../services/teamContracts";
import type { OracleConfig } from "../services/teamOperations";
import { isOracleCheckEnabled, scenarioOracle } from "../services/teamScenarioOracle";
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
    let active = true;
    void previewPackage(client, versionId).then(data => {
      if (active) setResult({ client, versionId, retry, data });
    }, () => { if (active) setResult({ client, versionId, retry }); });
    return () => { active = false; };
  }, [client, versionId, retry]);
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
  frame: RoutePlayback; content: TeamObject; oracle?: OracleConfig; replay: boolean;
}) {
  const { locale } = useLocale();
  const t = (en: string, vi: string) => locale === "vi" ? vi : en;
  const { time, duration, drivers, simulation, markings, warning } = frame;
  const valid = frame.valid && drivers[0].path.length >= 2 && duration > 0;
  const { predictions, periods } = useMemo(() => {
    const periods: FreezingPeriod[] = [];
    const predictions = valid ? previewPredictions(content, oracle, drivers, duration, simulation, markings, periods) : [];
    return { predictions, periods };
  }, [valid, content, oracle, drivers, duration, simulation, markings]);
  const timer = freezingTimerAt(periods, time);
  const live = previewTelemetry(drivers, simulation, time);
  const ttc = warning?.kind === "ttc" ? warning.ttc : live.ttc;
  const rules = useMemo(() => scenarioOracle(oracle ? [oracle] : []).rules, [oracle]);
  const limit = speedThreshold(content, oracle);
  const values = [
    [t("Time", "Thời gian"), time.toFixed(2) + " s"],
    [t("Objects", "Đối tượng"), previewObjects(content)],
    [t("Ego speed", "Tốc độ Ego"), valid && live.speed != null ? live.speed.toFixed(1) + " km/h" : "—"],
    [t("Acceleration", "Gia tốc"), valid && live.acceleration != null ? live.acceleration.toFixed(2) + " m/s²" : "—"],
  ];
  const checks = [
    ["collision", t("Collision", "Va chạm")],
    ["lane_invasion", t("Lane invasion", "Lấn làn")],
    ["ttc", "TTC", "< " + rules.ttcThresholdS + " s"],
    ["red_light", t("Traffic-light violation", "Vượt đèn đỏ")],
    ["route_incomplete", t("Route incompletion", "Chưa hoàn thành tuyến")],
    ["freezing", t("Vehicle freezing", "Xe đứng yên quá lâu"), "> " + rules.freezingMaxStillS + " s"],
    ["speeding", t("Speeding", "Quá tốc độ"),
      limit != null && oracle ? "> " + limit + " km/h · > " + oracle.speedingMinDurationS + " s" : ""],
  ];
  return <aside className="f3p-details">
    <div className="f3p-head"><Icon name="activity" size={16}/>{t("Information", "Thông tin")}
      <span>{t("Estimated", "Ước tính")}</span>
    </div>
    <dl className="f3p-readings">
      {values.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
    <div className="f3p-head"><Icon name="shield" size={16}/>Oracle
      <span>{oracle ? oracle.name + " · v" + oracle.version : t("Estimated rules", "Quy tắc ước tính")}</span>
    </div>
    <dl className="f3p-rules">
      {checks.map(([key, label, note]) => {
        const enabled = !oracle || isOracleCheckEnabled(oracle, key);
        const available = valid && key !== "route_incomplete" && (key !== "speeding" || limit != null);
        const event = predictions.find(risk => risk.kind === key && (!replay || risk.at <= time));
        const counting = key === "freezing" && timer != null;
        const low = key === "ttc" && ttc != null && ttc < rules.ttcThresholdS;
        const caution = enabled && available && (event || low);
        const state = !enabled ? t("Disabled", "Đã tắt") : !available ? t("Unavailable", "Không có dữ liệu")
          : counting ? t("Counting", "Đang tính") + " · " + timer.seconds.toFixed(2) + " s"
          : key === "ttc" ? (ttc == null ? "—" : ttc.toFixed(2) + " s") + (low ? t(" · Warning", " · Cảnh báo") : "")
          : event ? t("Risk", "Nguy cơ") : replay ? t("Clear", "Chưa thấy") : t("None predicted", "Chưa thấy");
        const showTime = event && !counting && (key !== "ttc" || !low);
        return <div key={key} data-check={key} data-state={!enabled || !available ? "muted"
          : counting ? "warning" : caution ? key === "ttc" ? "warning" : "risk" : "normal"}>
          <dt>{label}{enabled && note && <small>{note}</small>}</dt>
          <dd>{state}{showTime && <small>{key === "ttc" ? t("Warning at ", "Cảnh báo lúc ") : t("at ", "lúc ")}
            {event.at.toFixed(2)} s</small>}</dd>
        </div>;
      })}
    </dl>
    <p>{t("Estimates use planned routes. Route completion requires a run.",
      "Ước tính theo tuyến đã lập. Cần chạy mô phỏng để xác định hoàn thành tuyến.")}</p>
  </aside>;
}
