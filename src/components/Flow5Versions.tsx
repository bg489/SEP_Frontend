import { useState } from "react";
import { usePages } from "../hooks/useFlow3Pages";
import { useLocale } from "../localeContext";
import { dateLabel } from "../services/flow3Campaigns";
import { enabledCount, ruleIds } from "../services/flow5Oracles";
import type { AdminOracle } from "../services/teamAdministration";
import { Filters, FlowDialog, NoRows } from "./Flow3Shared";
import { Flow5Rules } from "./Flow5Rules";
import { Icon } from "./Icon";
import "./Flow5Versions.css";

function VersionStatus({ active }: { active: boolean }) {
  const vi = useLocale().locale === "vi";
  return <span className="f5-status" data-active={active}>
    {active ? vi ? "Đang dùng" : "Active" : vi ? "Không dùng" : "Inactive"}
  </span>;
}

function VersionReview({ version, close }: { version: AdminOracle; close: () => void }) {
  const vi = useLocale().locale === "vi";
  return <FlowDialog title={vi ? "Xem Oracle" : "Oracle Review"} onClose={close}>
    <div className="cm-row f5-identity">
      <div>
        <h3 translate="no">{version.name}</h3>
        <p>{vi ? "Phiên bản" : "Version"} {version.version} · {dateLabel(version.createdAt)}</p>
      </div>
      <VersionStatus active={version.isActive} />
    </div>
    <Flow5Rules value={version} />
  </FlowDialog>;
}

export function Flow5Versions({ versions }: { versions: AdminOracle[] }) {
  const vi = useLocale().locale === "vi";
  const [review, setReview] = useState<AdminOracle>();
  const [query, setQuery] = useState("");
  const [order, setOrder] = useState("newest");
  const search = query.trim().toLowerCase();
  const matches = versions.filter(item =>
    item.name.toLowerCase().includes(search) || ("v" + item.version).includes(search));
  matches.sort((a, b) => {
    if (order === "az" || order === "za") return a.name.localeCompare(b.name, undefined, { numeric: true }) * (order === "az" ? 1 : -1);
    return (a.version - b.version) * (order === "oldest" ? 1 : -1);
  });
  const { rows, pager, setPage } = usePages(matches, 3);
  const rulesLabel = vi ? "Quy tắc đã bật" : "Enabled Rules";
  return <section className="f3-card" aria-labelledby="f5-versions">
    <div className="cm-heading">
      <h2 id="f5-versions">{vi ? "Các phiên bản Oracle" : "Oracle Versions"}</h2>
      <span className="cm-badge">{matches.length}</span>
    </div>
    <Filters value={query} searchLabel={vi ? "Tìm theo tên hoặc phiên bản" : "Search by name or version"}
      order={order} onOrder={next => { setOrder(next); setPage(0); }}
      onChange={next => { setQuery(next); setPage(0); }} />
    <div className="f3-table f5-versions">
      <table aria-labelledby="f5-versions">
        <thead><tr>
          <th>{vi ? "Phiên bản" : "Version"}</th>
          <th>{vi ? "Tên" : "Name"}</th>
          <th>{rulesLabel}</th>
          <th>{vi ? "Ngày thay đổi" : "Date of Change"}</th>
          <th>{vi ? "Trạng thái" : "Status"}</th>
          <th aria-label={vi ? "Thao tác" : "Actions"} />
        </tr></thead>
        <tbody>{rows.map(item => {
          const count = enabledCount(item);
          return <tr key={item.id}>
            <td><span className="f5-version">v{item.version}</span></td>
            <td><strong translate="no">{item.name}</strong></td>
            <td data-label={rulesLabel}>
              <span className="f5-count">{count} / {ruleIds.length}
                <span aria-hidden="true">{ruleIds.map((id, i) => <i key={id} data-filled={i < count} />)}</span>
              </span>
            </td>
            <td><time dateTime={item.createdAt}>{dateLabel(item.createdAt)}</time></td>
            <td><VersionStatus active={item.isActive} /></td>
            <td><button type="button" className="btn btn-light" onClick={() => setReview(item)}>
              <Icon name="eye" size={15} />{vi ? "Xem lại" : "Review"}
            </button></td>
          </tr>;
        })}</tbody>
      </table>
      {!rows.length && <NoRows>{!versions.length ? vi ? "Chưa có phiên bản Oracle." : "No Oracle versions yet." : undefined}</NoRows>}
    </div>
    {pager}
    {review && <VersionReview version={review} close={() => setReview(undefined)} />}
  </section>;
}
