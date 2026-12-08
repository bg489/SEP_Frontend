import { useId, useState, type FormEvent } from "react";
import { useLocale } from "../localeContext";
import type { AdminOracle, OracleInput } from "../services/teamAdministration";
import { TeamApiError } from "../services/teamClient";

const oracleRules = [
  { id: "collision", label: "Collision", vi: "Va chạm" },
  { id: "speeding", label: "Speeding", vi: "Chạy quá tốc độ" },
  { id: "freezing", label: "Freezing", vi: "Đứng yên quá lâu" },
  { id: "ttc", label: "Time to collision (TTC)", vi: "Thời gian đến va chạm (TTC)" },
  { id: "lane_invasion", label: "Lane invasion", vi: "Lấn làn" },
  { id: "red_light", label: "Red light", vi: "Vượt đèn đỏ" },
  { id: "route_incomplete", label: "Incomplete route", vi: "Chưa hoàn thành lộ trình" },
] as const;
const ruleIds = oracleRules.map(rule => rule.id);

const thresholds = [
  { key: "speedingToleranceKmh", label: "Speed tolerance (km/h)", vi: "Dung sai tốc độ (km/h)", defaultValue: 5, max: 100, allowZero: true },
  { key: "speedingMinDurationS", label: "Speeding duration (s)", vi: "Thời gian vượt tốc độ (s)", defaultValue: 2, max: 3600 },
  { key: "freezingMaxStillS", label: "Maximum stationary time (s)", vi: "Thời gian đứng yên tối đa (s)", defaultValue: 20, max: 3600 },
  { key: "ttcThresholdS", label: "TTC (s)", vi: "TTC (s)", defaultValue: 1.5, max: 60 },
  { key: "routeGoalToleranceM", label: "Goal tolerance (m)", vi: "Dung sai đích đến (m)", defaultValue: 5, max: 100 },
] as const;

export function TeamOracleConfigurations({ configurations, busy, creating, onCreate, onActivate }: {
  configurations: AdminOracle[];
  busy: boolean;
  creating: boolean;
  onCreate: (input: OracleInput) => Promise<boolean | undefined>;
  onActivate: (id: string) => void;
}) {
  const { locale } = useLocale();
  const t = (en: string, vi: string) => locale === "vi" ? vi : en;
  const formId = useId();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState("");
  const ruleField = !configurations.length || configurations.some(config => Array.isArray(config.disabledChecks))
    ? "disabledChecks"
    : configurations.some(config => Array.isArray(config.enabledChecks)) ? "enabledChecks" : undefined;
  const ruleLabel = (id: string) => {
    const rule = oracleRules.find(rule => rule.id === id);
    return rule ? t(rule.label, rule.vi) : id;
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;

    const form = event.currentTarget;
    const data = new FormData(form);
    const checked = new Set(data.getAll("oracleRules").map(String));
    const selectedRules = ruleField === "disabledChecks" ? ruleIds.filter(id => !checked.has(id)) : [...checked];
    const value = (key: string) => String(data.get(key) ?? "").trim();
    const input: OracleInput = {
      name: value("name"), description: value("description"),
      speedingToleranceKmh: Number(value("speedingToleranceKmh")),
      speedingMinDurationS: Number(value("speedingMinDurationS")),
      freezingMaxStillS: Number(value("freezingMaxStillS")),
      ttcThresholdS: Number(value("ttcThresholdS")),
      routeGoalToleranceM: Number(value("routeGoalToleranceM")),
      ...(ruleField ? { [ruleField]: selectedRules } : {}),
    };
    const validation: Record<string, string> = {};
    if (!input.name || input.name.length > 120)
      validation.name = t("Enter a name of 1 to 120 characters.", "Nhập tên từ 1 đến 120 ký tự.");
    if (input.description && input.description.length > 1000)
      validation.description = t("Enter at most 1000 characters.", "Nhập tối đa 1000 ký tự.");
    for (const threshold of thresholds) {
      const amount = input[threshold.key];
      const zeroAllowed = "allowZero" in threshold;
      if (value(threshold.key) && Number.isFinite(amount) && amount <= threshold.max && (zeroAllowed ? amount >= 0 : amount > 0))
        continue;
      validation[threshold.key] = zeroAllowed
        ? t(`Enter a number from 0 to ${threshold.max}.`, `Nhập số từ 0 đến ${threshold.max}.`)
        : t(`Enter a number greater than 0 and at most ${threshold.max}.`, `Nhập số lớn hơn 0 và tối đa ${threshold.max}.`);
    }
    if (ruleField && checked.size === 0)
      validation.oracleRules = t("Turn on at least one rule.", "Bật ít nhất một quy tắc.");
    setErrors(validation);
    setFailure("");
    const firstInvalid = Object.keys(validation)[0];
    if (firstInvalid) {
      form.querySelector<HTMLInputElement>(`[name="${firstInvalid}"]`)?.focus();
      return;
    }

    try {
      const confirmed = await onCreate(input);
      if (confirmed !== undefined) form.reset();
      if (confirmed === false) setFailure(t(
        "A version was created, but the backend did not confirm the selected rules. Check the saved version before activating it.",
        "Phiên bản đã được tạo, nhưng backend chưa xác nhận bộ quy tắc đã chọn. Kiểm tra phiên bản đã lưu trước khi chọn làm mặc định.",
      ));
    } catch (cause) {
      if (cause instanceof TeamApiError) {
        const fieldErrors = Object.entries(cause.fields).map(([key, messages]) =>
          [key === ruleField ? "oracleRules" : key, messages] as const);
        setErrors(Object.fromEntries(fieldErrors.map(([key, messages]) => [key, messages.join(" ")])));
        setFailure(fieldErrors.every(([key]) => key === "oracleRules" || data.has(key)) ? cause.summary : cause.message);
      } else {
        setFailure(cause instanceof Error ? cause.message : t("Could not create an Oracle version.", "Không thể tạo phiên bản Oracle."));
      }
    }
  };

  const fieldError = (key: string) => errors[key]
    ? <small className="admin-oracle-error" id={`${formId}-${key}-error`} role="alert">{errors[key]}</small>
    : null;
  const fieldErrorAttributes = (key: string) => ({
    "aria-invalid": errors[key] ? true : undefined,
    "aria-describedby": errors[key] ? `${formId}-${key}-error` : undefined,
  });

  return <>
    <section className="card admin-live-panel">
      <h3>{t("Immutable Oracle versions", "Phiên bản Oracle bất biến")}</h3>
      <p>{t("The active version is the default for new campaigns. Existing campaigns and evaluations keep their assigned Oracle version.",
        "Phiên bản đang hoạt động là mặc định cho campaign mới. Các campaign và kết quả đánh giá đã có giữ phiên bản Oracle được gán.")}</p>
      <div className="admin-live-scroll"><table>
        <thead><tr><th>{t("Configuration", "Cấu hình")}</th><th>{t("Thresholds", "Ngưỡng")}</th><th>{t("Enabled rules", "Quy tắc được bật")}</th><th>{t("Action", "Thao tác")}</th></tr></thead>
        <tbody>{configurations.map(config => {
          const checks = Array.isArray(config.disabledChecks)
            ? ruleIds.filter(id => !config.disabledChecks?.includes(id))
            : config.enabledChecks ?? ruleIds;
          return <tr key={config.id}>
            <td><b>{config.name} · v{config.version}</b><small>{config.description}</small><small>{new Date(config.createdAt).toLocaleString()}</small></td>
            <td>
              {thresholds.map(threshold => <small key={threshold.key}>
                {t(threshold.label, threshold.vi)} <strong>{config[threshold.key]}</strong>
              </small>)}
            </td>
            <td><details><summary>{checks.length} {t("rules enabled", "quy tắc đang bật")}</summary>
              <ul className="admin-oracle-rule-list">{checks.map(check => <li key={check}>{ruleLabel(check)}</li>)}</ul>
            </details></td>
            <td>{config.isActive
              ? <span className="badge approved">{t("Active", "Đang dùng")}</span>
              : <button className="btn btn-light" disabled={busy} onClick={() => onActivate(config.id)}>{t("Activate", "Chọn mặc định")}</button>}</td>
          </tr>;
        })}</tbody>
      </table></div>
      {!busy && !configurations.length && <p>{t("No Oracle versions are available.", "Chưa có phiên bản Oracle.")}</p>}
    </section>
    <form className="card admin-live-panel admin-oracle-form" aria-labelledby={`${formId}-title`} noValidate onSubmit={submit}
      onChange={event => {
        if (!(event.target instanceof HTMLInputElement)) return;
        const { name } = event.target;
        if (errors[name]) setErrors(current => ({ ...current, [name]: "" }));
      }}>
      <h3 id={`${formId}-title`}>{t("Create a new version", "Tạo phiên bản mới")}</h3>
      {failure && <div className="auth-message auth-error" role="alert">{failure}</div>}
      <div className="admin-live-grid">
        <div><label htmlFor={`${formId}-name`}>{t("Configuration name", "Tên cấu hình")}</label>
          <input id={`${formId}-name`} name="name" required maxLength={120} disabled={busy} {...fieldErrorAttributes("name")} />
          {fieldError("name")}
        </div>
        <div><label htmlFor={`${formId}-description`}>{t("Description", "Mô tả")}</label>
          <input id={`${formId}-description`} name="description" maxLength={1000} disabled={busy} {...fieldErrorAttributes("description")} />
          {fieldError("description")}
        </div>
        {thresholds.map(threshold => <div key={threshold.key}>
          <label htmlFor={`${formId}-${threshold.key}`}>{t(threshold.label, threshold.vi)}</label>
          <input id={`${formId}-${threshold.key}`} name={threshold.key} type="number" step="any" min={0} max={threshold.max}
            required defaultValue={threshold.defaultValue} disabled={busy} {...fieldErrorAttributes(threshold.key)} />
          {fieldError(threshold.key)}
        </div>)}
      </div>
      <fieldset className="admin-oracle-rules" disabled={busy || !ruleField} {...fieldErrorAttributes("oracleRules")}>
        <legend>{t("Oracle rules for this version", "Quy tắc Oracle cho phiên bản này")}</legend>
        {!ruleField && <p>{t("This backend uses the default rules. Upgrade the backend to create a version with custom rules.",
          "Backend hiện dùng bộ quy tắc mặc định. Cập nhật backend để tạo phiên bản với bộ quy tắc tùy chỉnh.")}</p>}
        <div className="admin-oracle-rule-grid">
          {oracleRules.map(rule => <label key={rule.id} className="ops-check">
            <input type="checkbox" name="oracleRules" value={rule.id} defaultChecked />{t(rule.label, rule.vi)}
          </label>)}
        </div>
        {fieldError("oracleRules")}
      </fieldset>
      <button className="btn btn-primary" disabled={busy}>{creating && <i className="button-spinner" />}
        {t("Create version", "Tạo phiên bản")}
      </button>
    </form>
  </>;
}
