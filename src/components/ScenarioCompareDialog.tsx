import { useEffect, useState } from "react";
import { useLocale } from "../localeContext";
import { useModalDialog } from "../hooks/useModalDialog";
import { useAsyncAction } from "../hooks/useAsyncAction";
import type { TeamScenarioService } from "../services/teamScenarios";
import type { TeamReadyVersion, TeamDiff } from "../services/teamContracts";
import { similarityApi } from "../services/teamSimilarity";
import { Icon } from "./Icon";

export function ScenarioCompareDialog({ service, close }: { service: TeamScenarioService; close: () => void }) {
  const { locale } = useLocale();
  const t = (en: string, vi: string) => locale === "vi" ? vi : en;
  const dialog = useModalDialog(true, "select");
  const [versions, setVersions] = useState<TeamReadyVersion[] | null>(null);
  const [ids, setIds] = useState(["", ""]);
  const [error, setError] = useState("");
  const [result, setResult] = useState<TeamDiff | number | null>(null);
  const actions = useAsyncAction();
  useEffect(() => {
    let active = true;
    async function load() {
      const rows: TeamReadyVersion[] = [];
      for (let page = 1; active; page++) {
        const data = await service.ready({ page, latestOnly: false });
        if (!data.items.length) break;
        rows.push(...data.items);
        if (page >= data.totalPages) break;
      }
      if (active) setVersions(rows);
    }
    void load().catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [service]);

  async function compare() {
    const [left, right] = ids.map(id => versions?.find(v => v.scenarioVersionId === id));
    if (!left || !right || left === right) return;
    setError(""); setResult(null);
    try {
      if (left.scenarioId === right.scenarioId) {
        setResult(await service.diff(left.scenarioId, left.versionNumber, right.versionNumber));
      } else {
        const { pairs } = await similarityApi(service.client).compare(ids, "gower", 0.25);
        const pair = pairs.find(p => ids.includes(p.leftVersionId) && ids.includes(p.rightVersionId));
        if (!pair) throw new Error(t("No comparison available.", "Chưa có kết quả so sánh."));
        setResult(pair.similarity);
      }
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }
  return <dialog ref={dialog} className="sc-dialog sc-compare" aria-labelledby="compare-heading" onCancel={close}>
    <div className="sc-dialog-head"><h2 id="compare-heading">{t("Compare scenarios", "So sánh kịch bản")}</h2>
      <button type="button" aria-label={t("Close", "Đóng")} onClick={close}><Icon name="close" /></button>
    </div>
    {!versions && !error && <p role="status">{t("Loading…", "Đang tải…")}</p>}
    {versions && versions.length < 2 && <p>{t("Publish at least two versions to compare.", "Cần ít nhất hai phiên bản đã xuất bản để so sánh.")}</p>}
    {versions && versions.length >= 2 && <>
      {ids.map((id, i) => <label key={i}>{t("Scenario", "Kịch bản")} {i ? "B" : "A"}
        <select value={id} disabled={actions.pending} onChange={e => {
          setIds(ids.map((old, index) => i === index ? e.target.value : old)); setResult(null); setError("");
        }}>
          <option value="">{t("Choose a Ready version", "Chọn phiên bản sẵn sàng")}</option>
          {versions.map(v => <option value={v.scenarioVersionId} key={v.scenarioVersionId} disabled={v.scenarioVersionId === ids[1-i]}>
            {v.scenarioName} · v{v.versionNumber} · {v.scenarioCode}
          </option>)}
        </select>
      </label>)}
      <button className="btn btn-primary" disabled={!ids.every(Boolean) || actions.pending}
        onClick={() => void actions.run("compare", compare)}>{t("Compare", "So sánh")}</button>
    </>}
    {error && <p className="team-error" role="alert">{error}</p>}
    {typeof result === "number" && <p className="team-message team-success" role="status">{t("Similarity", "Độ tương đồng")} {(result * 100).toFixed(1)}%</p>}
    {result && typeof result === "object" && <div className="sc-changes">
      {!result.changes.length && <p>{t("No differences", "Không có khác biệt")}</p>}
      {result.changes.map((item, i) => <div key={i}><b>{item.path}</b><span>{JSON.stringify(item.before) ?? "—"} → {JSON.stringify(item.after) ?? "—"}</span></div>)}
    </div>}
  </dialog>;
}
