import { useRef, useState, type FormEvent } from "react";
import { useLocale } from "../localeContext";
import { useAsyncAction } from "../hooks/useAsyncAction";
import { useModalDialog } from "../hooks/useModalDialog";
import { importFailure, type ImportField, type ImportFailure } from "../services/teamScenarioImportError";
import type { TeamScenarioService } from "../services/teamScenarios";
import type { TeamCatalog, TeamImportResult } from "../services/teamContracts";

export function ScenarioImportDialog({ service, catalog, onClose, onImported }: {
  service: TeamScenarioService;
  catalog: TeamCatalog | null;
  onClose: () => void;
  onImported: (item: TeamImportResult) => void;
}) {
  const { locale } = useLocale();
  const t = (en: string, vi: string) => locale === "vi" ? vi : en;
  const actions = useAsyncAction();
  const busy = actions.pending;
  const importDialogRef = useModalDialog(true, 'input[type="file"]');
  const [importError, setImportError] = useState<ImportFailure | null>(null);
  const [importFormat, setImportFormat] = useState("");
  const importAttempt = useRef(0);

  async function importScenario(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const data = new FormData(event.currentTarget); const file = data.get("file");
    if (!(file instanceof File) || !file.name) return;
    await actions.run("import", async () => {
      const attempt = ++importAttempt.current;
      setImportError(null);
      if (!importFormat && !/\.(json|ya?ml|xosc|osc)$/i.test(file.name)) {
        const message = t("Choose JSON, YAML or OpenSCENARIO when the file has no recognized extension.", "Chọn định dạng JSON, YAML hoặc OpenSCENARIO khi tệp không có đuôi được nhận diện.");
        setImportError({ summary: "", fields: { format: [{ message }] }, otherIssues: [] });
        return;
      }
      let result: TeamImportResult;
      try {
        const name = String(data.get("name") ?? "").trim();
        const category = String(data.get("category") ?? "");
        const format = importFormat === "json" || importFormat === "yaml" || importFormat === "openscenario" ? importFormat : undefined;
        result = await service.importFile(file, name || undefined, category || undefined, format);
      } catch (cause) {
        if (attempt === importAttempt.current) setImportError(importFailure(cause));
        return;
      }
      if (attempt !== importAttempt.current) return;
      onImported(result);
    });
  }
  function clearImportError() {
    importAttempt.current += 1;
    setImportError(null);
  }
  function importFieldProps(field: ImportField) {
    const invalid = Boolean(importError?.fields[field]?.length);
    return { "aria-invalid": invalid || undefined, "aria-describedby": invalid ? `scenario-import-${field}-errors` : undefined };
  }
  function importFieldErrors(field: ImportField) {
    const issues = importError?.fields[field];
    if (!issues?.length) return null;
    return <ul className="team-import-issues team-error-text" id={`scenario-import-${field}-errors`}>
      {issues.map(({ path, message }, index) => <li key={index}>{path && <><code>{path}</code> · </>}{message}</li>)}
    </ul>;
  }
  return <dialog ref={importDialogRef} className="modal-backdrop create-dialog-backdrop" aria-labelledby="import-scenario-title" onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}><form className="modal" aria-busy={busy} onChange={clearImportError} onSubmit={event => void importScenario(event)}>
      <div className="modal-head"><div><h2 id="import-scenario-title">{t("Import scenario", "Nhập kịch bản")}</h2><p>JSON / YAML / OpenSCENARIO</p></div><button type="button" aria-label={t("Close", "Đóng")} disabled={busy} onClick={() => onClose()}>×</button></div>
      <div>
        <label>{t("Format", "Định dạng")}<select value={importFormat} disabled={busy} {...importFieldProps("format")} onChange={event => setImportFormat(event.target.value)}><option value="">{t("Detect from file extension", "Nhận diện theo đuôi tệp")}</option><option value="json">JSON</option><option value="yaml">YAML</option><option value="openscenario">OpenSCENARIO (.xosc / .osc)</option></select></label>
        {importFieldErrors("format")}
      </div>
      <div>
        <label>{t("Scenario file", "Tệp kịch bản")}<input type="file" name="file" accept={importFormat ? undefined : ".json,.yaml,.yml,.xosc,.osc"} required disabled={busy} {...importFieldProps("file")} /></label>
        {importFieldErrors("file")}
      </div>
      <div>
        <label>{t("Optional scenario name", "Tên kịch bản tùy chọn")}<input name="name" maxLength={120} disabled={busy} {...importFieldProps("name")} /></label>
        {importFieldErrors("name")}
      </div>
      <div>
        <label>{t("Optional category override", "Ghi đè phân loại tùy chọn")}<select name="category" disabled={busy} {...importFieldProps("category")}><option value="">{t("Use metadata.category from file", "Dùng metadata.category trong tệp")}</option>{catalog?.categories.map(item => <option key={item}>{item}</option>)}</select></label>
        {importFieldErrors("category")}
      </div>
      {importError && <div className="team-message team-error" role="alert">
        <b>{t("Import needs attention", "Cần kiểm tra tệp nhập")}</b>
        {importError.summary && <span>{importError.summary}</span>}
        {importError.otherIssues.map(({ path, message }, index) => <span key={index}>{path && <><code>{path}</code> · </>}{message}</span>)}
        {importError.importRecordId && <small>{t("Import record ID", "Mã lần nhập")}: <code>{importError.importRecordId}</code></small>}
        {importError.traceId && <small>{t("Request trace ID", "Mã tra cứu yêu cầu")}: <code>{importError.traceId}</code></small>}
      </div>}
      <div className="modal-actions"><button type="button" className="btn btn-light" disabled={busy} onClick={() => onClose()}>{t("Cancel", "Hủy")}</button><button className="btn btn-primary" disabled={busy}>{busy && <i className="button-spinner" />}{t("Import draft", "Nhập bản nháp")}</button></div>
    </form></dialog>;
}
