import { useLayoutEffect, useRef, useState } from "react";
import { useLocale } from "../localeContext";
import { useModalDialog } from "../hooks/useModalDialog";
import { demoScenarios, type DemoScenario } from "../services/campaignDemo";
import { CampaignScenarioPreview } from "./CampaignScenarioPreview";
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

export function CampaignPicker({ onClose, onCreate }: {
  onClose: () => void;
  onCreate: (name: string, ids: string[]) => void;
}) {
  const vi = useLocale().locale === "vi";
  const ref = useModalDialog(true, "#cm-name");
  const [name, setName] = useState("");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("new");
  const [selected, setSelected] = useState<string[]>([]);
  const [page, setPage] = useState(0);
  const [preview, setPreview] = useState<DemoScenario | null>(null);
  const lastPreview = useRef<string | null>(null);

  useLayoutEffect(() => {
    if (!lastPreview.current) return;
    const control = preview ? ".campaign-preview-heading button" : "#cm-preview-" + lastPreview.current;
    ref.current?.querySelector<HTMLButtonElement>(control)?.focus();
  }, [preview, ref]);

  const query = search.trim().toLowerCase();
  const results = demoScenarios.filter(s => [s.name, s.description, "Town " + s.town]
    .some(text => text.toLowerCase().includes(query))).sort((a, b) => {
      if (sort === "az") return a.name.localeCompare(b.name);
      if (sort === "za") return b.name.localeCompare(a.name);
      return sort === "new" ? b.publishedAt.localeCompare(a.publishedAt) : a.publishedAt.localeCompare(b.publishedAt);
    });
  const canCreate = name.trim().length >= 3 && selected.length >= minimumScenarios;
  function toggle(id: string) {
    setSelected(previous => previous.includes(id) ? previous.filter(item => item !== id) : [...previous, id]);
  }

  return <dialog ref={ref} className={"cm-picker" + (preview ? " cm-preview" : "")} aria-labelledby="cm-picker-title"
    onCancel={event => { event.preventDefault(); if (preview) setPreview(null); else onClose(); }}>
    <div className="cm-row">
      <h2 id="cm-picker-title">{preview ? (vi ? "Xem trước kịch bản" : "Scenario preview")
        : (vi ? "Tạo chiến dịch" : "Create campaign")}</h2>
      <button className="btn btn-light" aria-label={vi ? "Đóng" : "Close"}
        onClick={() => preview ? setPreview(null) : onClose()}><Icon name="close" size={18} /></button>
    </div>
    {preview ? <CampaignScenarioPreview scenario={preview} onBack={() => setPreview(null)} />
      : <form onSubmit={event => { event.preventDefault(); if (canCreate) onCreate(name.trim(), selected); }}>
        <label className="cm-field" htmlFor="cm-name">{vi ? "Tên chiến dịch" : "Campaign name"}
          <input id="cm-name" value={name} minLength={3} maxLength={120} required autoComplete="off"
            placeholder={vi ? "Ít nhất 3 ký tự" : "At least 3 characters"} onChange={event => setName(event.target.value)} />
        </label>
        <fieldset>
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
                <input type="checkbox" checked={selected.includes(s.id)} onChange={() => toggle(s.id)} aria-label={s.name} />
                <span>
                  <strong>{s.name}</strong><small>Town {s.town}</small>
                  <small>{s.description}</small>
                </span>
              </label>
              <button className="btn btn-light" id={"cm-preview-" + s.id} type="button"
                aria-label={(vi ? "Xem trước " : "Preview ") + s.name}
                onClick={() => { lastPreview.current = s.id; setPreview(s); }}>
                <Icon name="eye" size={16} /><span>{vi ? "Xem trước" : "Preview"}</span>
              </button>
            </div>)}
          {!results.length && <p role="status">{vi ? "Không tìm thấy kịch bản." : "No scenarios found."}</p>}
        </fieldset>
        <div className="cm-row">
          <CampaignPager label={vi ? "Trang kịch bản" : "Scenario pages"} index={page}
            pages={Math.ceil(results.length / perPage)} onSelect={setPage} />
          <button type="submit" className="btn btn-primary" disabled={!canCreate}>
            {vi ? "Tạo" : "Create"} ({selected.length})
          </button>
        </div>
      </form>}
  </dialog>;
}
