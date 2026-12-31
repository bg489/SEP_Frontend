import { useState } from "react";
import { demoResults } from "../data/flow4Demo";
import { usePages } from "../hooks/useFlow3Pages";
import { useLocale } from "../localeContext";
import { dateLabel } from "../services/flow3Campaigns";
import { percent } from "../services/flow4Labels";
import { compareOrders, type TestResult } from "../services/flow4Reports";
import { startReport, type Report } from "../services/flow4Workspace";
import { Filters, FlowDialog, NoRows } from "./Flow3Shared";
import { Icon } from "./Icon";

function useResults(items: TestResult[], label: string, reports?: Map<string, Report>) {
  const [query, setQuery] = useState("");
  const [order, setOrder] = useState("newest");
  const date = (item: TestResult) => Date.parse(reports?.get(item.id)?.publishedAt ?? item.createdAt);
  const matching = items.filter(r => (r.name + " " + r.code).toLowerCase().includes(query.trim().toLowerCase()));
  matching.sort((a, b) => {
    if (order === "az" || order === "za") return a.name.localeCompare(b.name) * (order === "az" ? 1 : -1);
    return (date(b) - date(a)) * (order === "oldest" ? -1 : 1);
  });
  const { rows, pager, setPage } = usePages(matching, 6);
  const filters = <Filters searchLabel={label} value={query} order={order}
    onOrder={s => { setOrder(s); setPage(0); }} onChange={q => { setQuery(q); setPage(0); }} />;
  return { rows, filters, pager };
}

function ScoreCell({ score, kind, label }: { score: number | null; kind: string; label: string }) {
  const vi = useLocale().locale === "vi";
  return <td data-kind={kind} data-label={label}>
    <div className="f4-meter"><strong>{percent(score, vi)}</strong>
      {score != null && <span aria-hidden="true"><i style={{ width: score * 100 + "%" }} /></span>}
    </div>
  </td>;
}

type BrowserProps = { reports: Map<string, Report>; open: (report: Report) => void };

export function PublishedReports({ reports, open }: BrowserProps) {
  const vi = useLocale().locale === "vi";
  const published = [...reports.values()].filter(r => r.publishedAt).map(r => r.result);
  const proposedName = vi ? "Thứ tự đề xuất" : "Proposed Order";
  const randomName = vi ? "Thứ tự ngẫu nhiên" : "Random Order";
  const { rows, filters, pager } = useResults(published, vi ? "Tìm báo cáo" : "Search reports", reports);
  return <section className="f3-card">
    {filters}
    <div className="f3-table f4-report-list">
      <table aria-label={vi ? "Báo cáo đã công bố" : "Published reports"}>
        <thead><tr>
          <th>{vi ? "Tên" : "Name"}</th>
          <th><span className="f4-series" data-kind="proposed">{proposedName}</span></th>
          <th><span className="f4-series" data-kind="random">{randomName}</span></th>
          <th>{vi ? "Ngày công bố" : "Date of Publish"}</th>
          <th aria-label={vi ? "Thao tác" : "Actions"} />
        </tr></thead>
        <tbody>{rows.map(item => {
          const report = reports.get(item.id)!;
          const { proposed, random } = compareOrders(item, report.randomIds);
          return <tr key={item.id}>
            <td><strong>{item.name}</strong><small>{item.code}</small></td>
            <ScoreCell score={proposed.apfd} kind="proposed" label={proposedName} />
            <ScoreCell score={random.apfd} kind="random" label={randomName} />
            <td>{dateLabel(report.publishedAt)}</td>
            <td><button className="btn btn-light" onClick={() => open(report)}>
              <Icon name="eye" size={15} />{vi ? "Xem lại" : "Review"}
            </button></td>
          </tr>;
        })}</tbody>
      </table>
      {!rows.length && <NoRows />}
    </div>
    {pager}
  </section>;
}

export function ResultPicker({ reports, open, close, preview }: BrowserProps & {
  close: () => void; preview: (result: TestResult) => void;
}) {
  const vi = useLocale().locale === "vi";
  const { rows, filters, pager } = useResults(demoResults, vi ? "Tìm kết quả kiểm thử" : "Search test results");
  return <FlowDialog title={vi ? "Chọn kết quả kiểm thử" : "Choose Test Result"} onClose={close}>
    {filters}
    <div className="f3-table f4-picker-list">
      <table>
        <thead><tr>
          <th>{vi ? "Tên" : "Name"}</th><th>{vi ? "Số kịch bản" : "Scenario Amount"}</th>
          <th>FAIL</th><th>PASS</th><th>{vi ? "Ngày tạo" : "Date of Creation"}</th>
          <th aria-label={vi ? "Thao tác" : "Actions"} />
        </tr></thead>
        <tbody>{rows.map(item => {
          const fail = item.rows.filter(r => r.violation).length;
          const saved = reports.get(item.id);
          const action = saved?.publishedAt ? vi ? "Xem báo cáo" : "Review" : saved
            ? vi ? "Tiếp tục" : "Continue" : vi ? "Tạo báo cáo" : "Create Report";
          return <tr key={item.id}>
            <td><strong>{item.name}</strong><small>{item.code}{saved && !saved.publishedAt && (vi ? " · Bản nháp" : " · Draft")}</small></td>
            <td data-label={vi ? "kịch bản" : "scenarios"}>{item.rows.length}</td>
            <td className="f3-fail" data-label="FAIL">{fail}</td>
            <td className="f3-pass" data-label="PASS">{item.rows.length - fail}</td>
            <td>{dateLabel(item.createdAt)}</td>
            <td><div className="cm-actions">
              <button className={saved?.publishedAt ? "btn btn-light" : "btn btn-primary"} onClick={() => open(saved ?? startReport(item))}>
                <Icon name={saved?.publishedAt ? "eye" : saved ? "arrow-right" : "plus"} size={14} />{action}
              </button>
              <button className="btn btn-light" onClick={() => preview(item)}>
                <Icon name="eye" size={14} />{vi ? "Xem trước" : "Preview"}
              </button>
            </div></td>
          </tr>;
        })}</tbody>
      </table>
      {!rows.length && <NoRows />}
    </div>
    {pager}
  </FlowDialog>;
}
