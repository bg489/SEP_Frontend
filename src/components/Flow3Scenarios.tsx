import { useCallback, useEffect, useState } from "react";
import { mapLabel } from "../data/mapNames";
import { useLocale } from "../localeContext";
import { campaignEvaluation, dateLabel, failureMessage, firstFailure, isActive, timeLimitLabel, verdict } from "../services/flow3Campaigns";
import type { TimedFinding } from "../services/flow3Findings";
import { flow3Outcome, type Flow3Outcome } from "../services/flow3Outcome";
import { operationsApi, type LastScenarioRun, type TeamRun } from "../services/teamOperations";
import { pollWhileVisible } from "../utils/pollWhileVisible";
import { Flow3Preview } from "./Flow3Preview";
import { Flow3Comparison } from "./Flow3Comparison";
import { useFlow3Previews, useLastScenarioRuns } from "../hooks/useFlow3Previews";
import { Flow3Telemetry } from "./Flow3Telemetry";
import { usePages } from "../hooks/useFlow3Pages";
import { Filters, NoRows, Status, Violations, type CampaignProps } from "./Flow3Shared";
import { Icon } from "./Icon";

function TimeLimitCell({ seconds }: { seconds?: number }) {
  const vi = useLocale().locale === "vi";
  const title = seconds == null || seconds <= 0 ? undefined
    : vi ? `Thời gian tối đa để hoàn thành tuyến đường là ${seconds} giây` : `Complete the route within ${seconds} seconds`;
  return <td className="f3-time-limit" title={title}>{timeLimitLabel(seconds)}</td>;
}

function PotentialViolation({ last, risks }: { last?: LastScenarioRun; risks?: string[] }) {
  const vi = useLocale().locale === "vi";
  if (!last) return <Violations values={risks} warningOnly={risks?.every(c => c === "ttc")} clear={!!risks} />;
  return <span className="f3-last-run">
    <span>{vi ? "Lần chạy trước: " : "Last Run: "}</span>
    <Violations values={last.violation ? [last.violation] : []} clear={last.verdict === "PASS"} />
  </span>;
}

export function ScenarioPreviewList({ client, campaign, oracle, inPicker = false }: CampaignProps & { inPicker?: boolean }) {
  const vi = useLocale().locale === "vi";
  const [query, setQuery] = useState("");
  const [order, setOrder] = useState("default");
  const [selected, setSelected] = useState(inPicker ? "" : campaign.scenarioVersionIds[0]);
  const [viewed, setViewed] = useState(() => new Set([selected]));
  const choices = campaign.scenarios.filter(s => (s.scenarioName + " " + s.scenarioCode).toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => (a.sortOrder - b.sortOrder) * (order === "reverse" ? -1 : 1));
  const { rows, pager, setPage } = usePages(choices, inPicker ? 6 : 4);
  const history = useLastScenarioRuns(client, campaign.id);
  const previews = useFlow3Previews(client, rows.map(s => s.scenarioVersionId), oracle, true);
  const scenario = campaign.scenarios.find(s => s.scenarioVersionId === selected);
  if (inPicker && scenario) return <>
    <div className="cm-row"><h3>{scenario.scenarioName}</h3>
      <button className="btn btn-light f3-back" onClick={() => setSelected("")}><Icon name="arrow-right" size={15} />
        {vi ? "Danh sách kịch bản" : "Back to scenarios"}</button>
    </div>
    <Flow3Preview client={client} versionId={selected} oracle={oracle} />
  </>;
  return <>
    <div className="cm-row"><h3>{vi ? "Danh sách kịch bản" : "Scenario List"} <small>({campaign.scenarios.length})</small></h3>
      <span className="f3-caption"><Icon name="eye" size={15} />
        {inPicker ? vi ? "Chỉ xem" : "View only" : vi ? "Kết quả dự đoán" : "Estimated outcomes"}</span>
    </div>
    {inPicker && <Filters value={query} onChange={q => { setQuery(q); setPage(0); }} scenario order={order}
      onOrder={s => { setOrder(s); setPage(0); }} />}
    <div className="f3-table"><table>
      <thead><tr><th>#</th><th>{vi ? "Tên" : "Name"}</th><th>{vi ? "Đối tượng" : "Objects"}</th>
        <th>{vi ? "Bản đồ" : "Map"}</th><th>{vi ? "Giới hạn thời gian" : "Time Limit"}</th>
        <th>{vi ? "Vi phạm dự đoán" : "Potential Violation"}</th>
        <th>{vi ? "Ngày xuất bản" : "Date of Publish"}</th>
        {!inPicker && <th>{vi ? "Dự đoán" : "Estimate"}</th>}<th aria-label={vi ? "Xem trước" : "Preview"} /></tr></thead>
      <tbody>{rows.map(s => {
        const id = s.scenarioVersionId;
        const meta = previews[id];
        const risks = meta?.risks;
        const danger = risks?.some(r => r !== "ttc");
        return <tr key={id} data-selected={id === selected} onClick={() => {
          setSelected(id);
          setViewed(previous => new Set(previous).add(id));
        }}>
          <td>{campaign.scenarioVersionIds.indexOf(id) + 1}</td>
          <td><strong>{s.scenarioName}</strong><small>{s.scenarioCode} · v{s.versionNumber}</small></td>
          <td title={meta?.error}>{meta?.objects ?? "—"}</td><td className="f3-town">{mapLabel(s.mapName) || "—"}</td>
          <TimeLimitCell seconds={meta?.timeoutSeconds} />
          <td title={meta?.error}><PotentialViolation last={history?.get(id)} risks={risks} /></td>
          <td>{dateLabel(meta?.publishedAt)}</td>
          {!inPicker && <td><Status value={!viewed.has(id) ? "Queued" : risks ? danger ? "FAIL" : "PASS" : "—"} /></td>}
          <td><button className="btn btn-light" aria-pressed={id === selected}>
            <Icon name="eye" size={15} />{vi ? "Xem trước" : "Preview"}</button></td>
        </tr>;
      })}</tbody>
    </table>{!rows.length && <NoRows />}</div>
    {pager}
    {!inPicker && scenario && <div className="f3-detail">
      <h3>{scenario.scenarioName} <small>· {mapLabel(scenario.mapName)}</small></h3>
      <Flow3Preview key={selected} client={client} versionId={selected} oracle={oracle} />
    </div>}
  </>;
}

function RecordingVideo({ client, run }: Pick<CampaignProps, "client"> & { run: TeamRun }) {
  const vi = useLocale().locale === "vi";
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    let src = "";
    operationsApi(client).videoMedia(run.id).then(blob => {
      if (active) { src = URL.createObjectURL(blob); setUrl(src); }
    }).catch(e => { if (active) setError(failureMessage(e)); });
    return () => { active = false; if (src) URL.revokeObjectURL(src); };
  }, [client, run.id, revision]);
  const unavailable = vi ? "Video chưa có hoặc không thể phát." : "Video is unavailable or cannot be played.";
  if (error) return <div className="cm-row cm-empty"><span title={error}>{unavailable}</span>
    <button className="btn btn-light" onClick={() => { setError(""); setUrl(""); setRevision(r => r + 1); }}>
      <Icon name="refresh" size={15} />{vi ? "Thử lại" : "Retry"}</button></div>;
  return url ? <video className="f3-video" aria-label={run.scenarioName} controls playsInline src={url} onError={() => setError(unavailable)} />
    : <div role="status">{vi ? "Đang tải video…" : "Loading video…"}</div>;
}

const pageSize = 4;

export function RunList({ client, campaign, oracle, runs, review = false }: CampaignProps & { runs: TeamRun[]; review?: boolean }) {
  const vi = useLocale().locale === "vi";
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState("");
  const [video, setVideo] = useState(false);
  const [results, setResults] = useState<Record<string, Flow3Outcome>>({});
  const history = useLastScenarioRuns(client, review ? undefined : campaign.id);
  const [findings, setFindings] = useState<Record<string, TimedFinding[]>>({});
  const onFindings = useCallback((id: string, checks: TimedFinding[]) => {
    setFindings(prev => {
      const known = prev[id] ?? [];
      return checks.length === known.length && checks.every((f, i) => f.check === known[i].check && f.at === known[i].at)
        ? prev : { ...prev, [id]: checks };
    });
  }, []);
  const [error, setError] = useState("");
  const filtered = runs.filter(r => (r.scenarioName + " " + r.scenarioCode + " " + (r.mapName ?? "")).toLowerCase().includes(query.toLowerCase().trim()));
  const { rows, offset, setPage, pager } = usePages(filtered, pageSize);
  const active = runs.find(r => r.status === "Running") ?? runs.find(isActive);
  const running = !review && campaign.status === "Running";
  const focus = running ? active : rows.find(r => r.id === selected) ?? rows[0];
  const activeIndex = active ? runs.indexOf(active) : -1;
  useEffect(() => {
    if (running && activeIndex >= 0) setPage(Math.floor(activeIndex / pageSize));
  }, [activeIndex, running, setPage]);
  const metadata = useFlow3Previews(client, rows.map(r => r.scenarioVersionId), oracle, !review);
  const resultKey = useCallback((id: string) => id + "/" + (oracle?.id ?? ""), [oracle?.id]);
  const missing = rows.filter(r => !isActive(r) && r.status !== "Queued" && !results[resultKey(r.id)]).map(r => r.id).join(",");
  useEffect(() => {
    if (!missing) return;
    return pollWhileVisible(async current => {
      const ids = new Set(missing.split(","));
      const pending = runs.filter(run => ids.has(run.id));
      const data = await Promise.allSettled(pending.map(run => flow3Outcome(client, run, oracle, campaign.oracleConfigId ?? undefined)));
      if (!current()) return;
      const loaded: Record<string, Flow3Outcome> = {};
      const failed = data.find(d => d.status === "rejected");
      for (const item of data) if (item.status === "fulfilled") loaded[resultKey(item.value.result.runId)] = item.value;
      setError(failed ? failureMessage(failed.reason) : "");
      if (Object.keys(loaded).length) setResults(prev => ({ ...prev, ...loaded }));
      return !!failed;
    }, 5000);
  }, [client, missing, runs, oracle, campaign.oracleConfigId, resultKey]);
  return <>
    <div className="cm-row">
      <h3>{vi ? "Danh sách kịch bản" : "Scenario List"} <small>({runs.length})</small></h3>
      {running && <span className="f3-caption"><Icon name="activity" size={16} />
        {runs.filter(r => !isActive(r) && r.status !== "Queued").length} / {runs.length} {vi ? "đã xong" : "finished"}</span>}
    </div>
    {review && <Filters value={query} scenario onChange={q => { setQuery(q); setPage(0); setSelected(""); }} />}
    <div className="f3-table"><table>
      <thead><tr><th>{vi ? "STT" : "Order"}</th><th>{vi ? "Tên" : "Name"}</th><th>{vi ? "Đối tượng" : "Objects"}</th>
        <th>{vi ? "Bản đồ" : "Map"}</th>
        {!review && <th>{vi ? "Giới hạn thời gian" : "Time Limit"}</th>}
        {!review && <th>{vi ? "Vi phạm dự đoán" : "Potential Violation"}</th>}
        <th>{vi ? "Trạng thái" : "Status"}</th><th>{vi ? "Vi phạm thực tế" : "Real Violation"}</th>
        <th>{vi ? "Ngày xuất bản" : "Date of Publish"}</th></tr></thead>
      <tbody>{rows.map((r, index) => {
        const meta = metadata[r.scenarioVersionId];
        const outcome = results[resultKey(r.id)];
        const evaluation = campaignEvaluation(campaign, outcome?.result);
        const state = outcome?.state ?? verdict(r);
        const local = state !== verdict(r);
        const failure = local ? outcome?.failure : firstFailure(evaluation, oracle, findings[r.id]);
        return <tr key={r.id} data-selected={r.id === focus?.id} onClick={running ? undefined : () => setSelected(r.id)}>
          <td>{query ? runs.indexOf(r) + 1 : offset + index + 1}</td>
          <td>{running ? <strong>{r.scenarioName}</strong> : <button className="f3-link" aria-pressed={r.id === focus?.id}>{r.scenarioName}</button>}
            <small>{r.scenarioCode} · v{r.versionNumber}{(campaign.iterations ?? 1) > 1 && (vi ? " · Lượt " : " · Iteration ") + r.iteration}</small></td>
          <td title={meta?.error}>{meta?.objects ?? "—"}</td><td className="f3-town">{mapLabel(r.mapName) || "—"}</td>
          {!review && <TimeLimitCell seconds={meta?.timeoutSeconds} />}
          {!review && <td><PotentialViolation last={history?.get(r.scenarioVersionId)} risks={meta?.risks} /></td>}
          <td><Status value={state} /></td>
          <td>{state === "ERROR" ? r.errorMessage || evaluation?.errorReason || "—"
            : <Violations values={failure ? [failure] : []} clear={state === "PASS"} />}</td>
          <td>{dateLabel(meta?.publishedAt)}</td>
        </tr>;
      })}</tbody>
    </table>{!rows.length && <NoRows />}</div>
    {pager}
    {error && missing && <div role="alert" className="f3-error">{error}</div>}
    {focus ? <div className="f3-detail">
      <div className="cm-row">
        <h3>{focus.scenarioName} <small>· {mapLabel(focus.mapName)}</small></h3>
        {review && <div className="f3-tabs">
          <button aria-pressed={!video} onClick={() => setVideo(false)}>{vi ? "Thông tin" : "Information"}</button>
          <button aria-pressed={video} onClick={() => setVideo(true)}>Video</button>
        </div>}
      </div>
      {focus.errorMessage && <div className="f3-error">{focus.errorMessage}</div>}
      {review && video ? <RecordingVideo key={focus.id} client={client} run={focus} />
        : review ? <Flow3Comparison key={focus.id} client={client} run={focus} campaign={campaign}
            oracle={oracle} result={results[resultKey(focus.id)]?.result} onFindings={onFindings} />
        : <Flow3Telemetry key={focus.id + String(running)} client={client} run={focus} campaign={campaign}
            oracle={oracle} result={results[resultKey(focus.id)]?.result} live={running} onFindings={onFindings} />}
    </div> : running && <div className="cm-empty" role="status">{vi ? "Đang chờ worker nhận kịch bản…" : "Waiting for the worker to claim a scenario…"}</div>}
  </>;
}
