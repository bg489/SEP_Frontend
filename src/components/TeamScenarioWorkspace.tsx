import { useEffect, useState } from "react";
import { useLocale } from "../localeContext";
import { mapLabel } from "../data/mapNames";
import type { AppPage } from "../types";
import type { TeamCatalog, TeamMap, TeamPage, TeamScenarioRow, TeamScenarioTemplate } from "../services/teamContracts";
import type { TeamScenarioService } from "../services/teamScenarios";
import { Icon } from "./Icon";
import { ScenarioImportDialog } from "./ScenarioImportDialog";
import { ScenarioCompareDialog } from "./ScenarioCompareDialog";
import { ScenarioEditor } from "./ScenarioEditor";
import "./TeamScenarioWorkspace.css";

type Props = {
  service: TeamScenarioService;
  admin?: boolean;
  page?: AppPage;
  initialScenarioId?: string;
  onChanged?: () => void | Promise<void>;
  onNotify?: (message: string) => void;
};
type Editor = { id?: string };
type Tool = "import" | "compare" | null;

function visiblePages(page: number, total: number) {
  if (total <= 7) return Array.from({ length: total }, (_, index) => index + 1);
  const from = Math.max(2, Math.min(page - 1, total - 4));
  const to = Math.min(total - 1, Math.max(page + 1, 5));
  return [1, ...(from > 2 ? ["start"] : []),
    ...Array.from({ length: to - from + 1 }, (_, index) => from + index),
    ...(to < total - 1 ? ["end"] : []), total];
}

export function TeamScenarioWorkspace({ service, admin, page: route, initialScenarioId, onChanged, onNotify }: Props) {
  const { locale } = useLocale();
  const t = (en: string, vi: string) => locale === "vi" ? vi : en;
  const [editor, setEditor] = useState<Editor | null>(() => initialScenarioId ? { id: initialScenarioId } : route === "scenario-editor" ? {} : null);
  const [tool, setTool] = useState<Tool>(() => route === "import" || route === "compare" ? route : null);
  const [maps, setMaps] = useState<TeamMap[]>([]);
  const [catalog, setCatalog] = useState<TeamCatalog | null>(null);
  const [templates, setTemplates] = useState<TeamScenarioTemplate[] | null>(null);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [repository, setRepository] = useState<TeamPage<TeamScenarioRow> | null>(null);
  const [listError, setListError] = useState("");
  const [loading, setLoading] = useState(true);
  const [referencesLoaded, setReferencesLoaded] = useState(false);
  const [referenceError, setReferenceError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [sampleError, setSampleError] = useState("");
  const [descriptions, setDescriptions] = useState(() => new Map<string, string>());
  const totalPages = Math.max(1, repository?.totalPages ?? 1);

  useEffect(() => {
    let disposed = false;
    void Promise.allSettled([service.maps(), service.catalog()]).then(([towns, info]) => {
      if (disposed) return;
      if (towns.status === "fulfilled") setMaps(towns.value);
      if (info.status === "fulfilled") setCatalog(info.value);
      setReferencesLoaded(true);
      setReferenceError(towns.status === "rejected" || !towns.value.length || info.status === "rejected");
    });
    return () => { disposed = true; };
  }, [service, retry]);

  useEffect(() => {
    if (import.meta.env.VITE_SCENARIO_TEMPLATES !== "true" || !editor || editor.id || templates) return;
    let alive = true;
    void service.templates().then(items => { if (alive) { setTemplates(items); setSampleError(""); } })
      .catch(cause => { if (alive) setSampleError(cause.message); });
    return () => { alive = false; };
  }, [service, editor, templates, retry]);

  useEffect(() => {
    if (editor) return;
    let disposed = false;
    const timer = window.setTimeout(() => {
      service.search({
        q: query.trim(), status: "ACTIVE", page, pageSize: 12,
        hasDraft: status === "DRAFT" ? true : status === "READY" ? false : undefined,
      }).then(result => {
        if (disposed) return;
        if (page > Math.max(1, result.totalPages)) setPage(Math.max(1, result.totalPages));
        // HasDraft=false also includes empty profiles and deprecated versions.
        setRepository(status === "READY" ? { ...result, items: result.items.filter(row =>
          !row.hasDraft && row.latestVersionStatus === "READY") } : result);
        setListError("");
      }).catch(cause => {
        if (!disposed) { setRepository(null); setListError(cause.message); }
      }).finally(() => { if (!disposed) setLoading(false); });
    }, 200);
    return () => { disposed = true; window.clearTimeout(timer); };
  }, [service, query, status, page, revision, editor]);

  function closeTool() { setTool(null); }
  function resetFilter(value: string) {
    setStatus(value); setPage(1); setQuery(""); setLoading(true);
  }
  function open(value: Editor) {
    setEditor(value); closeTool();
    window.scrollTo?.(0, 0);
  }
  const retryButton = <button className="btn btn-light" onClick={() => {
    setSampleError(""); setRetry(n => n + 1);
  }}>{t("Retry", "Thử lại")}</button>;
  return <div className="team-scenario-workspace">
    {referenceError && <div role="alert" className="team-message team-error">
      {t("Some map or weather options could not be loaded.", "Chưa tải được một số bản đồ hoặc mẫu thời tiết.")}{retryButton}
    </div>}
    {editor && !editor.id && sampleError && <div role="alert" className="team-message team-error">{sampleError}{retryButton}</div>}
    {editor && !referencesLoaded && !editor.id ? <p role="status">{t("Loading maps…", "Đang tải bản đồ…")}</p> : editor ? <ScenarioEditor service={service} maps={maps} catalog={catalog}
      id={editor.id} templates={templates}
      admin={admin} onChanged={onChanged} onNotify={onNotify}
      onBack={(published, item) => {
        if (item) setDescriptions(prev => new Map(prev).set(item.id, item.description ?? ""));
        if (published) resetFilter("READY");
        setLoading(true); setEditor(null); window.scrollTo?.(0, 0);
      }} /> : <>
      <header className="sc-top">
        <h1>{t("Scenario Management", "Quản lý kịch bản")}</h1>
        <div className="sc-actions" hidden>
          <button className="btn btn-light" onClick={() => setTool("import")}>
            <Icon name="upload" size={16} />{t("Import", "Nhập tệp")}
          </button>
          <button className="btn btn-light" onClick={() => setTool("compare")}>
            <Icon name="priority" size={16} />{t("Compare", "So sánh")}
          </button>
        </div>
      </header>
      <section className="team-repository" aria-label={t("Scenario library", "Thư viện kịch bản")}>
        <div className="team-scenario-toolbar">
          <button className="btn btn-primary team-create-scenario" disabled={!referencesLoaded} onClick={() => open({})}>
            <Icon name="plus" size={17} />{t("Create Scenario", "Tạo kịch bản")}
          </button>
          <label className="team-scenario-search">
            <Icon name="search" size={17} />
            <input type="search" aria-label={t("Search", "Tìm kiếm")} maxLength={100}
              value={query} onChange={event => { setQuery(event.target.value); setPage(1); setLoading(true); }}
              placeholder={t("Search by name", "Tìm theo tên")} />
          </label>
          <select aria-label={t("Status", "Trạng thái")} className="team-scenario-status-filter"
            value={status} onChange={event => { setStatus(event.target.value); setPage(1); setLoading(true); }}>
            <option value="">{t("All statuses", "Mọi trạng thái")}</option>
            <option value="READY">{t("Ready", "Sẵn sàng")}</option>
            <option value="DRAFT">{t("Draft", "Bản nháp")}</option>
          </select>
        </div>
        {listError && <div className="team-message team-error" role="alert">{listError}
          <button className="btn btn-light" onClick={() => { setLoading(true); setRevision(n => n+1); }}>{t("Retry", "Thử lại")}</button>
        </div>}
        <div className="team-scenario-cards" aria-busy={loading}>
          {loading && <p role="status">{t("Loading scenarios…", "Đang tải kịch bản…")}</p>}
          {!loading && !listError && !repository?.items.length && <p>{t("No scenarios match these filters.", "Không có kịch bản phù hợp bộ lọc.")}</p>}
          {!loading && repository?.items.map(item => {
            const ready = !item.hasDraft && item.latestVersionStatus === "READY";
            const title = item.hasDraft ? t("Draft", "Bản nháp") : ready ? t("Ready", "Sẵn sàng") : t("Unpublished", "Chưa xuất bản");
            const description = item.description?.trim() || descriptions.get(item.id);
            return <button key={item.id} className="team-scenario-card" onClick={() => open({ id: item.id })}>
              <span className="team-scenario-card-top"><b>{item.name}</b>
                <span className={`team-scenario-state ${ready ? "is-ready" : item.hasDraft ? "is-draft" : ""}`}>{title}</span>
              </span>
              <span className="team-scenario-description">{description || [mapLabel(item.mapName), item.category?.replaceAll("_", " "), item.weatherPreset].filter(Boolean).join(" · ") || t("No description", "Chưa có mô tả")}</span>
            </button>;
          })}
        </div>
        {repository && totalPages > 1 && <nav className="team-scenario-pagination" aria-label={t("Scenario pages", "Các trang kịch bản")}>
          <button className="btn btn-light" disabled={loading || page <= 1} onClick={() => { setLoading(true); setPage(page-1); }}>{t("Previous", "Trước")}</button>
          {visiblePages(page, totalPages).map(n => typeof n === "number" ?
            <button className="btn btn-light" key={n} aria-label={t(`Go to page ${n}`, `Đến trang ${n}`)} aria-current={n === page ? "page" : undefined}
              disabled={loading} onClick={() => { if (page !== n) { setLoading(true); setPage(n); } }}>{n}</button> : <span key={n}>…</span>)}
          <button className="btn btn-light" disabled={loading || page >= totalPages} onClick={() => { setLoading(true); setPage(page+1); }}>{t("Next", "Sau")}</button>
        </nav>}
      </section>
      {tool === "import" && <ScenarioImportDialog service={service} catalog={catalog} onClose={closeTool}
        onImported={result => { open({ id: result.scenario.id }); void onChanged?.(); }} />}
      {tool === "compare" && <ScenarioCompareDialog service={service} close={closeTool} />}
    </>}
  </div>;
}
