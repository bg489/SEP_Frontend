import { useCallback, useEffect, useRef, useState } from "react";
import { useActionDialog } from "../hooks/useActionDialog";
import { useLocale } from "../localeContext";
import { analyzeCampaign, demoScenarios, initialCampaigns, type DemoCampaign } from "../services/campaignDemo";
import { CampaignAnalysis } from "./CampaignAnalysis";
import { CampaignBrowser } from "./CampaignBrowser";

type SavedCampaign = DemoCampaign & { unlockedStep?: number };
type Workspace = { campaigns: SavedCampaign[]; selected: string };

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

  function update(next: SavedCampaign, message?: string) {
    const updated = { ...next, unlockedStep: Math.max(next.unlockedStep ?? next.step, next.step) };
    save({ selected: next.id, campaigns: campaigns.map(c => c.id === next.id ? updated : c) }, message);
  }

  function create(name: string, scenarioIds: string[]) {
    const campaign: DemoCampaign = {
      id: "local-" + (campaigns.length + 1), name, scenarioIds, confirmed: 0, step: 0, published: false,
      description: scenarioIds.length + " selected",
    };
    save({ campaigns: [campaign, ...campaigns], selected: campaign.id });
  }

  function publish(current: SavedCampaign) {
    showDialog({
      title: vi ? "Xuất bản thứ tự chạy mẫu?" : "Publish this demo order?",
      message: vi ? "Thứ tự chạy sẽ được khóa trong trình duyệt này. CARLA sẽ không chạy."
        : "This locks the order in this browser. No simulation will start.",
      action: vi ? "Xuất bản" : "Publish",
      icon: "campaigns",
      onConfirm: () => update({ ...current, published: true }, vi ? "Đã xuất bản trong bản mẫu." : "Published in this demo."),
    });
  }

  return <>
    <CampaignBrowser campaigns={campaigns} selected={selected} onCreate={create}
      onSelect={id => save({ campaigns, selected: id })}>
      {current => {
        const scenarios = current.scenarioIds.map(id => demoScenarios.find(s => s.id === id)!);
        const analysis = analyzeCampaign(scenarios);
        const unlockedStep = current.confirmed ? 3 : current.unlockedStep ?? current.step;
        return <CampaignAnalysis key={current.id} demo campaign={current} unlockedStep={unlockedStep}
          scenarios={scenarios.map(s => ({ ...s, versionId: s.id, warnings: [], isDefault: s.pass + s.fail === 0 }))}
          analysis={{ ...analysis, active: analysis.max.map((max, i) => max > analysis.min[i]),
            accepted: analysis.rounds.map((round, i) => round.slice(0, i && round.length === 2 ? 2 : 1).map(c => c.index)) }}
          onChange={progress => update({ ...current, ...progress, unlockedStep })}
          onPublish={() => publish(current)}
          onRecalculate={() => onNotify(vi ? "Đã tính lại. Dữ liệu mẫu và thứ tự giữ nguyên." :
            "Recalculated with the same sample data. The order is unchanged.")}
          onSave={() => update(current, vi ? "Đã lưu trong trình duyệt này." : "Saved in this browser.")} />;
      }}
    </CampaignBrowser>
    {dialog}
  </>;
}
