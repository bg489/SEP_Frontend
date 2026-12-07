import { useId } from "react";
import { useLocale } from "../localeContext";
import type { FailureAnalysis, FaultGroup } from "../services/teamFailureAnalysis";
import "./TeamFailureReport.css";

type Props = {
  analysis: FailureAnalysis;
  statusLabel: string;
  onInspectFault: (fault: FaultGroup, runId: string) => void;
};

export function TeamFailureReport({ analysis, statusLabel, onInspectFault }: Props) {
  const { locale } = useLocale();
  const titleId = useId();
  const t = (en: string, vi: string) => locale === "vi" ? vi : en;
  const time = new Intl.NumberFormat(locale === "vi" ? "vi-VN" : "en-GB", { maximumFractionDigits: 3 });

  return <section className="fa-campaign-report" aria-labelledby={titleId}>
    <div className="fa-heading">
      <div>
        <h3 id={titleId}>{t("Failure report", "Báo cáo lỗi")}</h3>
        <p>{analysis.campaignCode} · {analysis.campaignName}</p>
      </div>
      <button className="btn btn-light fa-report-controls" type="button" onClick={() => window.print()}>
        {t("Print failure report", "In báo cáo lỗi")}
      </button>
    </div>

    <dl className="fa-report-facts">
      <div>
        <dt>{t("Review status", "Trạng thái duyệt")}</dt>
        <dd>{statusLabel}</dd>
      </div>
      <div>
        <dt>{t("Analysis ID", "ID phân tích")}</dt>
        <dd><code>{analysis.analysisId}</code></dd>
      </div>
      <div>
        <dt>{t("Judged runs", "Lượt đã chấm")}</dt>
        <dd>{analysis.runsJudged} · {analysis.passCount} PASS · {analysis.failCount} FAIL</dd>
      </div>
    </dl>

    <p className="fa-report-summary">{analysis.summary}</p>
    <div className="fa-stored-note">
      <b>{t("Stored review note", "Ghi chú duyệt đã lưu")}</b>
      {analysis.reviewNote?.trim() || t("No review note was saved.", "Chưa có ghi chú duyệt.")}
    </div>

    {!analysis.faults.length && <p className="fa-help">
      {t("This report has no fault groups.", "Báo cáo này không có nhóm lỗi.")}
    </p>}
    {analysis.faults.map((fault, index) => {
      const runs = [...new Set(fault.runIds)];
      const report = fault.report?.trim();
      const explanation = fault.explanation?.trim();
      return <article className="fa-report-section fa-campaign-fault" key={fault.faultId ?? `${fault.rootScenarioId}:${fault.check}:${index}`}>
        <h4>{fault.rootScenarioCode} · {fault.rootScenarioName}</h4>
        <dl className="fa-report-facts">
          <div><dt>{t("Oracle check", "Quy tắc Oracle")}</dt><dd>{fault.check}</dd></div>
          {fault.classification && <div>
            <dt>{t("Reviewed classification", "Phân loại đã duyệt")}</dt><dd>{fault.classification}</dd>
          </div>}
          <div>
            <dt>{t("First fault time", "Thời điểm phát hiện đầu tiên")}</dt>
            <dd>{Number.isFinite(fault.firstT) && fault.firstT >= 0
              ? `${time.format(fault.firstT)} s`
              : t("Unavailable", "Chưa có dữ liệu")}</dd>
          </div>
        </dl>
        {fault.classificationNote?.trim() && <p><b>{t("Classification note", "Ghi chú phân loại")}</b> {fault.classificationNote}</p>}
        {report ? <p>{report}</p> : <p>{t("No generated report for this fault.", "Chưa có báo cáo cho lỗi này.")}</p>}
        {explanation && !report?.includes(explanation) && <p>{explanation}</p>}
        {!report && !explanation && <p>{t("No explanation was recorded.", "Chưa có giải thích cho lỗi này.")}</p>}
        {runs.length ? <>
          <div className="fa-run-links fa-report-controls">
            {runs.map(runId => <button className="fa-run-link" key={runId} type="button" onClick={() => onInspectFault(fault, runId)}>
              {runId === fault.firstDetectedRunId ? t("Inspect first detection", "Xem lượt phát hiện đầu")
                : t("Inspect linked run", "Xem lượt liên kết")} <code>{runId}</code>
            </button>)}
          </div>
          <p className="fa-report-print-runs">{t("Evidence run IDs", "ID lượt chạy có bằng chứng")} · {runs.join(", ")}</p>
        </> : <p>{t("No linked runs were recorded.", "Chưa có lượt chạy liên kết.")}</p>}
      </article>;
    })}
  </section>;
}
