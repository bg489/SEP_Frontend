import { useCallback, useEffect, useRef, useState } from "react";
import { useActionDialog } from "../hooks/useActionDialog";
import { useLocale } from "../localeContext";
import { demoScenarios, initialCampaigns, type DemoCampaign } from "../services/campaignDemo";
import { CampaignAnalysis } from "./CampaignAnalysis";
import { CampaignPager, CampaignPicker } from "./CampaignPicker";
import { Icon } from "./Icon";
import "./CampaignManagement.css";

type SavedCampaign = DemoCampaign & { unlockedStep?: number };
type Workspace = { campaigns: SavedCampaign[]; selected: string };
const pageSize = 2;

function validCampaign(item: SavedCampaign) {
  const ids = item?.scenarioIds;
  if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length ||
      !ids.every(id => demoScenarios.some(s => s.id === id))) return false;
  return typeof item.id === "string" && typeof item.name === "string" && typeof item.description === "string" &&
    Number.isInteger(item.step) && item.step >= 0 && item.step <= 3 &&
    Number.isInteger(item.confirmed) && item.confirmed >= 0 && item.confirmed <= ids.length &&
    (item.confirmed > 0 || item.step !== 3) &&
    (item.unlockedStep === undefined || (Number.isInteger(item.unlockedStep) &&
      item.unlockedStep >= item.step && item.unlockedStep <= (item.confirmed ? 3 : 2))) &&
    typeof item.published === "boolean" &&
    (!item.published || item.confirmed === ids.length);
}

function loadWorkspace(key: string, previousKey: string): Workspace & { needsReview?: boolean } {
  try {
    const current = localStorage.getItem(key);
    const stored: Workspace | null = JSON.parse(current ?? localStorage.getItem(previousKey) ?? "null");
    if (Array.isArray(stored?.campaigns) && stored.campaigns.every(validCampaign) &&
        stored.campaigns.some(c => c.id === stored.selected)) {
      // v1 persisted confirmation counts, not scores or order. The updated
      // vectors can change that order, so retain v1 and reconfirm in v2.
      if (current !== null || !stored.campaigns.some(c => c.confirmed || c.step || c.unlockedStep)) return stored;
      return {
        selected: stored.selected, needsReview: true,
        campaigns: stored.campaigns.map(c => ({ ...c, step: 0, unlockedStep: 0, confirmed: 0, published: false })),
      };
    }
  } catch {
    // Storage may be unavailable or contain data from an older demo.
  }
  return { campaigns: initialCampaigns, selected: initialCampaigns[0].id };
}

export function CampaignManagement({ account, onNotify }: {
  account: string;
  onNotify: (message: string) => void;
}) {
  const vi = useLocale().locale === "vi";
  const storageKey = "asx.flow2.demo.v2." + account;
  const [workspace, setWorkspace] = useState(() => loadWorkspace(storageKey, "asx.flow2.demo.v1." + account));
  const { campaigns, selected } = workspace;
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const query = search.trim().toLowerCase();
  const results = campaigns.filter(c =>
    (status === "all" || status === (c.published ? "published" : "draft")) &&
    [c.name, c.description].some(text => text.toLowerCase().includes(query)));
  const selectedIndex = Math.max(0, results.findIndex(c => c.id === selected));
  const current = results[selectedIndex];
  // Older demos stored only the visible step and the number of confirmed scenarios.
  const unlockedStep = current?.confirmed ? 3 : current?.unlockedStep ?? current?.step ?? 0;
  const page = Math.floor(selectedIndex / pageSize);
  const [creating, setCreating] = useState(false);
  const { showDialog, dialog } = useActionDialog();

  const save = useCallback((next: Workspace, message?: string) => {
    setWorkspace(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      if (message) onNotify(message);
    } catch {
      onNotify(vi ? "Trình duyệt không thể lưu. Thay đổi chỉ có trong phiên này."
        : "Browser storage is unavailable. Changes will only last for this session.");
    }
  }, [onNotify, storageKey, vi]);

  const notified = useRef(false);
  useEffect(() => {
    if (!workspace.needsReview || notified.current) return;
    notified.current = true;
    save({ campaigns, selected }, vi
      ? "Dữ liệu mẫu đã thay đổi. Hãy xác nhận lại thứ tự chạy trong các bản nháp. Bản cũ vẫn lưu trong trình duyệt."
      : "Sample data changed. Confirm the running order again in your drafts. The previous workspace is backed up in this browser.");
  }, [workspace.needsReview, campaigns, selected, vi, save]);

  function update(next: DemoCampaign, message?: string) {
    const updated = { ...next, unlockedStep: Math.max(unlockedStep, next.step) };
    save({ selected: next.id, campaigns: campaigns.map(c => c.id === next.id ? updated : c) }, message);
  }

  function resetFilters() {
    setSearch("");
    setStatus("all");
  }

  function create(name: string, scenarioIds: string[]) {
    const campaign: DemoCampaign = {
      id: "local-" + (campaigns.length + 1), name, scenarioIds, confirmed: 0, step: 0, published: false,
      description: scenarioIds.length + " selected",
    };
    setCreating(false);
    resetFilters();
    save({ campaigns: [campaign, ...campaigns], selected: campaign.id });
  }

  function publish() {
    showDialog({
      title: vi ? "Xuất bản thứ tự chạy mẫu?" : "Publish this demo order?",
      message: vi ? "Thứ tự chạy sẽ được khóa trong trình duyệt này. CARLA sẽ không chạy."
        : "This locks the order in this browser. No simulation will start.",
      action: vi ? "Xuất bản" : "Publish",
      icon: "campaigns",
      onConfirm: () => update({ ...current, published: true }, vi ? "Đã xuất bản trong bản mẫu." : "Published in this demo."),
    });
  }

  return <div className="campaign-management">
    <div className="cm-row">
      <div className="cm-heading">
        <h1>{vi ? "Quản lý chiến dịch" : "Campaign Management"}</h1>
        <span className="cm-badge">{vi ? "Dữ liệu mẫu" : "Sample data"}</span>
      </div>
      <button className="btn btn-primary" onClick={() => setCreating(true)}>
        <Icon name="plus" size={16} />{vi ? "Tạo chiến dịch" : "Create campaign"}
      </button>
    </div>
    <div className="cm-filters">
      <label>
        <Icon name="search" size={17} />
        <input type="search" value={search} aria-label={vi ? "Tìm chiến dịch" : "Search campaigns"}
          placeholder={vi ? "Tìm chiến dịch" : "Search campaigns"}
          onChange={event => setSearch(event.target.value)} />
      </label>
      <select value={status} aria-label={vi ? "Trạng thái chiến dịch" : "Campaign status"}
        onChange={event => setStatus(event.target.value)}>
        <option value="all">{vi ? "Tất cả trạng thái" : "All statuses"}</option>
        <option value="draft">{vi ? "Bản nháp" : "Draft"}</option>
        <option value="published">{vi ? "Đã xuất bản" : "Published"}</option>
      </select>
    </div>
    {current ? <div className="cm-cards">
      {results.slice(page * pageSize, (page + 1) * pageSize).map(c => <button key={c.id} className="cm-card" aria-pressed={current.id === c.id}
        onClick={() => save({ campaigns, selected: c.id })}>
        <span className="cm-row">
          <strong>{c.name}</strong>
          {c.published && <span className="cm-badge">{vi ? "Đã xuất bản" : "Published"}</span>}
          {current.id === c.id && <span className="cm-tick"><Icon name="check" size={15} /></span>}
        </span>
        <small>{c.description}</small>
      </button>)}
    </div> : <div className="cm-row cm-empty">
      <span role="status">{vi ? "Không tìm thấy chiến dịch." : "No campaigns found."}</span>
      <button className="btn btn-light" onClick={resetFilters}>{vi ? "Xóa bộ lọc" : "Clear filters"}</button>
    </div>}
    <CampaignPager label={vi ? "Trang chiến dịch" : "Campaign pages"} index={page}
      pages={Math.ceil(results.length / pageSize)}
      onSelect={index => save({ campaigns, selected: results[index * pageSize].id })} />
    {current && <CampaignAnalysis key={current.id} campaign={current} unlockedStep={unlockedStep}
      onChange={update} onPublish={publish} onNotify={onNotify}
      onSave={() => update(current, vi ? "Đã lưu trong trình duyệt này." : "Saved in this browser.")} />}
    {creating && <CampaignPicker onClose={() => setCreating(false)} onCreate={create} />}
    {dialog}
  </div>;
}
