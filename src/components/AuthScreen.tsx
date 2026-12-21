import { useEffect, useRef, useState, type FormEvent } from "react";
import { Icon } from "./Icon";
import { LanguageSwitcher } from "../i18n";
import { useLocale } from "../localeContext";
import type { LoginInput, RegisterInput, RegistrationRole, ResetPasswordInput } from "../services/authApi";
import { isTeamDevAuth } from "../services/authConfig";
import { DevRoleSelect } from "./DevRoleSelect";
import { getDevRole, setDevRole } from "../services/devRole";

type AuthMode = "login" | "register" | "forgot" | "reset";

function readAuthLink() {
  const hash = new URLSearchParams(window.location.hash.slice(1));
  if (hash.get("error_code") === "otp_expired") return { kind: "expired" } as const;
  const token = hash.get("access_token");
  if (hash.get("type") === "recovery" && token) return { kind: "recovery", token } as const;
  if (hash.get("type") === "signup" && token) return { kind: "signup" } as const;
  return null;
}

const registrationRoles: RegistrationRole[] = [
  "Scenario Engineer",
  "Test Engineer",
  "Test Reviewer",
];

interface AuthScreenProps {
  busy: boolean;
  error: string | null;
  notice: string | null;
  onClearFeedback?: () => void;
  onLogin: (input: LoginInput) => void;
  onRegister: (input: RegisterInput) => void;
  onRequestPasswordReset: (email: string) => void;
  onResetPassword?: (input: ResetPasswordInput) => void;
}

export function AuthScreen({
  busy,
  error,
  notice,
  onClearFeedback,
  onLogin,
  onRegister,
  onRequestPasswordReset,
  onResetPassword,
}: AuthScreenProps) {
  const [authLink, setAuthLink] = useState(readAuthLink);
  const recoveryToken = authLink?.kind === "recovery" ? authLink.token : "";
  const [mode, setMode] = useState<AuthMode>(() => recoveryToken ? "reset" : "login");
  const [email, setEmail] = useState("");
  const [formError, setFormError] = useState("");
  const [devRole, setDevRoleValue] = useState(getDevRole);
  const submitted = useRef(false);
  const { locale } = useLocale();
  const text = (en: string, vi: string) => locale === "vi" ? vi : en;
  const developmentLogin = mode === "login" && isTeamDevAuth;

  useEffect(() => {
    if (!busy) submitted.current = false;
  }, [busy, error, notice]);

  useEffect(() => {
    if (authLink) window.history.replaceState(null, "", window.location.pathname + window.location.search);
  }, [authLink]);

  function changeMode(next: AuthMode) {
    submitted.current = false;
    setFormError("");
    setAuthLink(null);
    onClearFeedback?.();
    setMode(next);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || submitted.current) return;
    if (developmentLogin) {
      submitted.current = true;
      onLogin({ email: "", password: "" });
      return;
    }
    const data = new FormData(event.currentTarget);
    const password = String(data.get("password") ?? "");
    const name = String(data.get("name") ?? "").trim();
    if (mode === "register" && !name) {
      setFormError(text("Enter your full name.", "Vui lòng nhập họ tên."));
      return;
    }
    if (mode === "register" || mode === "reset") {
      if (!password.trim() || password.length < 8 || password.length > 128) {
        setFormError(text("Use 8 to 128 characters for your password.", "Mật khẩu cần có từ 8 đến 128 ký tự."));
        return;
      }
      if (password !== String(data.get("passwordConfirm") ?? "")) {
        setFormError(text("Passwords do not match.", "Hai mật khẩu không khớp."));
        return;
      }
    }
    setFormError("");
    submitted.current = true;
    if (mode === "reset") {
      onResetPassword?.({ accessToken: recoveryToken, newPassword: password });
      return;
    }
    setAuthLink(null);
    const address = String(data.get("email") ?? "").trim().toLowerCase();
    setEmail(address);

    if (mode === "forgot") {
      onRequestPasswordReset(address);
      return;
    }

    if (mode === "register") {
      onRegister({
        name, email: address, password,
        role: String(data.get("role") ?? "Scenario Engineer") as RegistrationRole,
      });
      return;
    }

    onLogin({ email: address, password });
  }

  return (
    <div className="auth-screen">
      <div className="auth-orb auth-orb-one" />
      <div className="auth-orb auth-orb-two" />
      <section className="auth-showcase">
        <div className="brand auth-brand">
          <div className="brand-mark">
            <i />
            <i />
            <i />
          </div>
          <div>
            <strong>
              AutoScenario<span>X</span>
            </strong>
            <small>SIMULATION INTELLIGENCE</small>
          </div>
        </div>
        <div className="auth-showcase-copy">
          <span className="auth-eyebrow">
            <i /> AUTONOMOUS TESTING PLATFORM
          </span>
          <h1>
            Make every
            <br />
            <em>simulation</em> count.
          </h1>
          <p>
            Design high-value scenarios, run safety campaigns and understand
            every failure in one connected workspace.
          </p>
        </div>
        <div className="auth-preview-card">
          <div className="auth-preview-top">
            <span>
              <i /> DEMO CAMPAIGN
            </span>
            <b>68%</b>
          </div>
          <div className="auth-preview-track">
            <i />
          </div>
          <div className="auth-preview-bottom">
            <span>Night Drive Regression</span>
            <small>32 scenarios · 3 workers online</small>
          </div>
          <div className="auth-route-art">
            <svg viewBox="0 0 400 112" aria-hidden="true">
              <path
                d="M10 100C70 76 58 39 124 48s60 44 114 25 54-48 94-39 42 3 58-22"
                fill="none"
                stroke="rgba(190,238,212,.15)"
                strokeWidth="23"
                strokeLinecap="round"
              />
              <path
                d="M10 100C70 76 58 39 124 48s60 44 114 25 54-48 94-39 42 3 58-22"
                fill="none"
                stroke="var(--brand-light)"
                strokeWidth="2.5"
                strokeDasharray="4 8"
                strokeLinecap="round"
              />
              <circle cx="10" cy="100" r="4" fill="var(--brand-light)" />
              <circle cx="390" cy="12" r="6" fill="var(--brand-light)" />
            </svg>
          </div>
        </div>
        <div className="auth-proof">
          <span>
            <Icon name="shield" size={16} /> Explainable safety results
          </span>
          <span>
            <Icon name="activity" size={16} /> CARLA-ready workflow
          </span>
        </div>
      </section>

      <section className="auth-panel-wrap">
        <LanguageSwitcher className="language-switch-auth" />
        {mode === "register" && notice ? (
          <section className="auth-panel" aria-live="polite">
            <div className="auth-panel-head">
              <div className="auth-step">AUTOSCENARIOX</div>
              <h2>{text("Check your email", "Kiểm tra email của bạn")}</h2>
              <p>
                {text("Open the confirmation link sent to ", "Mở liên kết xác nhận được gửi đến ")}
                <strong style={{ overflowWrap: "anywhere" }}>{email}</strong>
                {text(", then return here to sign in. Check your spam folder if you can't find the email.", ", sau đó quay lại đây để đăng nhập. Nếu chưa thấy thư, hãy kiểm tra mục thư rác.")}
              </p>
            </div>
            <button type="button" className="btn btn-primary auth-submit" onClick={() => changeMode("login")}>
              {text("Back to sign in", "Quay lại đăng nhập")}
              <Icon name="arrow-right" size={16} />
            </button>
          </section>
        ) : (
        <form key={mode} className="auth-panel" onSubmit={submit} aria-busy={busy}>
          <div className="auth-mobile-brand brand">
            <div className="brand-mark">
              <i />
              <i />
              <i />
            </div>
            <div>
              <strong>
                AutoScenario<span>X</span>
              </strong>
              <small>SIMULATION INTELLIGENCE</small>
            </div>
          </div>
          <div className="auth-panel-head">
            <div className="auth-step">
              {mode === "login"
                ? "WELCOME BACK"
                : mode === "register"
                  ? "GET STARTED"
                  : "ACCOUNT RECOVERY"}
            </div>
            <h2>
              {mode === "login"
                ? developmentLogin ? text("Development workspace", "Không gian phát triển") : "Sign in to your workspace"
                : mode === "register"
                  ? text("Create your account", "Tạo tài khoản")
                  : mode === "reset" ? text("Choose a new password", "Đặt mật khẩu mới") : text("Recover your account", "Khôi phục tài khoản")}
            </h2>
            <p>
              {mode === "login"
                ? developmentLogin
                  ? text("Use the development account configured on the team backend. This mode does not verify a password.", "Sử dụng tài khoản phát triển được cấu hình ở backend nhóm. Chế độ này không kiểm tra mật khẩu.")
                  : text("Enter your AutoScenarioX email and password.", "Nhập email và mật khẩu AutoScenarioX của bạn.")
                : mode === "register"
                  ? text("Use an email you can access to confirm your account.", "Dùng email bạn có thể truy cập để xác nhận tài khoản.")
                  : mode === "reset" ? text("Use this recovery link to set a new password.", "Sử dụng liên kết khôi phục này để đặt mật khẩu mới.") : text("Enter your email to request a password recovery link.", "Nhập email để nhận liên kết đặt lại mật khẩu.")}
            </p>
          </div>

          {mode === "register" && (
            <label className="auth-label">
              Full name
              <div className="auth-input">
                <Icon name="users" size={16} />
                <input
                  name="name"
                  maxLength={120}
                  disabled={busy}
                  required
                  placeholder="Your name"
                  autoComplete="name"
                />
              </div>
            </label>
          )}
          {!developmentLogin && mode !== "reset" && <label className="auth-label">
            Work email
            <div className="auth-input">
              <Icon name="link" size={16} />
              <input
                name="email"
                value={email}
                onChange={event => setEmail(event.target.value)}
                maxLength={254}
                disabled={busy}
                type="email"
                required
                placeholder="you@company.com"
                autoComplete="email"
              />
            </div>
          </label>}
          {mode !== "forgot" && !developmentLogin && (
            <label className="auth-label">
              Password
              <div className="auth-input">
                <Icon name="shield" size={16} />
                <input
                  name="password"
                  disabled={busy}
                  type="password"
                  required
                  minLength={mode === "login" ? 1 : 8}
                  maxLength={mode === "login" ? undefined : 128}
                  placeholder={mode === "login" ? "Your password" : "8+ characters"}
                  autoComplete={
                    mode === "login" ? "current-password" : "new-password"
                  }
                />
              </div>
            </label>
          )}
          {(mode === "reset" || mode === "register") && <label className="auth-label">
            {mode === "reset" ? text("Confirm new password", "Xác nhận mật khẩu mới") : text("Confirm password", "Xác nhận mật khẩu")}
            <div className="auth-input">
              <Icon name="shield" size={16} />
              <input name="passwordConfirm" type="password" autoComplete="new-password"
                placeholder={text("Repeat your password", "Nhập lại mật khẩu")}
                minLength={8} maxLength={128} required disabled={busy} />
            </div>
          </label>}
          {mode === "login" && (
            <button
              className="auth-forgot"
              type="button"
              disabled={busy}
              onClick={() => changeMode("forgot")}
            >
              Forgot password?
            </button>
          )}
          {mode === "register" && (
            <label className="auth-label">
              Role
              <select name="role" defaultValue="Scenario Engineer" required disabled={busy}>
                {registrationRoles.map((registrationRole) => (
                  <option key={registrationRole} value={registrationRole}>
                    {registrationRole}
                  </option>
                ))}
              </select>
            </label>
          )}
          {developmentLogin && <DevRoleSelect value={devRole} disabled={busy} onChange={role => { setDevRole(role); setDevRoleValue(role); }} />}
          {developmentLogin && <div className="auth-role-note" role="status">
            <Icon name="warning" size={15} />
            {text("Dev mode uses the backend development account with the temporary role selected above. It does not verify a password. Use Supabase mode for real sign-in.", "Chế độ Dev dùng tài khoản phát triển của backend với role tạm thời chọn phía trên. Chế độ này không kiểm tra mật khẩu. Dùng Supabase khi cần đăng nhập thật.")}
          </div>}
          {mode === "register" && (
            <div className="auth-role-note">
              <Icon name="shield" size={15} />
              {text("Only an administrator can grant administrator access.", "Chỉ quản trị viên mới có thể cấp quyền quản trị.")}
            </div>
          )}
          {authLink?.kind === "signup" && !developmentLogin && (
            <div className="auth-message" role="status">
              {text("Sign in with the email you just registered.", "Đăng nhập bằng địa chỉ email bạn vừa đăng ký.")}
            </div>
          )}
          {authLink?.kind === "expired" && (
            <div className="auth-message auth-error" role="alert">
              {text("This email link has expired or has already been used.", "Liên kết trong email đã hết hạn hoặc đã được sử dụng.")}
            </div>
          )}
          {(error || formError) && (
            <div className="auth-message auth-error" role="alert">
              <Icon name="warning" size={16} />
              {formError || error}
            </div>
          )}
          {notice && (
            <div className="auth-message" role="status">
              <Icon name="circle-check" size={16} />
              {notice}
            </div>
          )}
          <button className="btn btn-primary auth-submit" type="submit" disabled={busy}>
            {busy && <i className="button-spinner" aria-hidden="true" />}
            {busy
              ? "Please wait…"
              : mode === "login"
                ? developmentLogin ? text("Open development workspace", "Mở không gian phát triển") : "Sign in"
                : mode === "register"
                  ? text("Create account", "Tạo tài khoản")
                  : mode === "reset" ? text("Set new password", "Đặt mật khẩu mới") : text("Send recovery link", "Gửi liên kết khôi phục")}
            {!busy && <Icon name="arrow-right" size={16} />}
          </button>
          <div className="auth-switch">
            {mode === "login" ? (
              <>
                New to AutoScenarioX?{" "}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => changeMode("register")}
                >
                  {text("Create account", "Tạo tài khoản")}
                </button>
              </>
            ) : (
              <>
                Already have an account?{" "}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => changeMode("login")}
                >
                  Back to sign in
                </button>
              </>
            )}
          </div>
          <div className="auth-footnote">
            <i /> {developmentLogin ? text("Development access · Backend account", "Truy cập phát triển · Tài khoản backend") : "Secure sign-in · Role-based access"}
          </div>
        </form>
        )}
      </section>
    </div>
  );
}
