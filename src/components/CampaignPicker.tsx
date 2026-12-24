import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { mapLabel } from "../data/mapNames";
import { useLocale } from "../localeContext";
import { useAsyncAction } from "../hooks/useAsyncAction";
import { useModalDialog } from "../hooks/useModalDialog";
import { demoScenarios, type DemoScenario } from "../services/campaignDemo";
import type { TeamApiClient } from "../services/teamContracts";
import { operationsApi } from "../services/teamOperations";
import { CampaignScenarioPreview, ReadyScenarioPreview } from "./CampaignScenarioPreview";
import { Icon } from "./Icon";
import "./CampaignPicker.css";

export function CampaignPager({ label, index, pages, onSelect }: {
  label: string;
  index: number;
  pages: number;
  onSelect: (index: number) => void;
}) {
  const vi = useLocale().locale === "vi";
  if (pages < 2) return null;
  return <nav className="cm-pager" aria-label={label}>
    <button type="button" className="btn btn-light" aria-label={vi ? "Trang trước" : "Previous page"}
      disabled={index === 0} onClick={() => onSelect(index - 1)}><Icon name="arrow-right" size={15} /></button>
    <span aria-live="polite">{index + 1} / {pages}</span>
    <button type="button" className="btn btn-light" aria-label={vi ? "Trang sau" : "Next page"}
      disabled={index + 1 === pages} onClick={() => onSelect(index + 1)}><Icon name="arrow-right" size={15} /></button>
  </nav>;
}

const perPage = 3;
const minimumScenarios = 3;
const maximumScenarios = 100;

type Option = {
  id: string;
  name: string;
  description: string;
  map: string;
  publishedAt: string;
  demo?: DemoScenario;
};
const samples: Option[] = demoScenarios.map(demo => ({
  id: demo.id, name: demo.name, description: demo.description, map: "Town " + demo.town,
  publishedAt: demo.publishedAt, demo,
}));

function useCampaignOptions(client?: TeamApiClient) {
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ client: TeamApiClient; retry: number; options?: Option[] }>();
  useEffect(() => {
    if (!client) return;
    let current = true;
    const api = operationsApi(client);
    // The endpoint lists each scenario's latest READY version, newest first.
    // Collect all pages before applying the user's sort to the whole catalog.
    void Promise.resolve().then(async () => {
      const options = new Map<string, Option>();
      for (let page = 1; current; page++) {
        const data = await api.availableReady({ page, pageSize: 100 });
        for (const row of data.items) {
          if (!options.has(row.scenarioId)) options.set(row.scenarioId, {
            id: row.scenarioVersionId, name: row.scenarioName, map: mapLabel(row.mapName),
            description: `${row.scenarioCode} · v${row.versionNumber} · ${row.category.replaceAll("_", " ")}`,
            publishedAt: row.publishedAt,
          });
        }
        if (!data.items.length || page >= data.totalPages) break;
      }
      if (current) setResult({ client, retry, options: [...options.values()] });
    }).catch(() => { if (current) setResult({ client, retry }); });
    return () => { current = false; };
  }, [client, retry]);
  const ready = result?.client === client && result?.retry === retry;
  return {
    options: !client ? samples : ready ? result.options : undefined,
    loading: !!client && !ready,
    reload: () => setRetry(value => value + 1),
  };
}

export function CampaignPicker({ client, onClose, onCreate }: {
  client?: TeamApiClient;
  onClose: () => void;
  onCreate: (name: string, ids: string[], description?: string) => void | Promise<void>;
}) {
  const vi = useLocale().locale === "vi";
  const ref = useModalDialog(true, "#cm-name");
  const { options, loading, reload } = useCampaignOptions(client);
  const { pending, run } = useAsyncAction();
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("new");
  const [selected, setSelected] = useState<string[]>([]);
  const [page, setPage] = useState(0);
  const [preview, setPreview] = useState<Option | null>(null);
  const lastPreview = useRef<string | null>(null);

  useLayoutEffect(() => {
    if (!lastPreview.current) return;
    const control = preview ? ".campaign-preview-heading button" : "#cm-preview-" + lastPreview.current;
    ref.current?.querySelector<HTMLButtonElement>(control)?.focus();
  }, [preview, ref]);

  const query = search.trim().toLowerCase();
  const results = (options ?? []).filter(s => [s.name, s.description, s.map]
    .some(text => text.toLowerCase().includes(query))).sort((a, b) => {
      if (sort === "az") return a.name.localeCompare(b.name);
      if (sort === "za") return b.name.localeCompare(a.name);
      const age = Date.parse(a.publishedAt) - Date.parse(b.publishedAt);
      return sort === "new" ? -age : age;
    });
  const canCreate = !!options && !pending && name.trim().length >= 3 &&
    selected.length >= minimumScenarios && selected.length <= maximumScenarios;
  function toggle(id: string) {
    setSelected(previous => previous.includes(id) ? previous.filter(item => item !== id) : [...previous, id]);
  }
  function close() {
    if (pending) return;
    if (preview) setPreview(null);
    else onClose();
  }
  async function create() {
    setError("");
    try {
      await onCreate(name.trim(), selected, description.trim() || undefined);
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? cause.message
        : vi ? "Không tạo được chiến dịch. Vui lòng thử lại." : "Could not create the campaign. Please try again.");
    }
  }

  return <dialog ref={ref} className={"cm-picker" + (preview ? " cm-preview" : "")} aria-labelledby="cm-picker-title"
    onCancel={event => { event.preventDefault(); close(); }}>
    <div className="cm-row">
      <h2 id="cm-picker-title">{preview ? (vi ? "Xem trước kịch bản" : "Scenario preview")
        : (vi ? "Tạo chiến dịch" : "Create campaign")}</h2>
      <button className="btn btn-light" aria-label={vi ? "Đóng" : "Close"} disabled={pending}
        onClick={close}><Icon name="close" size={18} /></button>
    </div>
    {preview && client ? <ReadyScenarioPreview client={client} versionId={preview.id} name={preview.name}
        map={preview.map} onBack={close} />
      : preview?.demo ? <CampaignScenarioPreview scenario={preview.demo} onBack={close} />
      : <form aria-busy={pending} onSubmit={event => { event.preventDefault(); if (canCreate) void run("create", create); }}>
        <label className="cm-field" htmlFor="cm-name">{vi ? "Tên chiến dịch" : "Campaign name"}
          <input id="cm-name" value={name} minLength={3} maxLength={120} required autoComplete="off" disabled={pending}
            placeholder={vi ? "Ít nhất 3 ký tự" : "At least 3 characters"} onChange={event => setName(event.target.value)} />
        </label>
        {client && <label className="cm-field">{vi ? "Mô tả" : "Description"}
          <input value={description} maxLength={2000} disabled={pending}
            placeholder={vi ? "Không bắt buộc" : "Optional"} onChange={event => setDescription(event.target.value)} />
        </label>}
        <fieldset disabled={pending}>
          <legend>{vi ? `Chọn ít nhất ${minimumScenarios} kịch bản` : `Select at least ${minimumScenarios} scenarios`}</legend>
          <div className="cm-filters">
            <label>
              <Icon name="search" size={17} />
              <input type="search" value={search} aria-label={vi ? "Tìm kịch bản" : "Search scenarios"}
                placeholder={vi ? "Tìm kịch bản" : "Search scenarios"}
                onChange={event => { setPage(0); setSearch(event.target.value); }} />
            </label>
            <select value={sort} aria-label={vi ? "Sắp xếp kịch bản" : "Sort scenarios"}
              onChange={event => { setPage(0); setSort(event.target.value); }}>
              <option value="new">{vi ? "Mới nhất" : "Newest"}</option>
              <option value="old">{vi ? "Cũ nhất" : "Oldest"}</option>
              <option value="az">A–Z</option>
              <option value="za">Z–A</option>
            </select>
          </div>
          {results.slice(page * perPage, (page + 1) * perPage).map(s =>
            <div className="cm-option" key={s.id}>
              <label>
                <input type="checkbox" checked={selected.includes(s.id)} onChange={() => toggle(s.id)} aria-label={s.name}
                  disabled={selected.length >= maximumScenarios && !selected.includes(s.id)} />
                <span>
                  <strong>{s.name}</strong><small>{s.map}</small>
                  <small>{s.description}</small>
                </span>
              </label>
              <button className="btn btn-light" id={"cm-preview-" + s.id} type="button"
                aria-label={(vi ? "Xem trước " : "Preview ") + s.name}
                onClick={() => { lastPreview.current = s.id; setPreview(s); }}>
                <Icon name="eye" size={16} /><span>{vi ? "Xem trước" : "Preview"}</span>
              </button>
            </div>)}
          {loading ? <p role="status">{vi ? "Đang tải kịch bản…" : "Loading scenarios…"}</p>
            : !options ? <div className="cm-row" role="alert">
              {vi ? "Không tải được danh sách kịch bản." : "Could not load scenarios."}
              <button className="btn btn-light" type="button" onClick={reload}>{vi ? "Thử lại" : "Try again"}</button>
            </div> : !results.length && <p role="status">{vi ? "Không tìm thấy kịch bản." : "No scenarios found."}</p>}
          {selected.length >= maximumScenarios && <p role="status">{vi
            ? "Đã chọn tối đa 100 kịch bản." : "You have selected the maximum of 100 scenarios."}</p>}
        </fieldset>
        {error && <p className="team-error" role="alert">{error}</p>}
        <div className="cm-row">
          <CampaignPager label={vi ? "Trang kịch bản" : "Scenario pages"} index={page}
            pages={Math.ceil(results.length / perPage)} onSelect={setPage} />
          <button type="submit" className="btn btn-primary" disabled={!canCreate}>
            {pending && <i className="button-spinner" aria-hidden="true" />}
            {vi ? "Tạo" : "Create"} ({selected.length})
          </button>
        </div>
      </form>}
  </dialog>;
}
