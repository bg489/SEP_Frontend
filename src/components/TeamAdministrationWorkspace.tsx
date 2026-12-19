import { useCallback, useEffect, useMemo, useState } from "react";
import type { AppPage, UserRole } from "../types";
import type { TeamApiClient, TeamPage } from "../services/teamContracts";
import { administrationApi, managedUserRoles, type ManagedUser, type ManagedWorker, type WorkerRegistration, type AdminOracle, type OracleInput, type SystemSettings, type AuditEntry, type UserProfileInput, type AdminDashboard } from "../services/teamAdministration";
import { useAsyncAction } from "../hooks/useAsyncAction";
import { useLocale } from "../localeContext";
import { pollWhileVisible } from "../utils/pollWhileVisible";
import { Icon } from "./Icon";
import { TeamAdminAccountForm } from "./TeamAdminAccountForm";
import { TeamAdminDashboard } from "./TeamAdminDashboard";
import { TeamWorkerConnectionPanel } from "./TeamWorkerConnectionPanel";
import { TeamWorkerConfigurationForm } from "./TeamWorkerConfigurationForm";
import { TeamManagedWorkerPanel } from "./TeamManagedWorkerPanel";
import { TeamOracleConfigurations } from "./TeamOracleConfigurations";
import "./TeamAdministrationWorkspace.css";

const date = (value: string | null) => value ? new Date(value).toLocaleString() : "—";

const workerHealth = new Map([
  ["Healthy", { tone: "healthy", vi: "Đang hoạt động" }],
  ["Offline", { tone: "offline", vi: "Mất kết nối" }],
  ["Not tested", { tone: "untested", vi: "Chưa có heartbeat" }],
  ["Disabled", { tone: "disabled", vi: "Đã tắt" }],
]);

function workerUpdate(input: WorkerRegistration, worker: ManagedWorker) {
  const { host, rpcPort, carlaVersion, capacity, maps } = input;
  return {
    host, rpcPort, carlaVersion, capacity, enabled: worker.enabled,
    ...(maps.join(",") !== (worker.configuredMaps ?? []).join(",") ? { maps } : {}),
  };
}

export function TeamAdministrationWorkspace({ client, page, role }: { client: TeamApiClient; page: AppPage; role: UserRole }) {
  const api = useMemo(() => administrationApi(client), [client]);
  const { locale } = useLocale();
  const t = (en: string, vi: string) => locale === "vi" ? vi : en;
  const actions = useAsyncAction();
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [workerLoadError, setWorkerLoadError] = useState("");
  const [message, setMessage] = useState("");
  const [users, setUsers] = useState<TeamPage<ManagedUser> | null>(null);
  const [accountForm, setAccountForm] = useState<ManagedUser | "new" | null>(null);
  const [workers, setWorkers] = useState<ManagedWorker[]>([]);
  const [editingWorkerId, setEditingWorkerId] = useState<string | null>(null);
  const [oracles, setOracles] = useState<AdminOracle[]>([]);
  const [settings, setSettings] = useState<SystemSettings | null>(null);
  const [dashboard, setDashboard] = useState<AdminDashboard | null>(null);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [query, setQuery] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const admin = role === "Administrator";
  const editingWorker = workers.find(worker => worker.id === editingWorkerId);
  const orderedWorkers = [...workers].sort((first, second) =>
    Number(second.health === "Healthy") - Number(first.health === "Healthy"));
  const refresh = useCallback(() => setRevision(value => value + 1), []);

  useEffect(() => {
    if (!admin && page !== "nodes") { setLoading(false); return; }
    setLoading(true); setError("");
    if (page === "nodes") {
      return pollWhileVisible(async isCurrent => {
        try {
          const latest = await api.workers();
          if (isCurrent()) {
            setWorkers(latest);
            setWorkerLoadError("");
          }
        } catch (cause) {
          if (isCurrent()) setWorkerLoadError(cause instanceof Error ? cause.message : "Unable to load workers.");
        } finally {
          if (isCurrent()) setLoading(false);
        }
      }, 5000);
    }
    let active = true;
    const load = async () => {
      if (page === "users") { const value = await api.users(query, currentPage); if (active) setUsers(value); }
      if (page === "oracles") { const value = await api.oracles(); if (active) setOracles(value); }
      if (page === "analytics") {
        const [summary, config] = await Promise.allSettled([api.dashboard(), api.settings()]);
        if (!active) return;
        setDashboard(summary.status === "fulfilled" ? summary.value : null);
        if (config.status === "fulfilled") setSettings(config.value);
        if (summary.status === "rejected") throw summary.reason;
        if (config.status === "rejected") throw config.reason;
      }
      if (page === "audit") { const value = await api.audit(currentPage); if (active) setAudit(value); }
    };
    const timer = setTimeout(() => { void load().catch(cause => { if (active) setError(cause instanceof Error ? cause.message : "Unable to load administration data."); }).finally(() => { if (active) setLoading(false); }); }, query ? 200 : 0);
    return () => { active = false; clearTimeout(timer); };
  }, [api, page, query, currentPage, revision, admin]);

  const mutate = async (key: string, action: () => Promise<unknown>, notice: string) => {
    await actions.run(key, async () => {
      setError(""); setMessage("");
      try { await action(); setMessage(notice); setRevision(value => value + 1); }
      catch (cause) { setError(cause instanceof Error ? cause.message : "The operation failed."); }
    });
  };
  const saveAccount = async (profile: UserProfileInput, password: string) => {
    if (!admin || !accountForm || page !== "users") return;
    await actions.run("account-form", async () => {
      setMessage("");
      const account = accountForm === "new" ? null : accountForm;
      const changes: Partial<UserProfileInput> = account ? {
        ...(profile.displayName !== account.displayName ? { displayName: profile.displayName } : {}),
        ...(profile.email !== account.email.toLowerCase() ? { email: profile.email } : {}),
        ...(profile.role !== account.role ? { role: profile.role } : {}),
        ...(profile.isActive !== account.isActive ? { isActive: profile.isActive } : {}),
      } : profile;
      if (!Object.keys(changes).length) throw new Error(t("Change at least one field.", "Hãy thay đổi ít nhất một trường."));

      const saved = account
        ? await api.updateUser(account.id, changes)
        : await api.createUser({ ...profile, password });
      setRevision(value => value + 1);
      if (!saved?.id || (account && account.id !== saved.id)
        || Object.entries(changes).some(([name, value]) => saved[name as keyof UserProfileInput] !== value)) {
        throw new Error(t("The backend did not confirm all account changes. Refresh the list and check that the backend supports account editing.",
          "Backend chưa xác nhận tất cả thay đổi. Hãy tải lại danh sách và kiểm tra phiên bản backend hỗ trợ chỉnh sửa tài khoản."));
      }
      if (!account) {
        setQuery(saved.email);
        setCurrentPage(1);
      }
      setAccountForm(null);
      setMessage(account ? t("Account updated.", "Đã cập nhật tài khoản.") : t("Account created.", "Đã tạo tài khoản."));
    });
  };
  const createOracle = async (input: OracleInput) => {
    if (!admin) return;
    return actions.run("oracle", async () => {
      setError(""); setMessage("");
      const saved = await api.createOracle(input);
      if (!saved?.id) throw new Error(t("The backend did not confirm creation of an Oracle version.",
        "Backend chưa xác nhận tạo phiên bản Oracle."));

      setRevision(value => value + 1);
      const field = input.disabledChecks === undefined ? "enabledChecks" : "disabledChecks";
      const desired = input[field];
      const actual = saved[field];
      const confirmed = desired === undefined
        || (Array.isArray(actual) && actual.length === desired.length && desired.every(check => actual.includes(check)));
      if (confirmed) setMessage(t("A new Oracle version was created.", "Đã tạo phiên bản Oracle mới."));
      return confirmed;
    });
  };
  const checkWorker = async (input: WorkerRegistration) => {
    if (!admin || !editingWorker) return;
    await actions.run("check-worker-config", async () => {
      const checked = await api.checkWorker(editingWorker.id, workerUpdate(input, editingWorker));
      if (checked?.valid !== true) {
        throw new Error(t("The backend did not confirm the configuration is valid.", "Backend chưa xác nhận cấu hình hợp lệ."));
      }
    });
  };

  const saveWorker = async (input: WorkerRegistration) => {
    if (!admin) return;
    await actions.run("worker-config", async () => {
      setError(""); setMessage("");
      const { host, rpcPort, carlaVersion, capacity, maps } = input;
      const updates = editingWorker ? workerUpdate(input, editingWorker) : null;
      const saved = editingWorker && updates
        ? await api.updateWorker(editingWorker.id, updates)
        : await api.registerWorker(input);

      setWorkers(current => [...current.filter(worker => worker.id !== saved.id), saved]
        .sort((first, second) => first.name.localeCompare(second.name)));
      refresh();

      const savedFieldsMatch = saved.host === host && saved.rpcPort === rpcPort
        && saved.carlaVersion === carlaVersion && saved.capacity === capacity;
      const savedMapsMatch = updates?.maps === undefined
        || (saved.configuredMaps ?? []).join(",") === maps.join(",");
      if (!savedFieldsMatch || !savedMapsMatch) {
        throw new Error(editingWorker
          ? t("The backend did not save all requested worker settings.", "Backend chưa lưu đủ cấu hình worker đã yêu cầu.")
          : t("This worker is already registered with different settings. Edit its configuration in the list.",
            "Worker đã được đăng ký với cấu hình khác. Hãy sửa cấu hình trong danh sách."));
      }

      setEditingWorkerId(null);
      setMessage(editingWorker
        ? t("Worker configuration saved.", "Đã lưu cấu hình worker.")
        : t("Worker registered. Start its process to receive heartbeats.", "Đã đăng ký worker. Chạy tiến trình worker để gửi heartbeat."));
    });
  };
  const busy = loading || actions.pending;
  const shownError = error || (page === "nodes" ? workerLoadError : "");
  if (!admin && page !== "nodes") return <div role="alert">{t("Administrator access is required.", "Chức năng này yêu cầu quyền Admin.")}</div>;

  return <div className="admin-live role-page-stack" aria-busy={busy}>
    <section className="card admin-live-heading"><div><span className="section-kicker">FLOW 5 · {t("PERSISTENT ADMINISTRATION", "QUẢN TRỊ HỆ THỐNG")}</span><h3>{t("Workspace administration", "Quản trị không gian làm việc")}</h3><p>{t("Changes are authorized by the backend and read back from the database.", "Backend kiểm tra quyền và lưu thay đổi vào database.")}</p></div><button className="btn btn-light" disabled={busy} onClick={refresh}><Icon name="refresh" size={15} />{t("Refresh", "Tải lại")}</button></section>
    {shownError && <div className="auth-message auth-error" role="alert">{shownError}</div>}
    {message && <div className="auth-message" role="status">{message}</div>}
    {loading && <div role="status" className="loading-line"><i className="button-spinner" />{t("Loading administration data…", "Đang tải dữ liệu quản trị…")}</div>}

    {page === "users" && <section className="card admin-live-panel">
      <div className="admin-live-toolbar">
        <h3>{t("Accounts and roles", "Tài khoản và vai trò")}</h3>
        <label>{t("Search users", "Tìm tài khoản")}
          <input value={query} onChange={event => { setQuery(event.target.value); setCurrentPage(1); }} placeholder={t("Name or email", "Tên hoặc email")} />
        </label>
        <button className="btn btn-primary" disabled={busy} onClick={() => setAccountForm("new")}>
          {t("Create account", "Tạo tài khoản")}
        </button>
      </div>
      <div className="admin-live-scroll"><table>
        <thead><tr><th>{t("Account", "Tài khoản")}</th><th>{t("Role", "Vai trò")}</th><th>{t("Status", "Trạng thái")}</th><th>{t("Action", "Thao tác")}</th></tr></thead>
        <tbody>{users?.items.map(user => <tr key={user.id}>
          <td><b>{user.displayName}</b><small>{user.email}</small></td>
          <td><select aria-label={`${t("Role for", "Vai trò của")} ${user.email}`} value={user.role} disabled={busy}
            onChange={event => void mutate(`role-${user.id}`, () => api.updateUser(user.id, { role: event.target.value }), t("Role saved.", "Đã lưu vai trò."))}>
            {managedUserRoles.map(value => <option key={value}>{value}</option>)}
          </select></td>
          <td><span className={`badge ${user.isActive ? "approved" : "draft"}`}>{user.isActive ? t("Active", "Hoạt động") : t("Blocked", "Đã khóa")}</span></td>
          <td><div className="admin-user-actions">
            <button className="btn btn-light" disabled={busy} onClick={() => setAccountForm(user)}>{t("Edit account", "Sửa tài khoản")}</button>
            <button className="btn btn-light" disabled={busy}
              onClick={() => void mutate(`status-${user.id}`, () => api.updateUser(user.id, { isActive: !user.isActive }), t("Account access saved.", "Đã lưu quyền truy cập."))}>
              {user.isActive ? t("Block account", "Khóa tài khoản") : t("Unblock account", "Mở tài khoản")}
            </button>
          </div></td>
        </tr>)}</tbody>
      </table></div>
      {!loading && !users?.items.length && <p>{t("No users match this search.", "Không có tài khoản phù hợp.")}</p>}
      <div className="admin-live-toolbar"><span>{users?.totalCount ?? 0} {t("accounts", "tài khoản")}</span><div><button className="btn btn-light" disabled={busy || currentPage <= 1} onClick={() => setCurrentPage(value => value - 1)}>{t("Previous", "Trước")}</button><span> {currentPage} / {Math.max(1, users?.totalPages ?? 1)} </span><button className="btn btn-light" disabled={busy || currentPage >= (users?.totalPages ?? 1)} onClick={() => setCurrentPage(value => value + 1)}>{t("Next", "Sau")}</button></div></div>
      {accountForm && <TeamAdminAccountForm key={accountForm === "new" ? accountForm : accountForm.id}
        account={accountForm === "new" ? undefined : accountForm} saving={actions.isPending("account-form")}
        onSave={saveAccount} onClose={() => setAccountForm(null)} />}
    </section>}

    {page === "nodes" && <>
      {(admin || role === "Test Engineer") && <TeamManagedWorkerPanel client={client} workers={workers} onStart={refresh} />}
      <section className="card admin-live-panel"><div className="admin-live-toolbar"><h3>{t("Workers and available capacity", "Worker và sức chứa")}</h3><span className="badge approved">CARLA 0.9.16 · Low</span></div>
        <div className="admin-live-scroll"><table>
          <thead><tr><th>Worker</th><th>{t("Connection", "Kết nối")}</th><th>{t("Capacity", "Sức chứa")}</th><th>{t("Heartbeat", "Nhịp kết nối")}</th>{admin && <th>{t("Action", "Thao tác")}</th>}</tr></thead>
          <tbody>{orderedWorkers.map(worker => <tr key={worker.id}>
            <td>
              <b>{worker.name}</b><small>{worker.host}:{worker.rpcPort}</small><small>CARLA {worker.carlaVersion}</small>
              <small>{t("Configured maps", "Bản đồ đã cấu hình")}: {worker.configuredMaps?.join(", ") || t("Automatic", "Tự động")}</small>
              <small>{t("Reported maps", "Bản đồ worker báo về")}: {worker.maps.join(", ") || "—"}</small>
            </td>
            <td>
              <span className={`admin-worker-health ${workerHealth.get(worker.health)?.tone ?? "disabled"}`}>
                {locale === "vi" ? workerHealth.get(worker.health)?.vi ?? worker.health : worker.health}
              </span>
              {worker.lastError && <small>{worker.lastError}</small>}
            </td>
            <td>{worker.activeRuns} / {worker.capacity}<small>{worker.availableCapacity} {t("available", "chỗ trống")}</small></td>
            <td>{date(worker.lastHeartbeatAt)}</td>
            {admin && <td><div className="admin-worker-actions">
              <button className="btn btn-light" disabled={busy} onClick={() => {
                setEditingWorkerId(worker.id); setMessage("");
              }}>{t("Edit configuration", "Sửa cấu hình")}</button>
              <button className="btn btn-light" disabled={busy} onClick={() => void mutate(worker.id,
                () => api.updateWorker(worker.id, { enabled: !worker.enabled, capacity: worker.capacity }),
                t("Worker setting saved.", "Đã lưu cấu hình worker."))}>
                {worker.enabled ? t("Disable", "Tắt nhận việc") : t("Enable", "Cho nhận việc")}
              </button>
            </div></td>}
          </tr>)}</tbody>
        </table></div>
        {!loading && !workers.length && <p>{t("No worker is registered yet.", "Chưa có worker được đăng ký.")}</p>}
        {admin && <button className="btn btn-light" disabled={busy} onClick={() => void mutate("recover", api.recoverLost, t("Lost worker runs have been checked.", "Đã kiểm tra run của worker mất kết nối."))}>{t("Recover lost worker runs", "Thu hồi run từ worker mất kết nối")}</button>}
      </section>
      {admin && <TeamWorkerConnectionPanel workers={workers} api={api} busy={busy} />}
      {admin && <TeamWorkerConfigurationForm key={editingWorker?.id ?? "register-worker"} worker={editingWorker}
        busy={busy} saving={actions.isPending("worker-config")} checking={actions.isPending("check-worker-config")}
        onCheck={checkWorker} onSave={saveWorker} onCancel={() => setEditingWorkerId(null)} />}
    </>}

    {page === "oracles" && <TeamOracleConfigurations configurations={oracles} busy={busy}
      creating={actions.isPending("oracle")} onCreate={createOracle} onActivate={id => void mutate(id,
        () => api.activateOracle(id), t("Default configuration activated.", "Đã chọn cấu hình mặc định."))} />}

    {page === "analytics" && dashboard && <TeamAdminDashboard summary={dashboard} />}
    {page === "analytics" && settings && <form className="card admin-live-panel" onSubmit={event => { event.preventDefault(); void mutate("settings", () => api.saveSettings(settings), t("System settings saved.", "Đã lưu cài đặt hệ thống.")); }}><h3>{t("Similarity and evidence retention", "Độ tương đồng và thời hạn lưu bằng chứng")}</h3><div className="admin-live-grid"><label>{t("Similarity warning (%)", "Cảnh báo tương đồng (%)")}<input type="number" min={0} max={100} required value={settings.similarityWarningPercent} disabled={busy} onChange={event => setSettings(value => value && ({ ...value, similarityWarningPercent: Number(event.target.value) }))} /></label><label>{t("Similarity upper threshold (%)", "Ngưỡng tương đồng trên (%)")}<input type="number" min={settings.similarityWarningPercent} max={100} required value={settings.similarityBlockPercent} disabled={busy} onChange={event => setSettings(value => value && ({ ...value, similarityBlockPercent: Number(event.target.value) }))} /></label><label>{t("Retention days", "Số ngày lưu bằng chứng")}<input type="number" min={1} max={3650} required value={settings.retentionDays} disabled={busy} onChange={event => setSettings(value => value && ({ ...value, retentionDays: Number(event.target.value) }))} /></label><label className="ops-check"><input type="checkbox" checked={settings.retentionEnabled} disabled={busy} onChange={event => setSettings(value => value && ({ ...value, retentionEnabled: event.target.checked }))} />{t("Enable retention policy", "Bật chính sách lưu trữ")}</label></div><p>{t("The policy is saved. Referenced evidence is protected; saving a policy does not delete run artifacts.", "Chính sách được lưu lại. Bằng chứng đang được tham chiếu được bảo vệ; lưu chính sách không xóa artifact của run.")}</p><button className="btn btn-primary" disabled={busy}>{actions.isPending("settings") && <i className="button-spinner" />}{t("Save settings", "Lưu cài đặt")}</button></form>}

    {page === "audit" && <section className="card admin-live-panel"><h3>{t("Database audit history", "Lịch sử thao tác từ database")}</h3><div className="admin-live-scroll"><table><thead><tr><th>{t("Time", "Thời gian")}</th><th>{t("Action", "Thao tác")}</th><th>{t("Entity", "Đối tượng")}</th><th>{t("Details", "Chi tiết")}</th></tr></thead><tbody>{audit.map(entry => <tr key={entry.id}><td>{date(entry.createdAt)}</td><td>{entry.action}<small>{entry.actorId}</small></td><td>{entry.entityType}<small>{entry.entityId}</small></td><td><details><summary>{t("View details", "Xem chi tiết")}</summary><pre className="admin-live-code">{JSON.stringify(entry.details, null, 2)}</pre></details></td></tr>)}</tbody></table></div>{!loading && !audit.length && <p>{t("No audit events on this page.", "Trang này không có sự kiện.")}</p>}<div className="admin-live-toolbar"><button className="btn btn-light" disabled={busy || currentPage <= 1} onClick={() => setCurrentPage(value => value - 1)}>{t("Previous", "Trước")}</button><span>{currentPage}</span><button className="btn btn-light" disabled={busy || audit.length < 50} onClick={() => setCurrentPage(value => value + 1)}>{t("Next", "Sau")}</button></div></section>}
  </div>;
}
