import { useEffect, useId, useState, useSyncExternalStore } from "react";
import { useLocale } from "../localeContext";
import { teamObject, type TeamObject } from "../services/teamContracts";
import type { ScenarioOracleState } from "../hooks/useScenarioOracle";
import { createOraclePlayback } from "../services/teamScenarioOracle";
import { schemaUpdate } from "../services/teamSchemaEditor";
import { displayScenarioTime, isScenarioTimeout, maxScenarioTimeout, minScenarioTimeout,
  scenarioTimeHasError, toScenarioSeconds, type TimeUnit } from "../services/teamScenarioTime";
import { Icon } from "./Icon";
import { OracleSummary } from "./TeamScenarioOracleRules";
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
      {oracle ? <OracleSummary oracle={oracle} {...frame} note={t(
        "The 2D preview uses the active Oracle.",
        "Mô phỏng 2D sử dụng Oracle đang hoạt động.",
      )} /> : <OraclePreviewNotice state={oracleState} />}
    </div>
  </section>;
}

export function OraclePreviewNotice({ state }: { state: ScenarioOracleState }) {
  const vi = useLocale().locale === "vi";
  if (state.latest) return null;
  if (state.loading) return <p role="status">{vi ? "Đang tải Oracle…" : "Loading Oracle…"}</p>;
  return <div className="team-oracle-estimate">
    <p role="alert">{state.failed
      ? vi ? "Không tải được Oracle. Tạm dừng mô phỏng 2D." : "Could not load Oracle. 2D preview paused."
      : vi ? "Chưa có cấu hình Oracle hợp lệ để mô phỏng 2D." : "A valid Oracle is required for the 2D preview."}</p>
    <button type="button" className="btn btn-light" onClick={state.retry}>{vi ? "Tải lại Oracle" : "Retry Oracle"}</button>
  </div>;
}
