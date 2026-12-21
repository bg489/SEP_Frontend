import { useId, useState, type ComponentProps, type FormEvent } from "react";
import { useLocale } from "../localeContext";
import { mapVariantLabel } from "../data/mapNames";
import type { ManagedWorker, WorkerRegistration } from "../services/teamAdministration";
import { TeamApiError } from "../services/teamClient";

const carlaVersion = "0.9.16";
const supportedMaps = [
  "Town01", "Town01_Opt", "Town02", "Town02_Opt", "Town03", "Town03_Opt",
  "Town04", "Town04_Opt", "Town05", "Town05_Opt", "Town10HD", "Town10HD_Opt",
];

// Accept copied CARLA IDs as well as either locale's displayed name.
function workerMapId(input: string) {
  const name = input.trim();
  return supportedMaps.find(id => mapVariantLabel(id, "en") === name || mapVariantLabel(id, "vi") === name) ?? name;
}
type WorkerField = keyof WorkerRegistration;
type FieldErrors = Partial<Record<WorkerField, string>>;

export function TeamWorkerConfigurationForm({ worker, busy, saving, checking, onCheck, onSave, onCancel }: {
  worker?: ManagedWorker;
  busy: boolean;
  saving: boolean;
  checking: boolean;
  onCheck: (input: WorkerRegistration) => Promise<void>;
  onSave: (input: WorkerRegistration) => Promise<void>;
  onCancel: () => void;
}) {
  const { locale } = useLocale();
  const t = (en: string, vi: string) => locale === "vi" ? vi : en;
  const id = useId();
  const [errors, setErrors] = useState<FieldErrors>({});
  const [failure, setFailure] = useState("");
  const [validated, setValidated] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;

    const form = event.currentTarget;
    const intent = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("data-action");
    const onlyCheck = Boolean(worker) && intent === "check";
    const data = new FormData(form);
    const value = (field: WorkerField) => String(data.get(field) ?? "").trim();
    const input: WorkerRegistration = {
      name: worker?.name ?? value("name"),
      host: value("host"),
      rpcPort: Number(value("rpcPort")),
      carlaVersion: value("carlaVersion"),
      capacity: Number(value("capacity")),
      maps: [...new Set(value("maps").split(",").map(workerMapId).filter(Boolean))],
    };
    const nextErrors: FieldErrors = {};
    if (!worker && (!input.name || input.name.length > 120))
      nextErrors.name = t("Enter a worker name of up to 120 characters.", "Nhập tên worker tối đa 120 ký tự.");
    if (!input.host || input.host.length > 255)
      nextErrors.host = t("Enter a host or IP of up to 255 characters.", "Nhập host hoặc IP tối đa 255 ký tự.");
    if (!Number.isInteger(input.rpcPort) || input.rpcPort < 1 || input.rpcPort > 65535)
      nextErrors.rpcPort = t("Enter a whole port number between 1 and 65535.", "Nhập số cổng nguyên từ 1 đến 65535.");
    if (input.carlaVersion !== carlaVersion)
      nextErrors.carlaVersion = t("Only CARLA 0.9.16 is supported.", "Chỉ hỗ trợ CARLA 0.9.16.");
    if (!Number.isInteger(input.capacity) || input.capacity < 1 || input.capacity > 16)
      nextErrors.capacity = t("Enter a whole capacity between 1 and 16.", "Nhập sức chứa là số nguyên từ 1 đến 16.");
    const unsupported = input.maps.filter(map => !supportedMaps.includes(map));
    if (unsupported.length)
      nextErrors.maps = `${t("Unsupported maps", "Bản đồ không hỗ trợ")}: ${unsupported.join(", ")}`;

    setErrors(nextErrors);
    setFailure("");
    setValidated(false);
    const firstError = Object.keys(nextErrors)[0];
    if (firstError) {
      form.querySelector<HTMLInputElement>(`[name="${firstError}"]`)?.focus();
      return;
    }

    try {
      if (onlyCheck) {
        await onCheck(input);
        setValidated(true);
      } else {
        await onSave(input);
        if (!worker) form.reset();
      }
    } catch (cause) {
      if (cause instanceof TeamApiError && (cause.status === 400 || cause.status === 422)) {
        const apiErrors: FieldErrors = {};
        for (const field of Object.keys(input) as WorkerField[]) {
          const messages = cause.fields[field];
          if (messages?.length) apiErrors[field] = messages.join(" ");
        }
        setErrors(apiErrors);
        const hasUnmappedErrors = Object.keys(cause.fields).some(field => !(field in apiErrors));
        setFailure(hasUnmappedErrors ? cause.message : cause.summary);
        const firstServerError = Object.keys(apiErrors)[0];
        if (firstServerError) form.querySelector<HTMLInputElement>(`[name="${firstServerError}"]`)?.focus();
      } else {
        const fallback = onlyCheck
          ? t("Could not check the worker configuration.", "Không thể kiểm tra cấu hình worker.")
          : t("Could not save the worker.", "Không thể lưu cấu hình worker.");
        setFailure(cause instanceof Error ? cause.message : fallback);
      }
    }
  };

  const field = (name: WorkerField, label: string, props: ComponentProps<"input">, help?: string) => {
    const fieldId = `${id}-${name}`;
    const error = errors[name];
    const description = [help && `${fieldId}-help`, error && `${fieldId}-error`].filter(Boolean).join(" ");
    return <div className={name === "maps" ? "admin-live-wide" : undefined}>
      <label htmlFor={fieldId}>{label}</label>
      <input {...props} id={fieldId} name={name} disabled={busy} aria-invalid={error ? true : undefined}
        aria-describedby={description || undefined} onChange={() => {
          if (error) setErrors(current => ({ ...current, [name]: undefined }));
          setValidated(false);
        }} />
      {help && <small id={`${fieldId}-help`} className="admin-worker-field-help">{help}</small>}
      {error && <small id={`${fieldId}-error`} className="admin-worker-field-error" role="alert">{error}</small>}
    </div>;
  };

  return <form className="card admin-live-panel admin-worker-form" aria-labelledby={`${id}-title`} noValidate onSubmit={submit}>
    <h3 id={`${id}-title`}>{worker
      ? `${t("Edit configuration for", "Sửa cấu hình cho")} ${worker.name}`
      : t("Register a worker", "Đăng ký worker")}</h3>
    {failure && <div className="auth-message auth-error" role="alert">{failure}</div>}
    {validated && <div className="auth-message auth-success" role="status">
      {t("Configuration is valid. Save to apply it.", "Cấu hình hợp lệ. Bấm Lưu để áp dụng.")}
    </div>}
    <div className="admin-live-grid">
      {!worker && field("name", t("Worker name", "Tên worker"), { required: true, maxLength: 120 })}
      {field("host", "Host / IP", { defaultValue: worker?.host ?? "127.0.0.1", required: true, maxLength: 255 })}
      {field("rpcPort", t("RPC port", "Cổng RPC"), { type: "number", defaultValue: worker?.rpcPort ?? 2000, required: true, min: 1, max: 65535 })}
      {field("carlaVersion", t("CARLA version", "Phiên bản CARLA"), { defaultValue: worker?.carlaVersion ?? carlaVersion, required: true })}
      {field("capacity", t("Capacity", "Sức chứa"), { type: "number", defaultValue: worker?.capacity ?? 1, required: true, min: 1, max: 16 })}
      {field("maps", t("Supported maps (comma separated)", "Bản đồ hỗ trợ (cách nhau bằng dấu phẩy)"), {
        defaultValue: (worker ? worker.configuredMaps ?? [] : supportedMaps)
          .map(id => supportedMaps.includes(id) ? mapVariantLabel(id, locale) : id).join(", "),
        placeholder: "Town 1, Town 10",
      }, t("Leave blank to use maps reported by the worker. Enter only maps installed on its machine.",
        "Để trống để dùng bản đồ do worker báo về. Chỉ nhập các bản đồ đã cài trên máy worker."))}
    </div>
    <div className="admin-worker-actions">
      <button className="btn btn-primary" disabled={busy}>
        {saving && <i className="button-spinner" />}
        {worker ? t("Save worker configuration", "Lưu cấu hình worker") : t("Register worker", "Đăng ký worker")}
      </button>
      {worker && <button type="submit" data-action="check" className="btn btn-light" disabled={busy}>
        {checking && <i className="button-spinner" />}
        {t("Check worker configuration", "Kiểm tra cấu hình worker")}
      </button>}
      {worker && <button type="button" className="btn btn-light" disabled={busy} onClick={onCancel}>{t("Cancel", "Hủy")}</button>}
    </div>
  </form>;
}
