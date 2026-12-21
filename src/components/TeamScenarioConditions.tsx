import { useEffect, useId, useState, type CSSProperties } from "react";
import { useLocale } from "../localeContext";
import { teamObject, type TeamObject } from "../services/teamContracts";
import type { ScenarioOracleState } from "../hooks/useScenarioOracle";
import { schemaUpdate } from "../services/teamSchemaEditor";
import { displayScenarioTime, isScenarioTimeout, maxScenarioTimeout, minScenarioTimeout,
  scenarioTimeHasError, toScenarioSeconds, type TimeUnit } from "../services/teamScenarioTime";
import {
  applyWeatherPreset, defaultWeatherPreset, isWeatherPreset, isWeatherValue, matchingWeatherPreset, weatherPresetOptions,
  setWeatherValue, weatherFields, weatherPresetDefaults, weatherValidationIssues, type WeatherField, type WeatherKey,
} from "../services/teamScenarioWeather";
import { Icon } from "./Icon";
import { TeamScenarioOracleRules } from "./TeamScenarioOracleRules";
import "./TeamScenarioConditions.css";

type Props = {
  content: TeamObject;
  presets?: readonly string[];
  readOnly: boolean;
  onChange: (content: TeamObject) => void;
  oracleState: ScenarioOracleState;
  onValidityChange?: (valid: boolean) => void;
};

const translateNumber = (value: number) => String(value).replace("-", "−");
const rangeText = ({ min, max, unit }: WeatherField) => max === null
  ? `≥ ${translateNumber(min)}${unit}`
  : `${translateNumber(min)}–${translateNumber(max)}${unit}`;

function inputValue(field: WeatherField, text: string): number | undefined {
  const normalized = text.trim();
  if (!normalized && field.key === "sun_azimuth_angle") return undefined;
  return /^[-+]?(?:\d+(?:[.,]\d*)?|[.,]\d+)$/.test(normalized) ? Number(normalized.replace(",", ".")) : NaN;
}

function weatherPreviewStyle(values: Record<WeatherKey, number>): CSSProperties {
  const { sun_altitude_angle: sun, sun_azimuth_angle: azimuth } = values;
  const night = sun < 0;
  const dusk = sun >= 0 && sun <= 20;
  const fog = Math.min(0.86, values.fog_density / 100 * (1 / (1 + values.fog_distance / 180)));
  return {
    "--sky-top": night ? "#152638" : dusk ? "#636f9d" : "#548fc9",
    "--sky-bottom": night ? "#48566b" : dusk ? "#f4b48b" : "#c9e5ed",
    "--weather-sun": night ? "#eaf3ff" : "#fff1bd",
    "--weather-sun-x": `${azimuth < 0 ? 74 : 10 + azimuth / 4.5}%`,
    "--weather-sun-y": `${night ? 20 : 47 - sun * 0.4}%`,
    "--weather-sun-opacity": 1 - values.cloudiness * 0.007,
    "--weather-clouds": values.cloudiness / 100,
    "--weather-rain": values.precipitation / 100,
    "--weather-fog": fog,
    "--weather-wet": Math.max(values.wetness, values.precipitation_deposits) / 100,
    "--weather-wind": `${-15 - values.wind_intensity * 0.2}deg`,
    "--weather-land": night ? "#223a3a" : "#4f6e5c",
  } as CSSProperties;
}

export function TeamScenarioConditions({ content, presets, readOnly, onChange, oracleState, onValidityChange }: Props) {
  const { locale } = useLocale();
  const t = (en: string, vi: string) => locale === "vi" ? vi : en;
  const id = useId();
  const [panel, setPanel] = useState<"weather" | "oracle">("weather");
  const [edits, setEdits] = useState<Partial<Record<WeatherKey, string>>>({});
  const [timeUnit, setTimeUnit] = useState<TimeUnit>("seconds");
  const [timeEdit, setTimeEdit] = useState<string | null>(null);
  const execution = teamObject(content.execution);
  const timeout = execution.timeout_s;
  const oracle = oracleState.latest;
  const version = oracle ? "v" + oracle.version : "";
  const name = oracle?.name.trim() ?? "";
  const oracleLabel = name.split(/\s+/).at(-1)?.toLowerCase() === version
    ? name : [name, version].filter(Boolean).join(" · ");
  const timeText = timeEdit ?? (typeof timeout === "number" ? displayScenarioTime(timeout, timeUnit) : (timeout == null ? "" : String(timeout)));
  const timeInvalid = timeEdit !== null ? !isScenarioTimeout(toScenarioSeconds(timeEdit, timeUnit)) : scenarioTimeHasError(content);
  const weather = teamObject(content.weather);
  const preset = isWeatherPreset(weather.preset) ? weather.preset : defaultWeatherPreset;
  const defaults = weatherPresetDefaults(preset);
  const presetOptions = weatherPresetOptions(preset, presets);
  const values = { ...defaults };
  const invalid = new Set(weatherValidationIssues(content).map(field => field.key));
  for (const field of weatherFields) {
    const value = weather[field.key];
    const edit = edits[field.key];
    if (isWeatherValue(field, value)) values[field.key] = value;
    if (edit !== undefined) {
      const parsed = inputValue(field, edit);
      if (parsed !== undefined && !isWeatherValue(field, parsed)) invalid.add(field.key);
    }
  }
  const isValid = invalid.size === 0;

  useEffect(() => { onValidityChange?.(readOnly || (isValid && !timeInvalid)); }, [isValid, timeInvalid, onValidityChange, readOnly]);
  useEffect(() => () => onValidityChange?.(true), [onValidityChange]);

  function changeField(field: WeatherField, text: string) {
    setEdits(current => ({ ...current, [field.key]: text }));
    const number = inputValue(field, text);
    if (number === undefined || isWeatherValue(field, number)) onChange(setWeatherValue(content, field, number, presets));
  }

  function changeTime(text: string, unit: TimeUnit) {
    setTimeEdit(text);
    const seconds = toScenarioSeconds(text, unit);
    if (isScenarioTimeout(seconds) && seconds !== timeout) onChange(schemaUpdate(content, ["execution", "timeout_s"], seconds));
  }

  const previewLabel = t("Weather preview illustration", "Ảnh minh họa xem trước thời tiết");
  const shownPreset = isValid ? matchingWeatherPreset(weather, presetOptions) ?? "Custom" : "Custom";

  function renderField(field: WeatherField) {
    const fieldId = `${id}-${field.key}`;
    const azimuth = field.key === "sun_azimuth_angle";
    const override = weather[field.key];
    const text = edits[field.key] ?? (override !== undefined ? String(override) : azimuth ? "" : String(values[field.key]));
    const hasIssue = invalid.has(field.key);
    return <div className="team-weather-field" key={field.key}>
      <label htmlFor={fieldId}>{t(field.en, field.vi)}</label>
      <input id={fieldId} type="text" inputMode="decimal" disabled={readOnly} value={text}
        placeholder={azimuth ? t("Auto (−1°)", "Tự động (−1°)") : undefined}
        title={azimuth ? t("Leave blank for automatic direction.", "Để trống để chọn hướng tự động.") : undefined}
        aria-invalid={hasIssue || undefined}
        aria-describedby={`${fieldId}-bounds${hasIssue ? ` ${fieldId}-error` : ""}`}
        onChange={event => changeField(field, event.target.value)}
        onBlur={() => {
          if (hasIssue) return;
          setEdits(current => {
            const next = { ...current };
            delete next[field.key];
            return next;
          });
        }} />
      <small id={`${fieldId}-bounds`}>{rangeText(field)}</small>
      {hasIssue && <small className="team-weather-error" id={`${fieldId}-error`} role="alert">
        {t("Enter a value in", "Nhập giá trị trong khoảng")} {rangeText(field)}.
      </small>}
    </div>;
  }

  return <section className="team-conditions" aria-label={t("Weather and Oracle", "Thời tiết và Oracle")}>
    <div className="team-condition-switch" role="group" aria-label={t("Scenario settings", "Cấu hình kịch bản")}>
      <button type="button" aria-pressed={panel === "weather"} data-error={!isValid} onClick={() => setPanel("weather")}>
        <Icon name="cloud" size={19} />{t("Weather", "Thời tiết")}
      </button>
      <button type="button" aria-pressed={panel === "oracle"} onClick={() => setPanel("oracle")}>
        <Icon name="oracles" size={19} />Oracle
      </button>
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
        {timeInvalid && <small id={`${id}-time-error`} className="team-weather-error" role="alert">
          {t("Enter a duration between 10 seconds and 60 minutes.", "Nhập thời gian từ 10 giây đến 60 phút.")}
        </small>}
      </div>
    </div>
    {panel === "weather" ? <div className="team-condition-content team-weather-panel">
      <div className="team-condition-intro">
        <label>{t("Weather preset", "Mẫu thời tiết")}
          <select value={shownPreset} disabled={readOnly} onChange={event => {
            if (!isWeatherPreset(event.target.value)) return;
            setEdits({});
            onChange(applyWeatherPreset(content, event.target.value));
          }}>
            {shownPreset === "Custom" && <option value="Custom">{t("Custom", "Custom · Tùy chỉnh")}</option>}
            {presetOptions.map(option => <option key={option} value={option}>{option}</option>)}
          </select>
        </label>
        <div className="team-weather-preview" role="img" aria-label={previewLabel} style={weatherPreviewStyle(values)}>
          <span className="team-weather-sun" /><span className="team-weather-clouds" />
          <span className="team-weather-hills" /><span className="team-weather-road" />
          <span className="team-weather-fog" /><span className="team-weather-rain" />
        </div>
      </div>
      <div className="team-weather-fields">{weatherFields.slice(0, 4).map(renderField)}</div>
      <div className="team-weather-fields">{weatherFields.slice(4).map(renderField)}</div>
    </div> : <div className="team-condition-content">
      {oracleState.loading ? <p role="status">{t("Loading Oracle…", "Đang tải Oracle…")}</p> : <>
        {oracle && <div className="team-oracle-summary">
          <div className="team-oracle-version">
            <span>{t("Latest Oracle version", "Phiên bản Oracle mới nhất")}</span>
            <strong>{oracleLabel}</strong>
          </div>
          <p className="team-condition-note">{t(
            "The 2D preview automatically uses the latest Oracle version. You can only view its rules here.",
            "Bản xem trước 2D tự động dùng phiên bản Oracle mới nhất. Bạn chỉ có thể xem các quy tắc tại đây.",
          )}</p>
          <TeamScenarioOracleRules oracle={oracle} />
        </div>}
        {oracleState.rules.estimated && oracleState.rules.ttc && <div className="team-oracle-estimate">
          <p role="status">{!oracle && (oracleState.failed
            ? t("Could not load Oracle versions.", "Không tải được danh sách phiên bản Oracle.")
            : t("No Oracle versions are available.", "Chưa có phiên bản Oracle."))}{" "}
            {t(
              `The 2D preview uses an estimated TTC threshold of ${oracleState.rules.ttcThresholdS} s.`,
              `Bản xem trước 2D dùng ngưỡng TTC ước tính ${oracleState.rules.ttcThresholdS} giây.`,
            )}</p>
          <button type="button" className="btn btn-light" onClick={oracleState.retry}>{t("Retry", "Thử lại")}</button>
        </div>}
      </>}
    </div>}
  </section>;
}
