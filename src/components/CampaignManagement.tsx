import { useState } from "react";
import { useActionDialog } from "../hooks/useActionDialog";
import { useLocale } from "../localeContext";
import { demoScenarios, initialCampaigns, type DemoCampaign } from "../services/campaignDemo";
import { CampaignAnalysis } from "./CampaignAnalysis";
import { Icon } from "./Icon";
import "./CampaignManagement.css";

type Workspace = { campaigns: DemoCampaign[]; selected: string };

function validCampaign(item: DemoCampaign) {
  const ids = item?.scenarioIds;
  if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length ||
      !ids.every(id => demoScenarios.some(s => s.id === id))) return false;
  return typeof item.id === "string" && typeof item.name === "string" && typeof item.description === "string" &&
    Number.isInteger(item.step) && item.step >= 0 && item.step <= 3 &&
    Number.isInteger(item.confirmed) && item.confirmed >= 0 && item.confirmed <= ids.length &&
    (item.confirmed > 0 || item.step !== 3) && typeof item.published === "boolean" &&
    (!item.published || item.confirmed === ids.length);
}

function loadWorkspace(key: string): Workspace {
  try {
    const stored: Workspace | null = JSON.parse(localStorage.getItem(key) ?? "null");
    if (Array.isArray(stored?.campaigns) && stored.campaigns.every(validCampaign) &&
        stored.campaigns.some(c => c.id === stored.selected)) return stored;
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
  const storageKey = "asx.flow2.demo.v1." + account;
  const [workspace, setWorkspace] = useState(() => loadWorkspace(storageKey));
  const { campaigns, selected } = workspace;
  const current = campaigns.find(c => c.id === selected)!;
  const { showDialog, dialog } = useActionDialog();

  function save(next: Workspace, message?: string) {
    setWorkspace(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      if (message) onNotify(message);
    } catch {
      onNotify(vi ? "Trình duyệt không thể lưu. Thay đổi chỉ có trong phiên này."
        : "Browser storage is unavailable. Changes will only last for this session.");
    }
  }

  function update(next: DemoCampaign, message?: string) {
    save({ selected, campaigns: campaigns.map(c => c.id === next.id ? next : c) }, message);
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
    </div>
    <div className="cm-cards">
      {campaigns.map(c => <button key={c.id} className="cm-card" aria-pressed={selected === c.id}
        onClick={() => save({ campaigns, selected: c.id })}>
        <span className="cm-row">
          <strong>{c.name}</strong>
          {c.published && <span className="cm-badge">{vi ? "Đã xuất bản" : "Published"}</span>}
          {selected === c.id && <span className="cm-tick"><Icon name="check" size={15} /></span>}
        </span>
        <small>{c.description}</small>
      </button>)}
    </div>
    <CampaignAnalysis campaign={current} onChange={update} onPublish={publish} onNotify={onNotify}
      onSave={() => save(workspace, vi ? "Đã lưu trong trình duyệt này." : "Saved in this browser.")} />
    {dialog}
  </div>;
}
