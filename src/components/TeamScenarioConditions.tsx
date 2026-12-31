import { useEffect, useId, useState, useSyncExternalStore } from "react";
import { useLocale } from "../localeContext";
import { teamObject, type TeamObject } from "../services/teamContracts";
import type { ScenarioOracleState } from "../hooks/useScenarioOracle";
import { createOraclePlayback } from "../services/teamScenarioOracle";
import { schemaUpdate } from "../services/teamSchemaEditor";
import { displayScenarioTime, isScenarioTimeout, maxScenarioTimeout, minScenarioTimeout,
  scenarioTimeHasError, toScenarioSeconds, type TimeUnit } from "../services/teamScenarioTime";
import { Icon } from "./Icon";
import { TeamScenarioOracleRules } from "./TeamScenarioOracleRules";
import "./TeamScenarioConditions.css";

type Props = {
  content: TeamObject;
  readOnly: boolean;
  onChange: (content: TeamObject) => void;
  oracleState: ScenarioOracleState;
  playback?: ReturnType<typeof createOraclePlayback>;
  onValidityChange?: (valid: boolean) => void;
};

const idlePlayback = createOraclePlayback();

export function TeamScenarioConditions({ content, readOnly, onChange, oracleState, playback = idlePlayback, onValidityChange }: Props) {
  const frame = useSyncExternalStore(playback.subscribe, playback.getSnapshot);
  const { locale } = useLocale();
  const t = (en: string, vi: string) => locale === "vi" ? vi : en;
  const id = useId();
  const [timeUnit, setTimeUnit] = useState<TimeUnit>("seconds");
  const [timeEdit, setTimeEdit] = useState<string | null>(null);
  const execution = teamObject(content.execution);
  const timeout = execution.timeout_s;
  const oracle = oracleState.latest;
  const name = oracle?.name.trim().replace(/\s+(?:·\s*)?v(\d+)$/i,
    (suffix, version) => version === String(oracle.version) ? "" : suffix);
  const timeText = timeEdit ?? (typeof timeout === "number" ? displayScenarioTime(timeout, timeUnit) : (timeout == null ? "" : String(timeout)));
  const timeInvalid = timeEdit !== null ? !isScenarioTimeout(toScenarioSeconds(timeEdit, timeUnit)) : scenarioTimeHasError(content);

  useEffect(() => { onValidityChange?.(readOnly || !timeInvalid); }, [timeInvalid, onValidityChange, readOnly]);
  useEffect(() => () => onValidityChange?.(true), [onValidityChange]);

  function changeTime(text: string, unit: TimeUnit) {
    setTimeEdit(text);
    const seconds = toScenarioSeconds(text, unit);
    if (isScenarioTimeout(seconds) && seconds !== timeout) onChange(schemaUpdate(content, ["execution", "timeout_s"], seconds));
  }

  return <section className="team-conditions" aria-label={t("Oracle and time", "Oracle và thời gian")}>
    <div className="team-condition-heading">
      <h3><Icon name="oracles" size={19} />Oracle</h3>
      <div className="team-condition-time">
        <div className="team-condition-time-heading">
          <Icon name="clock" size={17} />
          <label htmlFor={`${id}-time`}>{t("Time", "Thời gian")}</label>
          <small id={`${id}-time-bounds`} hidden>{minScenarioTimeout}–{maxScenarioTimeout} {t("s", "giây")}</small>
        </div>
        <div className="team-condition-time-fields">
          <input id={`${id}-time`} type="text" inputMode="decimal" value={timeText} disabled={readOnly}
            aria-invalid={timeInvalid || undefined}
            aria-describedby={`${id}-time-bounds${timeInvalid ? ` ${id}-time-error` : ""}`}
            placeholder={t("e.g. 15", "Ví dụ 15")}
            title={t("Simulation time limit, 10 seconds to 60 minutes", "Thời hạn mô phỏng, từ 10 giây đến 60 phút")}
            onChange={event => changeTime(event.target.value, timeUnit)}
            onBlur={() => { if (!timeInvalid) setTimeEdit(null); }} />
          <select aria-label={t("Time unit", "Đơn vị thời gian")} disabled={readOnly} value={timeUnit} onChange={event => {
            const unit = event.target.value as TimeUnit;
            setTimeUnit(unit);
            if (!readOnly && timeEdit !== null && timeInvalid) changeTime(timeEdit, unit);
            else setTimeEdit(null);
          }}>
            <option value="seconds">{t("Seconds", "Giây")}</option>
            <option value="minutes">{t("Minutes", "Phút")}</option>
          </select>
        </div>
        {timeInvalid && <small id={`${id}-time-error`} className="team-condition-error" role="alert">
          {t("Enter a duration between 10 seconds and 60 minutes.", "Nhập thời gian từ 10 giây đến 60 phút.")}
        </small>}
      </div>
    </div>
    <div className="team-condition-content">
      {oracleState.loading ? <p role="status">{t("Loading Oracle…", "Đang tải Oracle…")}</p> : <>
        {oracle && <div className="team-oracle-summary">
          <dl className="team-oracle-version">
            <div><dt>{t("Name", "Tên")}</dt><dd translate="no">{name || "Oracle"}</dd></div>
            <div><dt>{t("Version", "Phiên bản")}</dt><dd>{oracle.version}</dd></div>
          </dl>
          <p className="team-condition-note">{t(
            "The 2D preview uses the latest Oracle version.",
            "Mô phỏng 2D sử dụng phiên bản Oracle mới nhất.",
          )}</p>
          <TeamScenarioOracleRules oracle={oracle} {...frame} />
        </div>}
        {oracleState.rules.estimated && oracleState.rules.ttc && <div className="team-oracle-estimate">
          <p role="status">{!oracle && (oracleState.failed
            ? t("Could not load Oracle versions.", "Không tải được danh sách phiên bản Oracle.")
            : t("No Oracle versions are available.", "Chưa có phiên bản Oracle."))}{" "}
            {t("The 2D preview uses an estimated threshold.", "Mô phỏng 2D đang dùng ngưỡng ước tính.")}</p>
          <button type="button" className="btn btn-light" onClick={oracleState.retry}>{t("Retry", "Thử lại")}</button>
        </div>}
      </>}
    </div>
  </section>;
}
