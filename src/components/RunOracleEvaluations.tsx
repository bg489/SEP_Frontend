import { useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { useAsyncAction } from "../hooks/useAsyncAction";
import { useLocale } from "../localeContext";
import { TeamApiError } from "../services/teamClient";
import type { OracleConfig, RunResult } from "../services/teamOperations";
import { Icon } from "./Icon";

type Props = {
  result: RunResult;
  originalOracleConfigId?: string | null;
  loadConfigs: () => Promise<OracleConfig[]>;
  onReevaluate: (oracleConfigId: string) => Promise<boolean | undefined>;
  canReevaluate: boolean;
  reevaluating: boolean;
};

const errorText = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);

export function RunOracleEvaluations({
  result, originalOracleConfigId, loadConfigs, onReevaluate, canReevaluate, reevaluating,
}: Props) {
  const { locale } = useLocale();
  const t = (en: string, vi: string) => locale === "vi" ? vi : en;
  const titleId = useId();
  const mounted = useRef(false);
  const action = useAsyncAction();
  const [configs, setConfigs] = useState<OracleConfig[] | null>(null);
  const [configError, setConfigError] = useState("");
  const [oracleConfigId, setOracleConfigId] = useState("");
  const [evaluationError, setEvaluationError] = useState("");
  const [saved, setSaved] = useState(false);
  const loadingConfigs = action.isPending("configs");
  const evaluatedConfigs = new Set(result.evaluations.map(evaluation => evaluation.oracleConfigId));
  const availableConfigs = configs?.filter(config => !evaluatedConfigs.has(config.id));
  const selectedConfig = availableConfigs?.find(config => config.id === oracleConfigId);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const fetchConfigs = () => void action.run("configs", async () => {
    setConfigError("");
    try {
      const data = await loadConfigs();
      if (mounted.current) setConfigs(data);
    } catch (reason) {
      if (mounted.current) setConfigError(errorText(reason));
    }
  });

  const reevaluate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canReevaluate || !result.telemetryReceivedAt || !selectedConfig || reevaluating) return;
    setEvaluationError("");
    setSaved(false);
    try {
      if (await onReevaluate(selectedConfig.id) && mounted.current) {
        setOracleConfigId("");
        setSaved(true);
      }
    } catch (reason) {
      if (!mounted.current) return;
      setEvaluationError(reason instanceof TeamApiError && reason.code === "TELEMETRY_MISSING"
        ? t("The telemetry file for this run is missing. Reevaluation requires the original recording.",
          "Không tìm thấy tệp telemetry của lượt này. Cần bản ghi gốc để đánh giá lại.")
        : errorText(reason));
    }
  };

  return <section className="ops-section-space" aria-labelledby={titleId}>
    <h4 id={titleId}>{t("Oracle evaluations", "Các lần đánh giá Oracle")}</h4>
    {canReevaluate && (result.telemetryReceivedAt ? <details onToggle={event => {
      if (event.currentTarget.open && !configs && !configError) fetchConfigs();
    }}>
      <summary>{t("Reevaluate this run", "Đánh giá lại lượt này")}</summary>
      {loadingConfigs && <p className="ops-note" role="status">{t("Loading Oracle configurations…", "Đang tải cấu hình Oracle…")}</p>}
      {configError && <>
        <p className="ops-run-error" role="alert">{configError}</p>
        <div className="ops-actions"><button type="button" className="btn btn-secondary" onClick={fetchConfigs}>
          {t("Retry loading Oracle configurations", "Thử tải lại cấu hình Oracle")}
        </button></div>
      </>}
      {availableConfigs?.length ? <form className="ops-section-space" onSubmit={reevaluate}>
        <label className="ops-oracle-select">{t("Oracle configuration for reevaluation", "Cấu hình Oracle để đánh giá lại")}
          <select value={selectedConfig?.id ?? ""} disabled={reevaluating} onChange={event => setOracleConfigId(event.target.value)}>
            <option value="">{t("Select a configuration", "Chọn cấu hình")}</option>
            {availableConfigs.map(config => <option key={config.id} value={config.id}>{config.name} · v{config.version}</option>)}
          </select>
        </label>
        <div className="ops-actions ops-section-space">
          <button className="btn btn-secondary" type="submit" disabled={reevaluating || !selectedConfig}>
            {reevaluating ? <span className="button-spinner" aria-hidden="true" /> : <Icon name="refresh" />}
            {reevaluating ? t("Reevaluating…", "Đang đánh giá lại…") : t("Reevaluate run", "Đánh giá lại lượt chạy")}
          </button>
        </div>
      </form> : availableConfigs && <p className="ops-note">
        {t("No other Oracle configuration is available for this run.", "Hiện không có cấu hình Oracle khác để đánh giá lượt này.")}
      </p>}
      {saved && <p className="ops-note" role="status">{t("Oracle reevaluation saved.", "Đã lưu kết quả đánh giá lại Oracle.")}</p>}
      {evaluationError && <p className="ops-run-error" role="alert">{evaluationError}</p>}
    </details> : <p className="ops-note">{t("Reevaluation requires recorded telemetry.", "Cần tệp telemetry đã ghi để đánh giá lại.")}</p>)}
    {result.evaluations.length > 1 && <p className="ops-note">
      {t("The run verdict comes from its original Oracle evaluation.", "Kết luận của lượt chạy lấy từ lần đánh giá Oracle ban đầu.")}
    </p>}
    {result.evaluations.map(evaluation => <article className="ops-evaluation" key={evaluation.id}>
      <div className="ops-panel-heading">
        <div>
          <h4>Oracle v{evaluation.oracleVersion}</h4>
          {originalOracleConfigId && <p>{evaluation.oracleConfigId === originalOracleConfigId
            ? t("Original evaluation", "Đánh giá ban đầu") : t("Reevaluation", "Đánh giá lại")}</p>}
        </div>
        <span className={`ops-verdict ${evaluation.verdict.toLowerCase()}`}>{evaluation.verdict}</span>
      </div>
      <p className="ops-note">{new Date(evaluation.evaluatedAt).toLocaleString(locale === "vi" ? "vi-VN" : "en-GB")}
        {" · "}{t("Config", "Cấu hình")} {evaluation.oracleConfigId}{" · "}{t("Evaluation", "Lần đánh giá")} {evaluation.id}
        {" · "}{evaluation.violations.length} {t("violations", "vi phạm")}
      </p>
      {evaluation.errorReason && <p className="ops-run-error">{evaluation.errorReason}</p>}
      {evaluation.violations.length ? <div className="ops-table-scroll">
        <table className="ops-table">
          <thead><tr><th>{t("Check", "Điều kiện")}</th><th>{t("Severity", "Mức độ")}</th><th>{t("Time", "Thời điểm")}</th>
            <th>{t("Duration", "Thời lượng")}</th><th>{t("Measured evidence", "Bằng chứng đo được")}</th></tr></thead>
          <tbody>{evaluation.violations.map(violation => <tr key={violation.id}>
            <td><b>{violation.check}</b></td><td>{violation.severity}</td><td>{violation.t.toFixed(2)} s</td>
            <td>{violation.durationS === null ? "—" : `${violation.durationS.toFixed(2)} s`}</td>
            <td><pre className="ops-evidence-json">{JSON.stringify(violation.details, null, 2)}</pre></td>
          </tr>)}</tbody>
        </table>
      </div> : <p className="ops-note">{t("No violations were reported by this oracle evaluation.", "Lần đánh giá Oracle này không báo vi phạm.")}</p>}
    </article>)}
  </section>;
}
