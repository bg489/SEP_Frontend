import { useEffect, useId, useState, type CSSProperties } from "react";
import { useLocale } from "../localeContext";
import { teamObject, teamString, type TeamApiClient, type TeamObject } from "../services/teamContracts";
import { schemaUpdate } from "../services/teamSchemaEditor";
import { displayScenarioTime, isScenarioTimeout, maxScenarioTimeout, minScenarioTimeout,
  scenarioTimeHasError, toScenarioSeconds, type TimeUnit } from "../services/teamScenarioTime";
import { operationsApi, type OracleConfig } from "../services/teamOperations";
import {
  applyWeatherPreset, defaultWeatherPreset, isWeatherPreset, isWeatherValue, knownWeatherPresets,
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
  client: TeamApiClient;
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

export function TeamScenarioConditions({ content, presets, readOnly, onChange, client, onValidityChange }: Props) {
  const { locale } = useLocale();
  const t = (en: string, vi: string) => locale === "vi" ? vi : en;
  const id = useId();
  const [panel, setPanel] = useState<"weather" | "oracle">("weather");
  const [edits, setEdits] = useState<Partial<Record<WeatherKey, string>>>({});
  const [oracleRequest, setOracleRequest] = useState(0);
  const [oracleResult, setOracleResult] = useState<{ configs: OracleConfig[]; error?: string }>();
  const [timeUnit, setTimeUnit] = useState<TimeUnit>("seconds");
  const [timeEdit, setTimeEdit] = useState<string | null>(null);
  const execution = teamObject(content.execution);
  const timeout = execution.timeout_s;
  const selectedOracle = teamString(execution.oracle_config_id);
  const timeText = timeEdit ?? (typeof timeout === "number" ? displayScenarioTime(timeout, timeUnit) : (timeout == null ? "" : String(timeout)));
  const timeInvalid = timeEdit !== null ? !isScenarioTimeout(toScenarioSeconds(timeEdit, timeUnit)) : scenarioTimeHasError(content);
  const weather = teamObject(content.weather);
  const preset = isWeatherPreset(weather.preset) ? weather.preset : defaultWeatherPreset;
  const defaults = weatherPresetDefaults(preset);
  const presetOptions = [...new Set([...((presets?.length ? presets : knownWeatherPresets).filter(isWeatherPreset)), preset])];
  const values = { ...defaults };
  const invalid = new Set(weatherValidationIssues(content).map(field => field.key));
  const custom = weatherFields.some(field => field.key in weather && weather[field.key] !== defaults[field.key]);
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

  useEffect(() => {
    if (panel !== "oracle" || oracleResult) return;
    let active = true;
    operationsApi(client).listOracleConfigs()
      .then(configs => { if (active) setOracleResult({ configs }); })
      .catch(reason => { if (active) setOracleResult({ configs: [], error: String(reason instanceof Error ? reason.message : reason) }); });
    return () => { active = false; };
  }, [client, oracleRequest, oracleResult, panel]);

  function changeField(field: WeatherField, text: string) {
    setEdits(current => ({ ...current, [field.key]: text }));
    const number = inputValue(field, text);
    if (number === undefined || isWeatherValue(field, number)) onChange(setWeatherValue(content, field, number));
  }

  function changeTime(text: string, unit: TimeUnit) {
    setTimeEdit(text);
    const seconds = toScenarioSeconds(text, unit);
    if (isScenarioTimeout(seconds) && seconds !== timeout) onChange(schemaUpdate(content, ["execution", "timeout_s"], seconds));
  }

  const oracle = oracleResult?.configs.find(config => config.id === selectedOracle);
  const previewLabel = t("Weather preview illustration", "Ảnh minh họa xem trước thời tiết");
  const shownPreset = custom || !isValid ? "Custom" : preset;

  return <section className="team-conditions" aria-label={t("Weather and Oracle", "Thời tiết và Oracle")}>
    <div className="team-condition-switch" role="group" aria-label={t("Scenario settings", "Cấu hình kịch bản")}>
      <button type="button" aria-pressed={panel === "weather"} onClick={() => setPanel("weather")}>
        <Icon name="cloud" size={19} />{t("Weather", "Thời tiết")}
      </button>
      <button type="button" aria-pressed={panel === "oracle"} onClick={() => setPanel("oracle")}>
        <Icon name="oracles" size={19} />Oracle
      </button>
      <div className="team-condition-time">
        <div className="team-condition-time-heading">
          <Icon name="clock" size={17} />
          <label htmlFor={`${id}-time`}>{t("Time", "Thời gian")}</label>
          <small id={`${id}-time-bounds`}>{minScenarioTimeout}–{maxScenarioTimeout} {t("s", "giây")}</small>
        </div>
        <div className="team-condition-time-fields">
          <input id={`${id}-time`} type="text" inputMode="decimal" value={timeText} disabled={readOnly}
            aria-invalid={timeInvalid || undefined}
            aria-describedby={`${id}-time-bounds${timeInvalid ? ` ${id}-time-error` : ""}`}
            placeholder={t("e.g. 15", "Ví dụ 15")}
            onChange={event => changeTime(event.target.value, timeUnit)}
            onBlur={() => { if (!timeInvalid) setTimeEdit(null); }} />
          <select aria-label={t("Time unit", "Đơn vị thời gian")} value={timeUnit} onChange={event => {
            const unit = event.target.value as TimeUnit;
            setTimeUnit(unit);
            if (!readOnly && timeEdit !== null && timeInvalid) changeTime(timeEdit, unit);
            else setTimeEdit(null);
          }}>
            <option value="seconds">{t("Seconds", "Giây")}</option>
            <option value="minutes">{t("Minutes", "Phút")}</option>
          </select>
        </div>
        {timeInvalid && <small id={`${id}-time-error`} className="team-weather-error">
          {t("Enter a duration between 10 seconds and 60 minutes.", "Nhập thời gian từ 10 giây đến 60 phút.")}
        </small>}
      </div>
    </div>
    {panel === "weather" ? <div className="team-condition-content">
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
        {shownPreset === "Custom" && <p>{t("Base preset", "Mẫu gốc")} <b>{preset}</b></p>}
      </div>
      <figure className="team-weather-figure">
        <div className="team-weather-preview" role="img" aria-label={previewLabel} style={weatherPreviewStyle(values)}>
          <span className="team-weather-sun" /><span className="team-weather-clouds" />
          <span className="team-weather-hills" /><span className="team-weather-road" />
          <span className="team-weather-fog" /><span className="team-weather-rain" />
        </div>
        <figcaption>{previewLabel}</figcaption>
      </figure>
      <div className="team-weather-fields">
        {weatherFields.map(field => {
          const fieldId = `${id}-${field.key}`;
          const automatic = field.key === "sun_azimuth_angle" && !(field.key in weather);
          const override = weather[field.key];
          const text = edits[field.key] ?? (automatic ? "" : override === undefined ? String(values[field.key]) : String(override));
          const hasIssue = invalid.has(field.key);
          return <div className="team-weather-field" key={field.key}>
            <div><label htmlFor={fieldId}>{t(field.en, field.vi)}</label><small id={`${fieldId}-bounds`}>{rangeText(field)}</small></div>
            <input id={fieldId} type="text" inputMode="decimal" disabled={readOnly} value={text}
              placeholder={field.key === "sun_azimuth_angle" ? t("Auto (−1°)", "Tự động (−1°)") : undefined}
              aria-invalid={hasIssue || undefined}
              aria-describedby={`${fieldId}-bounds${hasIssue ? ` ${fieldId}-error` : ""}${field.key === "sun_azimuth_angle" ? ` ${id}-azimuth` : ""}`}
              onChange={event => changeField(field, event.target.value)}
              onBlur={() => {
                if (hasIssue) return;
                setEdits(current => {
                  const next = { ...current };
                  delete next[field.key];
                  return next;
                });
              }} />
            {hasIssue && <small className="team-weather-error" id={`${fieldId}-error`}>{t("Enter a value in", "Nhập giá trị trong khoảng")} {rangeText(field)}.</small>}
          </div>;
        })}
      </div>
      <p className="team-condition-note" id={`${id}-azimuth`}>{t(
        "Leave Sun azimuth blank to use CARLA’s automatic −1° setting. Enter 0–360° for a fixed direction.",
        "Để trống góc phương vị để dùng chế độ tự động −1° của CARLA. Nhập 0–360° để đặt hướng cố định.",
      )}</p>
    </div> : <div className="team-condition-content">
      <p className="team-condition-note">{t("A new campaign uses this version by default. You can choose a different version in the campaign.", "Chiến dịch mới ưu tiên phiên bản này. Bạn có thể chọn phiên bản khác khi tạo chiến dịch.")}</p>
      {!oracleResult && <p role="status">{t("Loading Oracle configurations…", "Đang tải cấu hình Oracle…")}</p>}
      {oracleResult?.error && <div className="team-message team-error" role="alert">
        {oracleResult.error}
        <button type="button" className="btn btn-light" onClick={() => {
          setOracleResult(undefined);
          setOracleRequest(current => current + 1);
        }}>{t("Retry", "Thử lại")}</button>
      </div>}
      {oracleResult && !oracleResult.error && !oracleResult.configs.length && <p>{t("No Oracle configurations available.", "Chưa có cấu hình Oracle.")}</p>}
      {oracleResult && !oracleResult.error && (oracleResult.configs.length > 0 || selectedOracle) && <div className="team-oracle-summary">
        <label>{t("Test Oracle version", "Phiên bản Test Oracle")}
          <select value={selectedOracle} disabled={readOnly} onChange={event => {
            onChange(schemaUpdate(content, ["execution", "oracle_config_id"], event.target.value || undefined));
          }}>
            <option value="">{t("Use campaign default", "Dùng mặc định của chiến dịch")}</option>
            {selectedOracle && !oracle && <option value={selectedOracle}>{t("Saved Oracle unavailable", "Không tìm thấy Oracle đã chọn")}</option>}
            {oracleResult?.configs.map(config => <option value={config.id} key={config.id}>{config.name} · v{config.version}</option>)}
          </select>
        </label>
        {oracle?.description && <p>{oracle.description}</p>}
        {oracle && <TeamScenarioOracleRules oracle={oracle} />}
      </div>}
    </div>}
  </section>;
}
