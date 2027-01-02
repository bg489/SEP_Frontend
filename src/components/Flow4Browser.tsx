import { useCallback, useEffect, useEffectEvent, useState } from "react";
import { usePages } from "../hooks/useFlow3Pages";
import { useLocale } from "../localeContext";
import { dateLabel, failureMessage, filteredCampaigns } from "../services/flow3Campaigns";
import { flow4Api, type PublishedPage, type Report, type ReportSort } from "../services/flow4Api";
import { percent } from "../services/flow4Labels";
import type { TeamApiClient } from "../services/teamContracts";
import { operationsApi, type TeamCampaign } from "../services/teamOperations";
import { CampaignPager } from "./CampaignPicker";
import { Filters, FlowDialog, NoRows } from "./Flow3Shared";
import { Icon } from "./Icon";

const pageSize = 6;
const sorts: Record<string, ReportSort> = { newest: "date", oldest: "date_asc", az: "name", za: "name_desc" };

// Bind each response to its query so a stale page or campaign can never be opened.
function useLoad<T>(load: (signal: AbortSignal) => Promise<T>, delay = 0) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ load: typeof load; attempt: number; data?: T; error?: string }>();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const timer = window.setTimeout(async () => {
      try {
        const data = await load(signal);
        if (!signal.aborted) setResult({ load, attempt, data });
      } catch (cause) {
        if (!signal.aborted) setResult({ load, attempt, error: failureMessage(cause) });
      }
    }, delay);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [load, attempt, delay]);
  const current = result?.load === load && result.attempt === attempt ? result : undefined;
  return { data: current?.data, error: current?.error, retry: () => setAttempt(n => n + 1) };
}

function LoadState({ error, retry }: { error?: string; retry: () => void }) {
  const vi = useLocale().locale === "vi";
  if (error === undefined) return <div role="status" className="f3-empty">{vi ? "Đang tải…" : "Loading…"}</div>;
  return <div role="alert" className="cm-row f3-error">
    {error || (vi ? "Không thể tải dữ liệu." : "Could not load data.")}
    <button className="btn btn-light" onClick={retry}>{vi ? "Thử lại" : "Retry"}</button>
  </div>;
}

function ScoreCell({ score, kind, label }: { score: number | null; kind: string; label: string }) {
  const vi = useLocale().locale === "vi";
  return <td data-kind={kind} data-label={label}>
    <div className="f4-meter"><strong>{percent(score, vi)}</strong>
      {score != null && <span aria-hidden="true"><i style={{ width: score * 100 + "%" }} /></span>}
    </div>
  </td>;
}

type BrowserProps = { client: TeamApiClient; open: (report: Report) => void };

function PublishedTable({ client, open, items }: BrowserProps & { items: PublishedPage["items"] }) {
  const vi = useLocale().locale === "vi";
  const [reviewId, setReviewId] = useState("");
  const [reviewError, setReviewError] = useState("");
  const showReport = useEffectEvent(open);
  useEffect(() => {
    if (!reviewId) return;
    const controller = new AbortController();
    flow4Api(client).get(reviewId, controller.signal).then(report => {
      if (controller.signal.aborted) return;
      setReviewId("");
      showReport(report);
    }).catch(cause => {
      if (controller.signal.aborted) return;
      setReviewId("");
      setReviewError(failureMessage(cause));
    });
    return () => controller.abort();
  }, [client, reviewId]);

  const proposedName = vi ? "Thứ tự đề xuất" : "Proposed Order";
  const randomName = vi ? "Thứ tự ngẫu nhiên" : "Random Order";
  return <>
    {reviewError && <div className="f3-error" role="alert">{reviewError}</div>}
    <table aria-label={vi ? "Báo cáo đã công bố" : "Published reports"}>
      <thead><tr>
        <th>{vi ? "Tên" : "Name"}</th>
        <th><span className="f4-series" data-kind="proposed">{proposedName}</span></th>
        <th><span className="f4-series" data-kind="random">{randomName}</span></th>
        <th>{vi ? "Ngày công bố" : "Date of Publish"}</th>
        <th aria-label={vi ? "Thao tác" : "Actions"} />
      </tr></thead>
      <tbody>{items.map(report =>
        <tr key={report.reportId}>
          <td><strong>{report.campaignName}</strong><small>{report.campaignCode}</small></td>
          <ScoreCell score={report.proposedApfd} kind="proposed" label={proposedName} />
          <ScoreCell score={report.randomApfd} kind="random" label={randomName} />
          <td>{dateLabel(report.publishedAt)}</td>
          <td><button className="btn btn-light" disabled={!!reviewId}
            onClick={() => { setReviewError(""); setReviewId(report.reportId); }}>
            <Icon name="eye" size={15} />{reviewId === report.reportId
              ? vi ? "Đang tải…" : "Loading…" : vi ? "Xem lại" : "Review"}
          </button></td>
        </tr>)}</tbody>
    </table>
  </>;
}

export function PublishedReports({ client, open, onCount, pickerOpen }: BrowserProps & {
  onCount?: (count: number) => void; pickerOpen?: boolean;
}) {
  const vi = useLocale().locale === "vi";
  const [query, setQuery] = useState("");
  const [order, setOrder] = useState("newest");
  const [page, setPage] = useState(1);
  const search = query.trim();
  const list = useLoad(useCallback(async (signal: AbortSignal) => {
    const data = await flow4Api(client).list({ search, sort: sorts[order], page, pageSize }, signal);
    const pages = Math.max(1, Math.ceil(data.totalCount / data.pageSize));
    if (!signal.aborted && page > pages) setPage(pages);
    return { ...data, pages };
  }, [client, search, order, page]), search ? 200 : 0);
  const { data } = list;
  useEffect(() => {
    if (data && !search) onCount?.(data.totalCount);
  }, [data, onCount, search]);
  return <section className="f3-card">
    <Filters searchLabel={vi ? "Tìm báo cáo" : "Search reports"} value={query} order={order}
      onOrder={s => { setOrder(s); setPage(1); }} onChange={q => { setQuery(q); setPage(1); }} />
    <div className="f3-table f4-report-list">
      {/* A pending review must not take over the picker after it opens. */}
      {data ? <PublishedTable key={pickerOpen ? "paused" : "active"} client={client} open={open} items={data.items} />
        : <LoadState {...list} />}
      {data && !data.items.length &&
        <NoRows>{search ? undefined : vi ? "Chưa có báo cáo đã công bố." : "No published reports yet."}</NoRows>}
    </div>
    <CampaignPager label={vi ? "Phân trang" : "Pagination"} index={page - 1} pages={data?.pages ?? 0}
      onSelect={i => setPage(i + 1)} />
  </section>;
}

type PickerProps = BrowserProps & { preview: (campaignId: string) => void };

function ResultRow({ client, campaign, open, preview }: PickerProps & { campaign: TeamCampaign }) {
  const vi = useLocale().locale === "vi";
  const { data: report, error, retry } = useLoad(useCallback((signal: AbortSignal) =>
    flow4Api(client).open(campaign.id, signal), [client, campaign.id]));
  // Only PASS/FAIL runs from the campaign's pinned Oracle enter the comparison.
  const runs = report?.result.rows;
  const fail = runs?.filter(row => row.violation != null).length;
  const excluded = report && report.errorRunIds.length + report.missingRunIds.length;
  const draft = report?.status === "draft";
  const published = report?.status === "published";
  const action = published ? vi ? "Xem báo cáo" : "Review" : draft
    ? vi ? "Tiếp tục" : "Continue" : vi ? "Tạo báo cáo" : "Create Report";
  return <tr>
    <td>
      <strong>{campaign.name}</strong><small>{campaign.code}{draft && (vi ? " · Bản nháp" : " · Draft")}</small>
      {!!excluded && <small>{vi ? `Đã loại ${excluded} lượt lỗi hoặc thiếu kết quả`
        : `Excluded ${excluded} ${excluded === 1 ? "run" : "runs"} with errors or missing results`}</small>}
      {report?.blockedReason && <small className="f3-warn">{report.blockedReason}</small>}
      {error !== undefined && <small className="f3-fail" role="alert">{error}</small>}
    </td>
    <td data-label={vi ? "kịch bản" : "scenarios"}>{runs?.length ?? "—"}</td>
    <td className="f3-fail" data-label="FAIL">{fail ?? "—"}</td>
    <td className="f3-pass" data-label="PASS">{runs && fail !== undefined ? runs.length - fail : "—"}</td>
    <td>{dateLabel(campaign.createdAt)}</td>
    <td><div className="cm-actions">
      {report ? <button className={published ? "btn btn-light" : "btn btn-primary"}
        disabled={!!report.blockedReason && !published} onClick={() => open(report)}>
        <Icon name={published ? "eye" : draft ? "arrow-right" : "plus"} size={14} />{action}
      </button> : error !== undefined
        ? <button className="btn btn-light" onClick={retry}>{vi ? "Thử lại" : "Retry"}</button>
        : <span role="status">{vi ? "Đang tải…" : "Loading…"}</span>}
      <button className="btn btn-light" onClick={() => preview(campaign.id)}>
        <Icon name="eye" size={14} />{vi ? "Xem trước" : "Preview"}
      </button>
    </div></td>
  </tr>;
}

export function ResultPicker({ client, open, close, preview }: PickerProps & { close: () => void }) {
  const vi = useLocale().locale === "vi";
  const [query, setQuery] = useState("");
  const [order, setOrder] = useState("newest");
  const campaigns = useLoad(useCallback(async (signal: AbortSignal) => {
    const items = await operationsApi(client).listCampaigns(signal);
    return items.filter(c => c.status === "Completed");
  }, [client]));
  const { rows, pager, setPage } = usePages(filteredCampaigns(campaigns.data ?? [], query, order), pageSize);
  return <FlowDialog title={vi ? "Chọn kết quả kiểm thử" : "Choose Test Result"} onClose={close}>
    <Filters searchLabel={vi ? "Tìm kết quả kiểm thử" : "Search test results"} value={query} order={order}
      onOrder={s => { setOrder(s); setPage(0); }} onChange={q => { setQuery(q); setPage(0); }} />
    <div className="f3-table f4-picker-list">
      <table>
        <thead><tr>
          <th>{vi ? "Tên" : "Name"}</th><th>{vi ? "Số kịch bản" : "Scenario Amount"}</th>
          <th>FAIL</th><th>PASS</th><th>{vi ? "Ngày tạo" : "Date of Creation"}</th>
          <th aria-label={vi ? "Thao tác" : "Actions"} />
        </tr></thead>
        <tbody>{rows.map(campaign => <ResultRow key={campaign.id} campaign={campaign}
          client={client} open={open} preview={preview} />)}</tbody>
      </table>
      {!campaigns.data ? <LoadState {...campaigns} /> : !rows.length && <NoRows>
        {campaigns.data.length ? undefined : vi ? "Chưa có chiến dịch hoàn thành." : "No completed campaigns yet."}
      </NoRows>}
    </div>
    {pager}
  </FlowDialog>;
}
