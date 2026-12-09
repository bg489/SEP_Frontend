import { useMemo, useRef, useState, type FormEvent } from "react";
import { useAsyncAction } from "../hooks/useAsyncAction";
import { useLocale } from "../localeContext";
import { campaignComparisonApi, type CampaignComparison, type VerdictRates } from "../services/campaignComparison";
import type { TeamApiClient } from "../services/teamContracts";
import type { TeamCampaign } from "../services/teamOperations";
import type { UserRole } from "../types";
import { TeamRerunRequestDialog, type RerunTarget } from "./TeamRerunRequestDialog";
import "./TeamCampaignComparison.css";

const completedStatuses = new Set(["completed", "needsreview", "needs review", "cancelled", "canceled"]);
const errorText = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);

type Translate = (en: string, vi: string) => string;
type CampaignChoice = Pick<TeamCampaign, "id" | "code" | "name" | "runCount" | "status">;

export function TeamCampaignComparison({ client, campaigns, role, onInspectRun }: {
  client: TeamApiClient;
  campaigns: CampaignChoice[];
  role: UserRole;
  onInspectRun: (runId: string, oracleConfigId: string) => void;
}) {
  const { locale } = useLocale();
  const t: Translate = (en, vi) => locale === "vi" ? vi : en;
  const api = useMemo(() => campaignComparisonApi(client), [client]);
  const completed = campaigns.filter(campaign => campaign.runCount > 0 && completedStatuses.has(campaign.status.toLowerCase()));
  const [baselineId, setBaselineId] = useState("");
  const [otherId, setOtherId] = useState("");
  const [comparison, setComparison] = useState<CampaignComparison | null>(null);
  const [error, setError] = useState("");
  const [target, setTarget] = useState<RerunTarget | null>(null);
  const [requestedRuns, setRequestedRuns] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const scope = useRef(0);
  const actions = useAsyncAction();
  const canCompare = role === "Test Reviewer" || role === "Administrator";
  const validPair = baselineId !== otherId && completed.some(c => c.id === baselineId) && completed.some(c => c.id === otherId);
  const data = validPair ? comparison : null;
  const comparing = actions.isPending("compare");
  const percent = (value: number | null) => value === null ? "—" :
    new Intl.NumberFormat(locale === "vi" ? "vi-VN" : "en-GB", { style: "percent", maximumFractionDigits: 2 }).format(value);

  const changeSelection = (setId: (id: string) => void, id: string) => {
    scope.current += 1;
    setId(id);
    setComparison(null);
    setError("");
    setNotice("");
  };

  const compare = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canCompare || !validPair) return;
    void actions.run("compare", async () => {
      const generation = ++scope.current;
      setError("");
      setNotice("");
      setComparison(null);
      try {
        const response = await api.compare(baselineId, otherId);
        if (generation !== scope.current) return;
        if (response.baseline.id !== baselineId || response.other.id !== otherId)
          throw new Error(t("The backend returned a different campaign pair.", "Backend trả về cặp campaign khác."));
        setComparison(response);
      } catch (cause) {
        if (generation === scope.current) setError(errorText(cause));
      }
    });
  };

  if (!canCompare) return null;

  const campaignSelect = (label: string, value: string, disallowed: string, update: (id: string) => void) =>
    <label>{label}
      <select value={value} onChange={event => changeSelection(update, event.target.value)}>
        <option value="">{t("Select a finished campaign", "Chọn campaign đã kết thúc")}</option>
        {completed.map(c => <option key={c.id} value={c.id} disabled={c.id === disallowed}>{c.code} · {c.name}</option>)}
      </select>
    </label>;

  const rates = (left: VerdictRates, right: VerdictRates) => [
    { label: "PASS", a: left.pass, b: right.pass, rateA: left.passRate, rateB: right.passRate },
    { label: "FAIL", a: left.fail, b: right.fail, rateA: left.failRate, rateB: right.failRate },
    { label: "ERROR", a: left.error, b: right.error, rateA: left.errorRate, rateB: right.errorRate },
    { label: t("Pending judgment", "Chưa có kết luận"), a: left.pending, b: right.pending },
    { label: t("Total runs", "Tổng lượt chạy"), a: left.total, b: right.total },
  ];
  const evidenceCell = (runId: string | null, campaign: CampaignComparison["baseline"], scenario: string, label: string) => {
    if (!runId) return "—";
    const cancelled = ["cancelled", "canceled"].includes(completed.find(item => item.id === campaign.id)?.status.toLowerCase() ?? "");
    return <div className="fa-compare-run">
      <button type="button" className="fa-run-link" aria-label={`${t("Inspect run", "Xem lượt chạy")} ${label} ${runId}`}
        onClick={() => onInspectRun(runId, campaign.oracleConfigId)}><code>{runId}</code></button>
      {!cancelled && !requestedRuns.includes(runId) && <button type="button" className="btn btn-light"
        aria-label={`${t("Request rerun of", "Yêu cầu chạy lại")} ${label} ${runId}`}
        onClick={() => setTarget({ campaignId: campaign.id, campaignCode: campaign.code, runId, scenario })}>
        {t("Request rerun", "Yêu cầu chạy lại")}
      </button>}
    </div>;
  };

  return <section className="card fa-panel fa-campaign-comparison" aria-labelledby="fa-comparison-heading">
    <div className="fa-heading"><h3 id="fa-comparison-heading">{t("Campaign comparison", "So sánh campaign")}</h3></div>
    <form className="fa-compare-form" onSubmit={compare}>
      {campaignSelect(t("Campaign A (baseline)", "Campaign A (mốc so sánh)"), baselineId, otherId, setBaselineId)}
      {campaignSelect(t("Campaign B", "Campaign B"), otherId, baselineId, setOtherId)}
      <button className="btn btn-primary" disabled={!validPair || comparing}>{t("Compare results", "So sánh kết quả")}</button>
    </form>
    {completed.length < 2 && <p className="fa-help">{t("Choose from at least two finished campaigns with runs.",
      "Cần ít nhất hai campaign đã kết thúc và có lượt chạy.")}</p>}
    {comparing && <p className="fa-help" role="status">{t("Comparing campaigns…", "Đang so sánh campaign…")}</p>}
    {error && <p className="fa-message error" role="alert">{error}</p>}
    {notice && <p className="fa-message success" role="status">{notice}</p>}
    {data && <>
      <h4>{t("Verdict summary", "Tổng hợp kết quả")}</h4>
      <div className="fa-table-wrap"><table className="fa-table">
        <thead><tr><th scope="col">{t("Verdict", "Kết luận")}</th>{[data.baseline, data.other].map((campaign, index) => <th scope="col" key={campaign.id}>
          {index === 0 ? "A" : "B"} · {campaign.code} · {campaign.name}
          <span>{campaign.oracleVersion === null ? campaign.oracleConfigId : `Oracle v${campaign.oracleVersion}`}{campaign.oracleName && ` · ${campaign.oracleName}`}</span>
        </th>)}</tr></thead>
        <tbody>{rates(data.baselineRates, data.otherRates).map(row => <tr key={row.label}>
          <th scope="row">{row.label}</th>
          <td>{row.a}{row.rateA !== undefined && ` · ${percent(row.rateA)}`}</td>
          <td>{row.b}{row.rateB !== undefined && ` · ${percent(row.rateB)}`}</td>
        </tr>)}</tbody>
      </table></div>
      {data.warnings.map((warning, index) => <p key={index} className="fa-help fa-attention">{warning}</p>)}
      <details className="fa-report-section">
        <summary>{t("Common versions and iterations", "Phiên bản và lần lặp chung")} ({data.commonVersions.length})</summary>
        {data.commonVersions.length ? <ul>{data.commonVersions.map(item => <li key={`${item.scenarioVersionId}:${item.iteration}`}>
          {item.scenarioCode} · {item.scenarioName} · v{item.versionNumber} · {t("Iteration", "Lần lặp")} {item.iteration}
        </li>)}</ul> : <p className="fa-help">{t("There are no matched version and iteration pairs.", "Không có cặp phiên bản và lần lặp trùng nhau.")}</p>}
      </details>
      <h4>{t("Violation changes", "Thay đổi vi phạm")}</h4>
      {!data.newViolations.length && !data.fixedViolations.length ? <p className="fa-help">{t("No new or resolved violations were reported for comparable runs.",
        "Không có vi phạm mới hoặc đã xử lý trong các lượt có thể so sánh.")}</p> : <div className="fa-table-wrap"><table className="fa-table">
        <thead><tr><th scope="col">{t("Change", "Thay đổi")}</th><th scope="col">{t("Scenario", "Kịch bản")}</th>
          <th scope="col">{t("Rule", "Quy tắc")}</th><th scope="col">{t("Run in A", "Lượt ở A")}</th><th scope="col">{t("Run in B", "Lượt ở B")}</th></tr></thead>
        <tbody>{([
          { kind: "new", label: t("New in B", "Mới ở B"), rows: data.newViolations },
          { kind: "fixed", label: t("Resolved in B", "Đã xử lý ở B"), rows: data.fixedViolations },
        ]).flatMap(group => group.rows.map(item => <tr key={`${group.kind}:${item.scenarioVersionId}:${item.iteration}:${item.check}`}>
          <td><b>{group.label}</b></td>
          <td>{item.scenarioCode} · {item.scenarioName}<span>v{item.versionNumber} · {t("Iteration", "Lần lặp")} {item.iteration}</span></td>
          <td>{item.check}</td>
          <td>{evidenceCell(item.baselineRunId, data.baseline, item.scenarioName, "A")}</td>
          <td>{evidenceCell(item.otherRunId, data.other, item.scenarioName, "B")}</td>
        </tr>))}</tbody>
      </table></div>}
      {data.incomparable.length > 0 && <details className="fa-report-section">
        <summary>{t("Cases excluded from comparison", "Các ca không thể so sánh")} ({data.incomparable.length})</summary>
        <ul>{data.incomparable.map((item, index) => <li key={index}>
          {[item.scenarioCode, item.scenarioName, item.versionNumber != null && `v${item.versionNumber}`,
            item.iteration != null && `${t("Iteration", "Lần lặp")} ${item.iteration}`, item.detail].filter(Boolean).join(" · ")}
        </li>)}</ul>
      </details>}
    </>}
    {target && <TeamRerunRequestDialog requestRerun={api.requestRerun} target={target} t={t} onClose={() => setTarget(null)}
      onSuccess={newRunId => {
        setRequestedRuns(ids => [...ids, target.runId]);
        setNotice(`${t("Rerun queued", "Đã đưa yêu cầu chạy lại vào hàng đợi")} · ${newRunId}`);
        setTarget(null);
      }} />}
  </section>;
}
