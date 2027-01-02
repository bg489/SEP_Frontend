import { useCallback, useEffect, useState } from "react";
import { useLocale } from "../localeContext";
import { campaignStorageKey, currentRuns, dateLabel, failureMessage, filteredCampaigns, outcomeCounts, rememberCampaign } from "../services/flow3Campaigns";
import type { TeamApiClient } from "../services/teamContracts";
import { flow3Outcome } from "../services/flow3Outcome";
import { operationsApi, type OracleConfig, type TeamCampaign, type TeamRun } from "../services/teamOperations";
import { hasPreviewConfig } from "../services/teamScenarioOracle";
import { pollWhileVisible } from "../utils/pollWhileVisible";
import { useFlow3Previews } from "../hooks/useFlow3Previews";
import { usePages } from "../hooks/useFlow3Pages";
import { RunList, ScenarioPreviewList } from "./Flow3Scenarios";
import { CampaignRunner } from "./Flow3Runner";
import { Filters, FlowDialog, NoRows, Status, type CampaignProps } from "./Flow3Shared";
import { Icon } from "./Icon";
import "./CampaignManagement.css";
import "./Flow3Campaigns.css";

interface Props {
  client: TeamApiClient;
  results: boolean;
  account: string;
  reportPreview?: { campaignId: string; back: () => void };
}

function pinnedOracle(campaign: TeamCampaign, configs: OracleConfig[]) {
  // An inactive pin still belongs to its campaign. Never swap in the current default.
  const config = configs.find(c => c.id === campaign.oracleConfigId);
  return hasPreviewConfig(config) ? config : undefined;
}

function CampaignPicker({ client, items, configs, selected, choose, close }: {
  client: TeamApiClient; items: TeamCampaign[]; configs: OracleConfig[]; selected?: string;
  choose: (id: string) => void; close: () => void;
}) {
  const vi = useLocale().locale === "vi";
  const [order, setOrder] = useState("newest");
  const [query, setQuery] = useState("");
  const [preview, setPreview] = useState("");
  const [choice, setChoice] = useState(selected);
  const { rows, pager, setPage } = usePages(filteredCampaigns(items, query, order));
  const meta = useFlow3Previews(client, rows.flatMap(c => c.scenarioVersionIds), undefined, false);
  const viewing = items.find(c => c.id === preview);
  const target = rows.find(c => c.id === choice);
  const title = vi ? "Chọn chiến dịch" : "Choose Campaign";
  return <FlowDialog title={viewing ? (vi ? "Xem trước · " : "Preview · ") + viewing.name : title} onClose={close}
    onBack={viewing ? () => setPreview("") : undefined} backLabel={vi ? "Quay lại chọn chiến dịch" : "Back to Choose Campaign"}>
    {viewing ? <ScenarioPreviewList inPicker client={client} campaign={viewing} oracle={pinnedOracle(viewing, configs)} /> : <>
      <Filters order={order} onOrder={s => { setOrder(s); setPage(0); }} value={query} onChange={q => { setQuery(q); setPage(0); }} />
      <div className="f3-table"><table>
        <thead><tr><th>{vi ? "Tên" : "Name"}</th><th>{vi ? "Đối tượng" : "Objects"}</th>
          <th>{vi ? "Kịch bản" : "Scenarios"}</th><th>{vi ? "Thời gian" : "Time"}</th>
          <th>{vi ? "Ngày tạo" : "Date of Creation"}</th><th aria-label={vi ? "Xem trước" : "Preview"} /></tr></thead>
        <tbody>{rows.map(c => {
          const counts = c.scenarioVersionIds.map(id => meta[id]?.objects);
          return <tr key={c.id} data-selected={choice === c.id} onClick={() => setChoice(c.id)}>
            <td><label className="f3-choice"><input type="radio" name="campaign" aria-label={c.name} checked={choice === c.id}
              onChange={() => setChoice(c.id)} /><span><strong>{c.name}</strong><small>{c.code}</small></span>
              {c.status === "Running" && <Status value={c.status} />}</label></td>
            <td>{counts.every(n => n !== undefined) ? counts.reduce((sum, n) => sum + n, 0) : "—"}</td>
            <td>{c.scenarioVersionIds.length}</td><td>{c.estimatedDuration || "—"}</td><td>{dateLabel(c.createdAt)}</td>
            <td><button className="btn btn-light" onClick={e => { e.stopPropagation(); setPreview(c.id); }}>
              <Icon name="eye" size={15} />{vi ? "Xem trước" : "Preview"}</button></td>
          </tr>;
        })}</tbody>
      </table>{!rows.length && <NoRows>{!items.length ? vi ? "Chưa có chiến dịch đã xuất bản để chạy." : "No published campaigns are available to run." : undefined}</NoRows>}</div>
      {pager}
      <div className="cm-actions"><button className="btn btn-primary" disabled={!target} onClick={() => target && choose(target.id)}>
        <Icon name="play" size={16} />{target?.status === "Running" ? vi ? "Theo dõi" : "Monitor" : vi ? "Chạy chiến dịch" : "Run Campaign"}</button></div>
    </>}
  </FlowDialog>;
}

function useCurrentRuns(client: TeamApiClient, id: string) {
  const [runs, setRuns] = useState<TeamRun[]>();
  const [error, setError] = useState("");
  useEffect(() => pollWhileVisible(async current => {
    try {
      const data = currentRuns(await operationsApi(client).listRuns(id));
      if (current()) { setRuns(data); setError(""); }
    } catch (e) { if (current()) setError(failureMessage(e)); }
  }, 15000), [client, id]);
  return { runs, error };
}

function ResultRow({ client, campaign, oracle, review }: CampaignProps & { review: () => void }) {
  const vi = useLocale().locale === "vi";
  const { runs, error } = useCurrentRuns(client, campaign.id);
  const [adjustment, setAdjustment] = useState(0);
  useEffect(() => {
    if (!runs || !oracle) return;
    let active = true;
    // Process one at a time per visible campaign and reuse results in Review.
    void (async () => {
      let changed = 0;
      for (const run of runs) {
        if (!active) return;
        if (run.verdict !== "PASS") continue;
        const item = await flow3Outcome(client, run, oracle).catch(() => undefined);
        if (item?.state === "FAIL") changed++;
      }
      if (active) setAdjustment(changed);
    })();
    return () => { active = false; };
  }, [client, runs, oracle]);
  const counts = runs && outcomeCounts(runs);
  return <tr>
    <td><strong>{campaign.name}</strong><small>{campaign.code}</small>
      {adjustment > 0 && <small>{vi ? "Có lỗi xác định từ dữ liệu CARLA" : "Includes failures from CARLA telemetry"}</small>}</td>
    <td>{campaign.scenarioVersionIds.length}{(campaign.iterations ?? 1) > 1 && <small>× {campaign.iterations} {vi ? "lượt" : "iterations"}</small>}</td>
    {error ? <td colSpan={3} className="f3-error">{error}</td> : <>
      <td className="f3-pass">{counts ? counts.PASS - adjustment : "—"}</td><td className="f3-fail">{counts ? counts.FAIL + adjustment : "—"}</td>
      <td className="f3-warn">{counts?.ERROR ?? "—"}</td></>}
    <td>{dateLabel(campaign.createdAt)}</td>
    <td><button className="btn btn-light" onClick={review}><Icon name="eye" size={15} />{vi ? "Xem lại" : "Review"}</button></td>
  </tr>;
}

function ResultRuns({ client, campaign, oracle }: CampaignProps) {
  const vi = useLocale().locale === "vi";
  const { runs, error } = useCurrentRuns(client, campaign.id);
  return <>
    {error && <div className="f3-error" role="alert">{error}</div>}
    {runs ? <RunList client={client} campaign={campaign} oracle={oracle} runs={runs} review />
      : !error && <div role="status">{vi ? "Đang tải…" : "Loading…"}</div>}
  </>;
}

function ResultTable({ client, items, configs, review }: { client: TeamApiClient; items: TeamCampaign[]; configs: OracleConfig[]; review: (id: string) => void }) {
  const vi = useLocale().locale === "vi";
  const [query, setQuery] = useState("");
  const [order, setOrder] = useState("newest");
  const { rows, pager, setPage } = usePages(filteredCampaigns(items, query, order), 7);
  return <section className="f3-card">
    <Filters order={order} onOrder={s => { setOrder(s); setPage(0); }} value={query} onChange={q => { setQuery(q); setPage(0); }} />
    <div className="f3-table"><table>
      <thead><tr><th>{vi ? "Tên" : "Name"}</th><th>{vi ? "Kịch bản" : "Scenarios"}</th>
        <th>PASS</th><th>FAIL</th><th>ERROR</th><th>{vi ? "Ngày tạo" : "Date of Creation"}</th>
        <th aria-label={vi ? "Xem lại" : "Review"} /></tr></thead>
      <tbody>{rows.map(c => <ResultRow key={c.id} campaign={c} client={client} oracle={pinnedOracle(c, configs)} review={() => review(c.id)} />)}</tbody>
    </table>{!rows.length && <NoRows>{items.length ? undefined : vi ? "Chưa có chiến dịch hoàn thành." : "No completed campaigns yet."}</NoRows>}</div>
    {pager}
  </section>;
}

export function Flow3Campaigns({ client, account, results, reportPreview }: Props) {
  const vi = useLocale().locale === "vi";
  const [items, setItems] = useState<TeamCampaign[]>();
  const [error, setError] = useState("");
  const [configs, setConfigs] = useState<OracleConfig[]>([]);
  const [revision, setRevision] = useState(0);
  const [picker, setPicker] = useState(false);
  const [selected, setSelected] = useState(() => sessionStorage.getItem(campaignStorageKey(account)));
  const update = useCallback((value: TeamCampaign) => {
    setItems(prev => prev?.map(c => c.id === value.id ? value : c));
    // A resumed run must remain selected as it leaves the Running list.
    setSelected(previous => previous ?? value.id);
  }, []);
  const [review, setReview] = useState("");
  const [oracleError, setOracleError] = useState("");
  useEffect(() => pollWhileVisible(async current => {
    try {
      const data = await operationsApi(client).listCampaigns();
      if (current()) { setItems(data); setError(""); }
    } catch (e) { if (current()) setError(failureMessage(e)); }
  }, 15000), [client, revision, picker]);
  useEffect(() => pollWhileVisible(async current => {
    try {
      const data = await operationsApi(client).listOracleConfigs();
      if (!current()) return;
      if (!Array.isArray(data)) throw new Error("Invalid Oracle response");
      // Avoid resetting playback for existing pins when a new Oracle is activated.
      setConfigs(previous => JSON.stringify(previous) === JSON.stringify(data) ? previous : data);
      setOracleError("");
    } catch (e) {
      // Previously loaded immutable pins remain usable during a network outage.
      if (current()) setOracleError(failureMessage(e));
    }
  }, 15000), [client, revision, picker]);
  const runnable = (items ?? []).filter(c => ["Queued", "Running"].includes(c.status));
  const completed = (items ?? []).filter(c => c.status === "Completed");
  const active = items?.find(c => c.id === selected && !["Draft", "Cancelled"].includes(c.status)) ?? runnable.find(c => c.status === "Running");
  const viewing = completed.find(c => c.id === (reportPreview?.campaignId ?? review));
  const title = results ? vi ? "Kết quả kiểm thử" : "Test Result" : vi ? "Chạy chiến dịch" : "Run Campaign";
  const choose = (id: string) => { rememberCampaign(account, id); setSelected(id); setPicker(false); };
  if (reportPreview) return <section className="campaign-management flow3">
    <div className="cm-row">
      <h1>{title}</h1>
      <button className="btn btn-light f3-back" onClick={reportPreview.back}>
        <Icon name="arrow-right" size={15} />{vi ? "Quay lại chọn kết quả" : "Back to Choose Test Result"}
      </button>
    </div>
    {(error || oracleError) && <div className="f3-error" role="alert">{error || oracleError}</div>}
    {!items && !error && <div role="status">{vi ? "Đang tải…" : "Loading…"}</div>}
    {items && !viewing && <div className="f3-error" role="alert">
      {vi ? "Kết quả kiểm thử này không còn khả dụng." : "This test result is no longer available."}
    </div>}
    {viewing && <section className="f3-card">
      <div><p className="f3-caption">{viewing.code} · {dateLabel(viewing.createdAt)}</p><h2>{viewing.name}</h2></div>
      <ResultRuns key={viewing.id} client={client} campaign={viewing} oracle={pinnedOracle(viewing, configs)} />
    </section>}
  </section>;
  return <section className="campaign-management flow3">
    <div className="cm-row">
      <div className="cm-heading"><h1>{title}</h1>
        {items && <span className="cm-badge">{results ? completed.length : runnable.length} {results
          ? vi ? "đã hoàn thành" : "completed" : vi ? "khả dụng" : "available"}</span>}
      </div>
      <div className="cm-actions">
        <button className="btn btn-light" aria-label={vi ? "Tải lại" : "Refresh"} onClick={() => setRevision(n => n + 1)}><Icon name="refresh" size={16} /></button>
        {!results && <button className="btn btn-primary" disabled={!items} onClick={() => setPicker(true)}>
          <Icon name="plus" size={16} />{vi ? "Chọn chiến dịch" : "Choose Campaign"}</button>}
      </div>
    </div>
    {(error || oracleError) && <div className="f3-error" role="alert">{error || oracleError}</div>}
    {!items && !error && <div className="cm-empty" role="status">{vi ? "Đang tải…" : "Loading…"}</div>}
    {items && (results ? <ResultTable key={revision} client={client} items={completed} configs={configs} review={setReview} />
      : active ? <CampaignRunner key={active.id} campaign={active} client={client} oracle={pinnedOracle(active, configs)}
          update={update} review={() => setReview(active.id)} />
      : <div className="f3-card f3-start">
        <span><Icon name="route" size={32} /></span>
        <h2>{vi ? "Chưa chọn chiến dịch" : "No campaign selected"}</h2>
        <p>{runnable.length ? vi ? "Chọn chiến dịch để xem trước kịch bản và kết nối worker CARLA." : "Choose a campaign to preview its scenarios and connect a CARLA worker."
          : vi ? "Xuất bản chiến dịch trong Quản lý chiến dịch để bắt đầu." : "Publish a campaign in Campaign Management to get started."}</p>
      </div>)}
    {picker && <CampaignPicker client={client} configs={configs} items={runnable} selected={active?.id} choose={choose} close={() => setPicker(false)} />}
    {viewing && <FlowDialog title={(vi ? "Kết quả kiểm thử · " : "Test Result · ") + viewing.name} onClose={() => setReview("")}>
      <ResultRuns key={viewing.id} client={client} campaign={viewing} oracle={pinnedOracle(viewing, configs)} />
    </FlowDialog>}
  </section>;
}
