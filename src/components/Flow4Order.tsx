import { usePages } from "../hooks/useFlow3Pages";
import { useLocale } from "../localeContext";
import { percent, violationName } from "../services/flow4Labels";
import type { OrderScore } from "../services/flow4Reports";
import { Status, Violations } from "./Flow3Shared";
import "./Flow4Analysis.css";

export function Flow4Order({ score, kind }: { score: OrderScore; kind: "proposed" | "random" }) {
  const vi = useLocale().locale === "vi";
  const name = kind === "proposed" ? vi ? "Thứ tự đề xuất" : "Proposed Order" : vi ? "Thứ tự ngẫu nhiên" : "Random Order";
  const { rows, pager, offset } = usePages(score.rows);
  const n = score.rows.length;
  const m = score.first.length;
  return <section className="f3-card f4-order" data-kind={kind} aria-label={name}>
    <div className="cm-row">
      <h3 className="f4-series">APFD {name}</h3>
      <strong className="f4-score">{percent(score.apfd, vi)}</strong>
    </div>
    <div className="f3-table">
      <table aria-label={name}>
        <thead><tr>
          <th>{vi ? "Thứ tự" : "Order"}</th>
          <th>{vi ? "Kịch bản" : "Scenario"}</th>
          <th>{vi ? "Kết quả" : "Result Status"}</th>
          <th>{vi ? "Vi phạm" : "Violation"}</th>
        </tr></thead>
        <tbody>{rows.map((row, index) => <tr key={row.id}>
          <td>{offset + index + 1}</td>
          <td>{row.name}</td>
          <td><Status value={row.violation ? "FAIL" : "PASS"} /></td>
          <td><Violations clear values={row.violation ? [row.violation] : []} /></td>
        </tr>)}</tbody>
      </table>
    </div>
    {pager}
    <dl className="f4-stats">
      <div><dt>{vi ? "Lượt chạy hợp lệ" : "Valid runs"}</dt><dd>{n}</dd></div>
      <div><dt>{vi ? "Số loại vi phạm" : "Distinct violations"}</dt><dd>{m}</dd></div>
    </dl>
    {score.apfd == null ? <p className="f4-note">
      {vi ? "Không có vi phạm để tính APFD." : "APFD is unavailable because no violations were detected."}
    </p> : <>
      <div>
        <h4>{vi ? "Vị trí phát hiện đầu tiên" : "First detection by violation"}</h4>
        <dl className="f4-first">{score.first.map(({ violation, position }) =>
          <div key={violation}><dt>{violationName(violation, vi)}</dt><dd>#{position}</dd></div>)}</dl>
      </div>
      <div className="f4-equation">
        <span>APFD = 1 − </span>
        <span className="f4-fraction"><span>{score.first.map(f => f.position).join(" + ")}</span><span>{n} × {m}</span></span>
        <span>+</span>
        <span className="f4-fraction"><span>1</span><span>2 × {n}</span></span>
        <span>= {score.apfd.toLocaleString(vi ? "vi-VN" : "en-GB", { maximumFractionDigits: 4 })}</span>
        <strong>= {percent(score.apfd, vi)}</strong>
      </div>
    </>}
  </section>;
}
