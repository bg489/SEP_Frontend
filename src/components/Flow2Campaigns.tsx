import { useEffect, useState } from "react";
import { useActionDialog } from "../hooks/useActionDialog";
import { useAsyncAction } from "../hooks/useAsyncAction";
import { useLocale } from "../localeContext";
import { flow2Strategy, saveFlow2Order } from "../services/flow2Campaigns";
import { Flow2RankingError, rankFlow2, type CampaignRanking } from "../services/flow2Ranking";
import { TeamApiError } from "../services/teamClient";
import type { TeamApiClient } from "../services/teamContracts";
import { operationsApi, type OracleConfig, type TeamCampaign } from "../services/teamOperations";
import { CampaignAnalysis, type AnalysisProgress } from "./CampaignAnalysis";
import { CampaignOracle } from "./CampaignOracle";
import { CampaignBrowser } from "./CampaignBrowser";
import { Icon } from "./Icon";

type Props = { client: TeamApiClient; onNotify: (message: string) => void; onRun: (id: string) => void };

function statusLabel(status: string, vi: boolean) {
  if (!vi) return status;
  const labels: Record<string, string> = {
    Draft: "Bản nháp", Queued: "Đã xuất bản", Running: "Đang chạy", Completed: "Đã hoàn thành",
    "Needs review": "Cần xem lại", Cancelled: "Đã hủy",
  };
  return labels[status] ?? status;
}

function message(error: unknown, vi: boolean) {
  if (error instanceof Flow2RankingError && vi) return "Dữ liệu xếp hạng không khớp. Vui lòng tải lại chiến dịch.";
  if (error instanceof Error && error.message) return error.message;
  return vi ? "Không thể hoàn tất yêu cầu." : "Could not complete the request.";
}

function Loading() {
  const vi = useLocale().locale === "vi";
  return <div role="status" className="cm-row cm-empty">
    <i className="button-spinner" aria-hidden="true" />{vi ? "Đang tải…" : "Loading…"}
  </div>;
}

function PublishedOracle({ client, oracleId }: { client: TeamApiClient; oracleId: string }) {
  const vi = useLocale().locale === "vi";
  const [oracle, setOracle] = useState<OracleConfig | null>();
  useEffect(() => {
    const controller = new AbortController();
    operationsApi(client).listOracleConfigs(controller.signal).then(configs => {
      if (!controller.signal.aborted) setOracle(configs.find(c => c.id === oracleId) ?? null);
    }).catch(() => { if (!controller.signal.aborted) setOracle(null); });
    return () => controller.abort();
  }, [client, oracleId]);
  if (oracle === undefined) return <Loading />;
  return oracle ? <CampaignOracle oracle={oracle} /> : <div className="cm-empty" role="status">
    {vi ? "Không tải được Oracle của chiến dịch." : "Could not load this campaign’s Oracle."}
  </div>;
}

// A queued or started campaign has a fixed list. Re-ranking it here could
// display a different order if Oracle history has changed since publication.
function PublishedOrder({ campaign, pending, onStart }: {
  campaign: TeamCampaign; pending: boolean; onStart: () => void;
}) {
  const vi = useLocale().locale === "vi";
  const title = vi ? "Danh sách cuối" : "Final list";
  const byId = new Map(campaign.scenarios.map(s => [s.scenarioVersionId, s]));
  return <section className="cm-analysis cm-body" aria-label={campaign.name}>
    <div className="cm-row">
      <h2>{title}</h2>
      <small>{campaign.code} · {campaign.scenarioVersionIds.length} {vi ? "kịch bản" : "scenarios"}</small>
    </div>
    <ol className="cm-final" aria-label={title}>
      {campaign.scenarioVersionIds.map((id, i) => {
        const scenario = byId.get(id);
        return <li key={id}>
          <strong aria-hidden="true">{i + 1}</strong>
          <span>{scenario?.scenarioName || scenario?.scenarioCode || id}</span>
          <span>{scenario && `${scenario.scenarioCode} · v${scenario.versionNumber}`}</span>
        </li>;
      })}
    </ol>
    {campaign.status === "Queued" && <div className="cm-actions">
      <button className="btn btn-primary" disabled={pending} onClick={onStart}>
        <Icon name="play" size={15} />{vi ? "Bắt đầu" : "Start"}
      </button>
    </div>}
  </section>;
}

function DraftRanking({ client, campaign, pending, onSave, onPublish }: {
  client: TeamApiClient; campaign: TeamCampaign; pending: boolean;
  onSave: (order: string[]) => void; onPublish: (order: string[]) => void;
}) {
  const vi = useLocale().locale === "vi";
  // The parent remounts this component on a campaign switch or server refresh.
  // Saving an approved permutation should leave the reviewed scores visible.
  const [request, setRequest] = useState({ ids: campaign.scenarioVersionIds });
  const [result, setResult] = useState<{ ranking?: CampaignRanking; error?: unknown }>();
  const [progress, setProgress] = useState({ step: 0, confirmed: 0, unlocked: 0 });
  useEffect(() => {
    let current = true;
    void Promise.resolve().then(async () => {
      if (!current) return;
      const ranking = await rankFlow2(client, request.ids, campaign.oracleConfigId ?? undefined);
      if (current) setResult({ ranking });
    }).catch(error => { if (current) setResult({ error }); });
    return () => { current = false; };
  }, [client, request, campaign.oracleConfigId]);

  function recalculate() {
    setResult(undefined);
    setProgress({ step: 2, confirmed: 0, unlocked: 2 });
    setRequest({ ids: campaign.scenarioVersionIds });
  }
  if (!result) return <Loading />;
  if (!result.ranking) return <div role="alert" className="cm-empty cm-row">
    {message(result.error, vi)}
    <button className="btn btn-light" onClick={() => {
      setResult(undefined);
      setRequest({ ids: campaign.scenarioVersionIds });
    }}>{vi ? "Thử lại" : "Retry"}</button>
  </div>;

  const { analysis, scenarios, oracle } = result.ranking;
  const order = analysis.order.map(({ index }) => scenarios[index].versionId);
  function advance(next: AnalysisProgress) {
    setProgress({ ...next, unlocked: Math.max(progress.unlocked, next.step) });
  }
  return <CampaignAnalysis campaign={{ ...progress, name: campaign.name, published: false }}
    scenarios={scenarios} analysis={analysis} oracle={oracle} unlockedStep={progress.unlocked} onChange={advance}
    pending={pending} onRecalculate={recalculate}
    onSave={() => onSave(progress.confirmed === order.length ? order : campaign.scenarioVersionIds)}
    onPublish={() => onPublish(order)} />;
}

export function Flow2Campaigns({ client, onNotify, onRun }: Props) {
  const vi = useLocale().locale === "vi";
  const { showDialog, dialog } = useActionDialog();
  const { pending, run } = useAsyncAction();
  const [list, setList] = useState<TeamCampaign[]>();
  const [error, setError] = useState<unknown>();
  const [selected, setSelected] = useState("");
  const [revision, setRevision] = useState(0);
  const [conflict, setConflict] = useState("");
  const [publishedId, setPublishedId] = useState("");

  function refresh() {
    setList(undefined);
    setError("");
    setRevision(n => n + 1);
  }
  useEffect(() => {
    let current = true;
    void Promise.resolve().then(async () => {
      if (!current) return;
      const items = await operationsApi(client).listCampaigns();
      if (current) setList(items.filter(item => item.strategy === flow2Strategy));
    }).catch(cause => { if (current) setError(cause); });
    return () => { current = false; };
  }, [client, revision]);

  async function create(name: string, scenarioVersionIds: string[], description?: string) {
    const draft = await operationsApi(client).createCampaign({ name, description, strategy: flow2Strategy, scenarioVersionIds });
    setSelected(draft.id);
    setList(current => [draft, ...(current ?? []).filter(item => item.id !== draft.id)]);
    setError("");
    setConflict("");
  }

  function write(campaign: TeamCampaign, action: "save" | "publish", order: string[]) {
    void run("update", async () => {
      setError("");
      setConflict("");
      try {
        const updated = await saveFlow2Order(client, campaign, order, action === "publish");
        setList(items => items?.map(item => item.id === updated.id ? updated : item));
        setSelected(updated.id);
        if (action === "save") onNotify(vi ? "Đã lưu bản nháp." : "Draft saved.");
        if (action === "publish") {
          // The Draft filter would otherwise hide the campaign that was just published.
          setPublishedId(updated.id);
          onNotify(vi ? "Đã xuất bản chiến dịch." : "Campaign published.");
        }
      } catch (cause) {
        // A PATCH may already have succeeded. Never retry Publish silently.
        if (cause instanceof TeamApiError && cause.status === 409) {
          setSelected(campaign.id);
          setConflict(campaign.id);
          refresh();
        } else setError(cause);
      }
    });
  }

  function confirm(campaign: TeamCampaign, order: string[]) {
    const action = vi ? "Xuất bản" : "Publish";
    const detail = vi ? "Thứ tự sẽ được khóa. Bạn có thể bắt đầu chạy sau." : "This locks the running order. You can start the campaign later.";
    showDialog({
      title: action + " " + campaign.name + "?", action, message: detail, icon: "campaigns",
      onConfirm: () => write(campaign, "publish", order),
    });
  }

  const items = (list ?? []).map(item => ({
    id: item.id, name: item.name, description: item.description, item,
    published: item.status !== "Draft", badge: statusLabel(item.status, vi),
  }));
  const notice = !list && (error ? <div role="alert" className="cm-row cm-empty">{message(error, vi)}</div> : <Loading />);
  return <>
    <CampaignBrowser key={publishedId} client={client} campaigns={items} selected={selected} onCreate={create}
      onSelect={id => { setError(""); setConflict(""); setSelected(id); }}
      busy={pending || (!list && !error)} onRefresh={() => { setConflict(""); refresh(); }} notice={notice || undefined}>
      {({ item }) => <>
        {conflict === item.id && item.status === "Draft" && <div role="alert" className="cm-row cm-empty">
          {vi ? "Thứ tự đã thay đổi. Hãy kiểm tra và xác nhận lại trước khi xuất bản."
            : "The order changed. Review and confirm the updated ranking before publishing."}
        </div>}
        {!!error && <div role="alert" className="cm-row cm-empty">{message(error, vi)}</div>}
        {item.status === "Draft"
          ? <DraftRanking key={item.id + ":" + item.oracleConfigId} campaign={item} client={client} pending={pending}
              onSave={ids => write(item, "save", ids)} onPublish={ids => confirm(item, ids)} />
          : <PublishedOrder campaign={item} pending={pending} onStart={() => onRun(item.id)} />}
        {item.status !== "Draft" && item.oracleConfigId &&
          <PublishedOracle key={item.oracleConfigId} client={client} oracleId={item.oracleConfigId} />}
      </>}
    </CampaignBrowser>
    {dialog}
  </>;
}
