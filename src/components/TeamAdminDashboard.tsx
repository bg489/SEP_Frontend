import { useLocale } from "../localeContext";
import type { AdminDashboard } from "../services/teamAdministration";

export function TeamAdminDashboard({ summary }: { summary: AdminDashboard }) {
  const { locale } = useLocale();
  const vi = locale === "vi";
  const t = (english: string, vietnamese: string) => vi ? vietnamese : english;
  const language = vi ? "vi-VN" : "en-GB";
  const number = new Intl.NumberFormat(language);
  const percent = new Intl.NumberFormat(language, { style: "percent", maximumFractionDigits: 1 });
  const timestamp = new Intl.DateTimeFormat(language, { dateStyle: "medium", timeStyle: "short" });
  const date = (value: string | null) => value ? timestamp.format(new Date(value)) : "—";
  const verdicts = [
    { label: "PASS", count: summary.verdicts.pass },
    { label: "FAIL", count: summary.verdicts.fail },
    { label: "ERROR", count: summary.verdicts.error },
  ];

  return <>
    <section className="card admin-live-panel" aria-label={t("Run verdicts", "Kết quả lượt chạy")}>
      <h3>{t("Run verdicts", "Kết quả lượt chạy")}</h3>
      <p>{date(summary.from)} – {date(summary.asOf)} · {t("Current attempt per iteration", "Lần thử hiện tại của mỗi lượt lặp")}</p>
      <dl className="admin-dashboard-verdicts">
        {verdicts.map(({ label, count }) => <div key={label}>
          <dt>{label}</dt>
          <dd>{number.format(count)} <small>{summary.verdicts.total ? percent.format(count / summary.verdicts.total) : "—"}</small></dd>
        </div>)}
      </dl>
      {summary.verdicts.total === 0 && <p>{t("No scored runs in this period.", "Chưa có lượt được chấm trong kỳ này.")}</p>}
    </section>

    <section className="card admin-live-panel" aria-label={t("Violations by rule", "Vi phạm theo quy tắc")}>
      <h3>{t("Violations by rule", "Vi phạm theo quy tắc")}</h3>
      {summary.violationsByRule.length ? <div className="admin-live-scroll">
        <table>
          <thead><tr><th>{t("Rule", "Quy tắc")}</th><th>{t("Violations", "Số vi phạm")}</th></tr></thead>
          <tbody>{summary.violationsByRule.map(rule => <tr key={rule.rule}><td>{rule.rule}</td><td>{number.format(rule.count)}</td></tr>)}</tbody>
        </table>
      </div> : <p>{t("No violations recorded in this period.", "Chưa ghi nhận vi phạm trong kỳ này.")}</p>}
    </section>

    <section className="card admin-live-panel" aria-label={t("Worker status", "Trạng thái worker")}>
      <h3>{t("Worker status", "Trạng thái worker")}</h3>
      {summary.workers.length ? <div className="admin-live-scroll">
        <table>
          <thead><tr><th>Worker</th><th>{t("Status", "Trạng thái")}</th><th>{t("Active / capacity", "Đang chạy / Sức chứa")}</th><th>{t("Heartbeat", "Nhịp kết nối")}</th></tr></thead>
          <tbody>{summary.workers.map(worker => <tr key={worker.id}>
            <td>{worker.name}</td><td>{worker.health}</td><td>{worker.activeRuns} / {worker.capacity}</td>
            <td>{date(worker.lastHeartbeatAt)}</td>
          </tr>)}</tbody>
        </table>
      </div> : <p>{t("No worker is registered yet.", "Chưa có worker được đăng ký.")}</p>}
    </section>

    <section className="card admin-live-panel" aria-label={t("Recent activity", "Hoạt động gần đây")}>
      <h3>{t("Recent activity", "Hoạt động gần đây")}</h3>
      {summary.recentActivity.length ? <div className="admin-live-scroll">
        <table>
          <thead><tr><th>{t("Time", "Thời gian")}</th><th>{t("Action", "Thao tác")}</th><th>{t("Entity", "Đối tượng")}</th></tr></thead>
          <tbody>{summary.recentActivity.map(entry => <tr key={entry.id}>
            <td>{date(entry.createdAt)}</td><td>{entry.action}<small>{entry.actorId}</small></td>
            <td>{entry.entityType}<small>{entry.entityId}</small></td>
          </tr>)}</tbody>
        </table>
      </div> : <p>{t("No audit events yet.", "Chưa có hoạt động trong nhật ký.")}</p>}
    </section>
  </>;
}
