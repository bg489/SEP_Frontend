import { useState, type ReactNode } from "react";
import { useLocale } from "../localeContext";
import type { TeamApiClient } from "../services/teamContracts";
import { CampaignPager, CampaignPicker } from "./CampaignPicker";
import { Icon } from "./Icon";
import "./CampaignManagement.css";

const pageSize = 2;
type Card = { id: string; name: string; description: string | null; published: boolean; badge?: string };

export function CampaignBrowser<T extends Card>({ campaigns, selected, onSelect, onCreate, children,
  client, onRefresh, busy, notice }: {
  campaigns: T[];
  selected: string;
  onSelect: (id: string) => void;
  onCreate: (name: string, ids: string[], description?: string) => void | Promise<void>;
  children: (selected: T) => ReactNode;
  client?: TeamApiClient;
  onRefresh?: () => void;
  busy?: boolean;
  notice?: ReactNode;
}) {
  const vi = useLocale().locale === "vi";
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const query = search.trim().toLowerCase();
  const results = campaigns.filter(c =>
    (status === "all" || status === (c.published ? "published" : "draft")) &&
    [c.name, c.description ?? ""].some(text => text.toLowerCase().includes(query)));
  const selectedIndex = Math.max(0, results.findIndex(c => c.id === selected));
  const current = results[selectedIndex];
  const page = Math.floor(selectedIndex / pageSize);
  function resetFilters() {
    setSearch("");
    setStatus("all");
  }

  return <div className="campaign-management">
    <div className="cm-row">
      <div className="cm-heading">
        <h1>{vi ? "Quản lý chiến dịch" : "Campaign Management"}</h1>
        {!client && <span className="cm-badge">{vi ? "Dữ liệu mẫu" : "Sample data"}</span>}
      </div>
      <div className="cm-actions">
        {onRefresh && <button className="btn btn-light" onClick={onRefresh} disabled={busy}>
          <Icon name="refresh" size={16} />{vi ? "Làm mới" : "Refresh"}
        </button>}
        <button className="btn btn-primary" onClick={() => setCreating(true)} disabled={busy || !!notice}>
          <Icon name="plus" size={16} />{vi ? "Tạo chiến dịch" : "Create campaign"}
        </button>
      </div>
    </div>
    <div className="cm-filters">
      <label>
        <Icon name="search" size={17} />
        <input disabled={busy} type="search" value={search} aria-label={vi ? "Tìm chiến dịch" : "Search campaigns"}
          placeholder={vi ? "Tìm chiến dịch" : "Search campaigns"}
          onChange={event => setSearch(event.target.value)} />
      </label>
      <select disabled={busy} value={status} aria-label={vi ? "Trạng thái chiến dịch" : "Campaign status"}
        onChange={event => setStatus(event.target.value)}>
        <option value="all">{vi ? "Tất cả trạng thái" : "All statuses"}</option>
        <option value="draft">{vi ? "Bản nháp" : "Draft"}</option>
        <option value="published">{vi ? "Đã xuất bản" : "Published"}</option>
      </select>
    </div>
    {notice ?? (current ? <div className="cm-cards">
      {results.slice(page * pageSize, (page + 1) * pageSize).map(c => <button key={c.id} className="cm-card" aria-pressed={current.id === c.id}
        disabled={busy} onClick={() => onSelect(c.id)}>
        <span className="cm-row">
          <strong>{c.name}</strong>
          {(c.badge || c.published) && <span className="cm-badge">{c.badge ?? (vi ? "Đã xuất bản" : "Published")}</span>}
          {current.id === c.id && <span className="cm-tick"><Icon name="check" size={15} /></span>}
        </span>
        {c.description && <small>{c.description}</small>}
      </button>)}
    </div> : <div className="cm-row cm-empty">
      {campaigns.length ? <>
        <span role="status">{vi ? "Không tìm thấy chiến dịch." : "No campaigns found."}</span>
        <button className="btn btn-light" onClick={resetFilters}>{vi ? "Xóa bộ lọc" : "Clear filters"}</button>
      </> : <span role="status">{vi ? "Chưa có chiến dịch. Chọn ít nhất 3 kịch bản để tạo chiến dịch đầu tiên."
        : "No campaigns yet. Select at least 3 scenarios to create your first campaign."}</span>}
    </div>)}
    {!notice && <CampaignPager label={vi ? "Trang chiến dịch" : "Campaign pages"} index={page}
      pages={Math.ceil(results.length / pageSize)}
      onSelect={index => { if (!busy) onSelect(results[index * pageSize].id); }} />}
    {!notice && current && children(current)}
    {creating && <CampaignPicker client={client} onClose={() => setCreating(false)} onCreate={async (name, ids, description) => {
      await onCreate(name, ids, description);
      setCreating(false);
      resetFilters();
    }} />}
  </div>;
}
