import { useId, useState, type ComponentProps, type FormEvent } from "react";
import { useModalDialog } from "../hooks/useModalDialog";
import { useLocale } from "../localeContext";
import { managedUserRoles, type ManagedUser, type UserProfileInput } from "../services/teamAdministration";
import { TeamApiError } from "../services/teamClient";
import "./TeamAdminAccountForm.css";

type AccountField = keyof UserProfileInput | "password";
type FieldErrors = Partial<Record<AccountField, string>>;
const fields: AccountField[] = ["displayName", "email", "password", "role", "isActive"];

export function TeamAdminAccountForm({ account, saving, onSave, onClose }: {
  account?: ManagedUser;
  saving: boolean;
  onSave: (profile: UserProfileInput, password: string) => Promise<void>;
  onClose: () => void;
}) {
  const { locale } = useLocale();
  const t = (en: string, vi: string) => locale === "vi" ? vi : en;
  const id = useId();
  const dialog = useModalDialog(true, "[name='displayName']");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [failure, setFailure] = useState("");

  const showErrors = (form: HTMLFormElement, next: FieldErrors) => {
    setErrors(next);
    const first = fields.find(field => next[field]);
    if (first) form.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;

    const form = event.currentTarget;
    const data = new FormData(form);
    const value = (field: AccountField) => String(data.get(field) ?? "");
    const displayName = value("displayName").trim();
    const email = value("email").trim().toLowerCase();
    const password = value("password");
    const role = value("role");
    const isActive = data.has("isActive");
    const next: FieldErrors = {};
    if (!displayName || displayName.length > 120) {
      next.displayName = t("Enter a display name of 1 to 120 characters.", "Nhập tên hiển thị từ 1 đến 120 ký tự.");
    }
    const emailInput = form.elements.namedItem("email") as HTMLInputElement;
    if (!email || email.length > 254 || emailInput.validity.typeMismatch) {
      next.email = t("Enter a valid email address.", "Nhập một địa chỉ email hợp lệ.");
    }
    if (!account && (!password.trim() || password.length < 8 || password.length > 128)) {
      next.password = t("Enter a password of 8 to 128 characters.", "Nhập mật khẩu từ 8 đến 128 ký tự.");
    }
    if (!managedUserRoles.includes(role)) next.role = t("Select an account role.", "Chọn vai trò tài khoản.");
    setFailure("");
    showErrors(form, next);
    if (Object.keys(next).length) return;

    try {
      await onSave({ displayName, email, role, isActive }, password);
    } catch (cause) {
      if (cause instanceof TeamApiError) {
        if (cause.code === "EMAIL_ALREADY_REGISTERED") {
          showErrors(form, { email: t("This email is already registered.", "Email này đã được đăng ký.") });
          return;
        }
        const serverErrors: FieldErrors = {};
        const unrecognized: string[] = [];
        for (const [path, messages] of Object.entries(cause.fields)) {
          const name = path.split(".").at(-1)?.toLowerCase();
          const field = fields.find(candidate => candidate.toLowerCase() === name && (candidate !== "password" || !account));
          if (field) serverErrors[field] = messages.join(" ");
          else unrecognized.push(...messages);
        }
        showErrors(form, serverErrors);
        if (cause.code === "AUTH_UNAVAILABLE") {
          setFailure(t("The identity provider is unavailable. Try again later.", "Nhà cung cấp tài khoản hiện không khả dụng. Hãy thử lại sau."));
        } else if (!Object.keys(serverErrors).length || unrecognized.length) {
          setFailure([cause.summary, ...unrecognized].join(" "));
        }
        return;
      }
      setFailure(cause instanceof Error ? cause.message : t("Unable to save the account.", "Không thể lưu tài khoản."));
    }
  };

  const fieldProps = (name: AccountField) => ({
    id: `${id}-${name}`,
    name,
    disabled: saving,
    "aria-invalid": errors[name] ? true : undefined,
    "aria-describedby": errors[name] ? `${id}-${name}-error` : undefined,
    onChange: () => {
      if (errors[name]) setErrors(current => ({ ...current, [name]: undefined }));
    },
  });
  const fieldError = (name: AccountField) => errors[name] &&
    <small className="admin-user-error" id={`${id}-${name}-error`} role="alert">{errors[name]}</small>;
  const input = (name: AccountField, label: string, props: ComponentProps<"input">) => <div>
    <label htmlFor={`${id}-${name}`}>{label}</label>
    <input {...props} {...fieldProps(name)} />
    {fieldError(name)}
  </div>;

  const title = account ? t("Edit account", "Sửa tài khoản") : t("Create account", "Tạo tài khoản");
  return <dialog ref={dialog} className="modal-backdrop create-dialog-backdrop" aria-labelledby={`${id}-title`}
    onCancel={event => { event.preventDefault(); if (!saving) onClose(); }}>
    <form className="modal admin-live-panel admin-user-form" aria-busy={saving} noValidate onSubmit={event => void submit(event)}>
      <h3 id={`${id}-title`}>{title}</h3>
      {failure && <div className="auth-message auth-error" role="alert">{failure}</div>}
      <div className="admin-live-grid">
        {input("displayName", t("Display name", "Tên hiển thị"), { defaultValue: account?.displayName, autoComplete: "name", maxLength: 120, required: true })}
        {input("email", "Email", { defaultValue: account?.email, type: "email", autoComplete: "email", maxLength: 254, required: true })}
        {!account && input("password", t("Password", "Mật khẩu"), { type: "password", autoComplete: "new-password", minLength: 8, maxLength: 128, required: true })}
        <div>
          <label htmlFor={`${id}-role`}>{t("Role", "Vai trò")}</label>
          <select {...fieldProps("role")} defaultValue={account?.role ?? managedUserRoles[0]}>
            {managedUserRoles.map(role => <option key={role}>{role}</option>)}
          </select>
          {fieldError("role")}
        </div>
        <div className="admin-live-wide">
          <label className="ops-check"><input {...fieldProps("isActive")} type="checkbox" defaultChecked={account?.isActive ?? true} />
            {t("Allow this account to sign in", "Cho phép tài khoản đăng nhập")}
          </label>
          {fieldError("isActive")}
        </div>
      </div>
      <div className="admin-user-actions">
        <button type="button" className="btn btn-light" disabled={saving} onClick={onClose}>{t("Cancel", "Hủy")}</button>
        <button className="btn btn-primary" disabled={saving}>
          {saving && <i className="button-spinner" />}
          {account ? t("Save changes", "Lưu thay đổi") : title}
        </button>
      </div>
    </form>
  </dialog>;
}
