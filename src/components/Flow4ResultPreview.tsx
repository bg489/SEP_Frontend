import { useState } from "react";
import { usePages } from "../hooks/useFlow3Pages";
import { useLocale } from "../localeContext";
import { dateLabel } from "../services/flow3Campaigns";
import type { TestResult } from "../services/flow4Reports";
import { Filters, NoRows, Status, Violations } from "./Flow3Shared";
import { Icon } from "./Icon";

// This selection belongs to the mock report workspace. Never send a demo ID to CARLA.
export function Flow4ResultPreview({ result, back }: { result: TestResult; back: () => void }) {
  const vi = useLocale().locale === "vi";
  const [query, setQuery] = useState("");
  const matches = result.rows.filter(row => row.name.toLowerCase().includes(query.trim().toLowerCase()));
  const { rows, pager, setPage } = usePages(matches, 6);
  const fail = result.rows.filter(r => r.violation).length;
  return <section className="campaign-management flow3 flow4">
    <div className="cm-row">
      <div className="cm-heading">
        <h1>{vi ? "Kết quả kiểm thử" : "Test Result"}</h1>
        <span className="cm-badge">{vi ? "Dữ liệu mẫu" : "Demo data"}</span>
      </div>
      <button className="btn btn-light f3-back" onClick={back}>
        <Icon name="arrow-right" size={15} />{vi ? "Quay lại chọn kết quả" : "Back to Choose Test Result"}
      </button>
    </div>
    <section className="f3-card">
      <div className="cm-row">
        <div><p className="f3-caption">{result.code} · {dateLabel(result.createdAt)}</p><h2>{result.name}</h2></div>
        <div className="cm-heading">
          <span className="f3-pass">{result.rows.length - fail} PASS</span>
          <span className="f3-fail">{fail} FAIL</span>
        </div>
      </div>
      <h3>{vi ? "Danh sách kịch bản" : "Scenario List"} <small>({result.rows.length})</small></h3>
      <Filters scenario value={query} onChange={q => { setQuery(q); setPage(0); }} />
      <div className="f3-table">
        <table>
          <thead><tr>
            <th>{vi ? "Thứ tự" : "Order"}</th><th>{vi ? "Tên" : "Name"}</th>
            <th>{vi ? "Đối tượng" : "Objects"}</th><th>{vi ? "Bản đồ" : "Map"}</th>
            <th>{vi ? "Trạng thái" : "Status"}</th><th>{vi ? "Vi phạm thực tế" : "Real Violation"}</th>
          </tr></thead>
          <tbody>{rows.map(row => <tr key={row.id}>
            <td>{result.rows.indexOf(row) + 1}</td><td><strong>{row.name}</strong></td>
            <td>{row.objects}</td><td>{row.map}</td>
            <td><Status value={row.violation ? "FAIL" : "PASS"} /></td>
            <td><Violations clear values={row.violation ? [row.violation] : []} /></td>
          </tr>)}</tbody>
        </table>
        {!rows.length && <NoRows />}
      </div>
      {pager}
    </section>
  </section>;
}
