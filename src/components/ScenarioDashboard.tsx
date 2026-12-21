import { useEffect, useMemo, useRef, useState } from "react";
import type { Scenario } from "../types";
import type { TeamDraft, TeamValidation } from "../services/teamContracts";
import type { TeamScenarioService } from "../services/teamScenarios";
import { matchesValidation } from "../services/scenarioComposer";
import { TeamApiError } from "../services/teamClient";
import {
  loadScenarioSnapshot, localScenarioSnapshot, selectPeriod,
  type DashboardDraft, type ScenarioSnapshot,
} from "../services/scenarioDashboard";
import { Icon } from "./Icon";
import { ScenarioActivityChart } from "./ScenarioActivityChart";
import { presetRange } from "../services/scenarioDates";
import { ScenarioDateRange } from "./ScenarioDateRange";
import "./ScenarioDashboard.css";

interface Props {
  service?: TeamScenarioService;
  localScenarios: Scenario[];
  vi: boolean;
  onNotify: (message: string) => void;
}

type Checked = { draft: TeamDraft; report: TeamValidation };

function ReadyList({ items, service, vi, onPublished, onInvalid, onBusy }: {
  items: DashboardDraft[];
  service: TeamScenarioService;
  vi: boolean;
  onPublished: (item: DashboardDraft, at: number) => void;
  onInvalid: (item: DashboardDraft, message: string) => void;
  onBusy: (value: boolean) => void;
}) {
  const [limit, setLimit] = useState(5);
  const [descriptions, setDescriptions] = useState<Record<string, string | null>>({});
  const [busy, setBusy] = useState("");
  const [warning, setWarning] = useState<Checked>();
  const [error, setError] = useState("");
  const mounted = useRef(false);
  const locked = useRef(false);
  const visible = useMemo(() => items.slice(0, limit), [items, limit]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // The list endpoint omits descriptions. Fetch details only for visible, validated drafts.
  useEffect(() => {
    let cancelled = false;
    const missing = visible.filter(item => item.description === undefined && !(item.id in descriptions));
    if (!missing.length) return;
    void Promise.all(missing.map(async item => {
      const detail = await service.detail(item.id).catch(() => null);
      return [item.id, detail?.description ?? null] as const;
    })).then(entries => {
      if (!cancelled) setDescriptions(current => ({ ...current, ...Object.fromEntries(entries) }));
    });
    return () => { cancelled = true; };
  }, [visible, service, descriptions]);

  async function publish(item: DashboardDraft, confirmed?: Checked) {
    if (locked.current) return;
    locked.current = true;
    onBusy(true);
    const { id } = item;
    setBusy(id);
    setWarning(undefined);
    setError("");
    const changed = vi ? "Bản nháp đã thay đổi. Hãy kiểm tra lại trong Quản lý kịch bản."
      : "The draft changed. Check it again in Scenario Management.";
    try {
      const draft = confirmed?.draft ?? await service.draft(id);
      if (!mounted.current) return;
      if (draft.scenarioId !== id || !draft.lastValidationReportId) return onInvalid(item, changed);
      const report = confirmed?.report ?? await service.validate(id);
      if (!mounted.current) return;
      if (!report.isValid || report.duplicateOfVersionNumber != null) {
        return onInvalid(item, report.duplicateOfVersionNumber != null
          ? (vi ? "Bản nháp trùng với phiên bản đã có." : "This draft matches an existing version.")
          : (vi ? "Bản nháp chưa đạt kiểm tra." : "This draft did not pass validation."));
      }
      if (item.hash && item.hash !== report.contentHash) return onInvalid(item, changed);
      if (!confirmed && report.warnings.length) {
        setWarning({ draft, report });
        return;
      }
      // The server publishes the current draft. Check the saved revision again after any warning prompt.
      const current = await service.draft(id);
      if (!mounted.current) return;
      if (!matchesValidation(draft, current, report)) return onInvalid(item, changed);
      const version = await service.publish(id, undefined, report.id);
      if (mounted.current) onPublished(item, Date.parse(version.summary.publishedAt));
    } catch (cause) {
      if (!mounted.current) return;
      if (cause instanceof TeamApiError && [404, 409, 412, 422].includes(cause.status)) {
        onInvalid(item, changed);
      } else {
        setError(vi ? "Không thể xuất bản. Hãy tải lại và thử lại." : "Could not publish. Refresh and try again.");
      }
    } finally {
      locked.current = false;
      if (mounted.current) {
        setBusy("");
        onBusy(false);
      }
    }
  }

  return <>
    {error && <p className="sd-notice" role="alert">{error}</p>}
    <ul className="sd-list">
      {visible.map(item => {
        const description = item.description ?? descriptions[item.id];
        const pending = warning?.draft.scenarioId === item.id ? warning : undefined;
        return <li key={item.id}>
          <div className="sd-row">
            <div>
              <h3>{item.name}</h3>
              {description && <p title={description}>{description}</p>}
            </div>
            {!pending && <button type="button" className="sd-publish" disabled={!!busy || !!warning}
              onClick={() => void publish(item)}>
              {busy === item.id ? (vi ? "Đang xử lý…" : "Publishing…") : (vi ? "Xuất bản" : "Publish")}
            </button>}
          </div>
          {pending && <div className="sd-warning" role="alert">
            {pending.report.warnings.map(({ message }, i) => <p key={i}>{message}</p>)}
            <button type="button" className="sd-more" onClick={() => setWarning(undefined)}>{vi ? "Hủy" : "Cancel"}</button>
            <button type="button" className="sd-publish" onClick={() => void publish(item, pending)}>
              {vi ? "Vẫn xuất bản" : "Publish anyway"}
            </button>
          </div>}
        </li>;
      })}
    </ul>
    {limit < items.length && <button type="button" className="sd-more" onClick={() => setLimit(limit + 5)}>
      {vi ? "Xem thêm" : "Show more"}
    </button>}
  </>;
}

export function ScenarioDashboard({ service, localScenarios, vi, onNotify }: Props) {
  const [range, setRange] = useState(() => presetRange("today"));
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<ScenarioSnapshot>();
  const [failed, setFailed] = useState(false);
  const [publishing, setPublishing] = useState(false);

  useEffect(() => {
    if (!service) return;
    const controller = new AbortController();
    const { signal } = controller;
    // Avoid issuing duplicate reads during a development StrictMode remount.
    const start = window.setTimeout(() => {
      void loadScenarioSnapshot(service, signal)
        .then(result => { if (!signal.aborted) setData(result); })
        .catch(() => { if (!signal.aborted) setFailed(true); });
    }, 0);
    return () => { window.clearTimeout(start); controller.abort(); };
  }, [service, revision]);

  const snapshot = useMemo(() => service ? data : localScenarioSnapshot(localScenarios), [service, data, localScenarios]);
  const period = useMemo(() => snapshot && selectPeriod(snapshot, range.from, range.to), [snapshot, range]);
  const loading = !snapshot && !failed;
  function refresh() {
    if (publishing) return;
    if (range.preset !== "custom") setRange(presetRange(range.preset));
    setData(undefined);
    setFailed(false);
    setRevision(current => current + 1);
  }
  const published = vi ? "Đã xuất bản" : "Published";
  const draft = vi ? "Bản nháp" : "Draft";
  const ready = vi ? "Sẵn sàng xuất bản" : "Ready to Publish";
  const reload = vi ? "Tải lại" : "Refresh";
  function onPublished(item: DashboardDraft, at: number) {
    setData(current => current && ({
      ...current, published: new Map(current.published).set(item.id, at),
      drafts: current.drafts.filter(d => d.id !== item.id),
    }));
    onNotify(vi ? "Đã xuất bản kịch bản." : "Scenario published.");
  }
  function onInvalid(item: DashboardDraft, message: string) {
    setData(current => current && ({
      ...current, drafts: current.drafts.map(d => d.id === item.id ? { ...d, ready: false } : d),
    }));
    onNotify(message);
  }

  return <section className="scenario-dashboard" aria-labelledby="sd-title" aria-busy={loading}>
    <h1 id="sd-title">{vi ? "Bảng điều khiển" : "Dashboard"}</h1>
    <div className="sd-toolbar" inert={publishing}>
      <ScenarioDateRange value={range} onChange={setRange} vi={vi} />
      {service && <button className="sd-refresh" type="button" disabled={loading} aria-label={reload} title={reload} onClick={refresh}>
        <Icon name="refresh" size={16} />
      </button>}
    </div>
    {loading && <p role="status" className="sd-status">{vi ? "Đang tải kịch bản…" : "Loading scenarios…"}</p>}
    {(failed || snapshot?.incomplete) && <div className="sd-notice" role="alert">
      {failed ? (vi ? "Không thể tải kịch bản." : "Could not load scenarios.")
        : (vi ? "Thiếu dữ liệu của một số bản nháp." : "Some drafts could not be loaded.")}
      <button className="sd-more" type="button" onClick={refresh}>{vi ? "Thử lại" : "Retry"}</button>
    </div>}
    {period && <>
      <div className="sd-counts" aria-live="polite">
        <div className="sd-card sd-stat sd-published">
          <div><h2>{published}</h2><strong>{String(period.published.length).padStart(2, "0")}</strong></div>
          <span><Icon name="circle-check" size={23} /></span>
        </div>
        <div className="sd-card sd-stat sd-draft">
          <div><h2>{draft}</h2><strong>{String(period.drafts.length).padStart(2, "0")}</strong></div>
          <span><Icon name="pencil" size={22} /></span>
        </div>
      </div>
      <div className="sd-panels">
        <section className="sd-card sd-chart">
          <div className="sd-panel-header">
            <h2>{vi ? "Số kịch bản theo thời gian" : "Scenarios over time"}</h2>
            <div className="sd-legend"><span>{published}</span><span>{draft}</span></div>
          </div>
          <div className="sd-plot">
            <ScenarioActivityChart range={range} published={period.published} drafts={period.drafts} vi={vi} />
            {!period.published.length && !period.drafts.length && <p className="sd-chart-empty">
              {vi ? "Chưa có hoạt động trong khoảng này." : "No activity in this period."}
            </p>}
          </div>
        </section>
        <section className="sd-card sd-ready" aria-labelledby="sd-ready-title">
          <div className="sd-panel-header">
            <h2 id="sd-ready-title">{ready}</h2><span className="sd-badge">{period.ready.length}</span>
          </div>
          {service && period.ready.length
            ? <ReadyList key={range.from + range.to} items={period.ready} service={service} vi={vi}
              onPublished={onPublished} onInvalid={onInvalid} onBusy={setPublishing} />
            : <div className="sd-empty">
              <Icon name="scenarios" size={30} />
              <p>{vi ? "Chưa có bản nháp nào sẵn sàng xuất bản trong khoảng này."
                : "No drafts are ready to publish in this period."}</p>
            </div>}
        </section>
      </div>
    </>}
  </section>;
}
