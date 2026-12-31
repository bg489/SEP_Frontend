import { useCallback, useEffect, useState } from "react";
import { useLocale } from "../localeContext";
import { mapLabel } from "../data/mapNames";
import { useActionDialog } from "../hooks/useActionDialog";
import { useAsyncAction } from "../hooks/useAsyncAction";
import type { TeamScenarioService } from "../services/teamScenarios";
import { teamNumber, teamObject, teamString, type TeamDraft, type TeamMap, type TeamObject,
  type TeamScenarioDetail, type TeamScenarioTemplate, type TeamValidation } from "../services/teamContracts";
import { TeamApiError } from "../services/teamClient";
import { completeScenario, initialTown, matchesValidation, newScenarioContent, sameScenario } from "../services/scenarioComposer";
import { normalizeScenarioOracle } from "../services/teamScenarioOracle";
import { useScenarioOracle } from "../hooks/useScenarioOracle";
import { scenarioRouteIssue } from "../services/scenarioRoutes";
import { previewEgoBrakeAt } from "../services/scenarioPlayback";
import type { PlaybackRisk } from "../services/scenarioPreviewRisk";
import { scenarioNpcCounts } from "../services/scenarioNpcCounts";
import { scenarioTemplatePreview } from "../services/scenarioTemplatePreview";
import { scenarioTimeHasError } from "../services/teamScenarioTime";
import { ScenarioRouteCanvas } from "./ScenarioRouteCanvas";
import { ScenarioPickers } from "./ScenarioPickers";
import { TeamScenarioConditions } from "./TeamScenarioConditions";
import { Icon } from "./Icon";

interface Props {
  service: TeamScenarioService;
  admin?: boolean;
  maps: TeamMap[];
  id?: string;
  templates: TeamScenarioTemplate[] | null;
  onBack: (published: boolean, detail: TeamScenarioDetail | null) => void;
  onChanged?: () => void | Promise<void>;
  onNotify?: (message: string) => void;
}

function NpcSummary({ content, preview = false }: { content: TeamObject; preview?: boolean }) {
  const vi = useLocale().locale === "vi";
  const { explicit, vehicles, pedestrians, total } = scenarioNpcCounts(content);
  if (!preview && !total) return null;
  const traffic = [
    vehicles && (vi ? `${vehicles} xe` : `${vehicles} vehicle${vehicles === 1 ? "" : "s"}`),
    pedestrians && (vi ? `${pedestrians} người đi bộ` : `${pedestrians} pedestrian${pedestrians === 1 ? "" : "s"}`),
  ].filter(Boolean).join(", ");
  return <div className="sc-npc-summary" aria-live="polite">
    {preview && <b>{mapLabel(teamString(teamObject(content.map).name))}</b>}
    {preview && !content.route ? <span>{vi ? "Tạo từ mẫu để xem tuyến đường và NPC." : "Create the sample to see routes and NPCs."}</span>
    : <>
      <strong>{total} {vi || total === 1 ? "NPC" : "NPCs"}</strong>
      {traffic && <>
        <span>{vi ? `${explicit} NPC cấu hình riêng` : `${explicit} individually configured`}</span>
        <span>{vi ? `Giao thông nền · ${traffic} (vị trí ước tính)` : `Background traffic · ${traffic} (estimated positions)`}</span>
      </>}
    </>}
  </div>;
}

export function ScenarioEditor({ service, admin, maps, id, templates, onBack, onChanged, onNotify }: Props) {
  const oracle = useScenarioOracle(service.client, admin);
  const [violations, setViolations] = useState<PlaybackRisk[]>([]);
  const { locale } = useLocale();
  const vi = locale === "vi";
  const t = (en: string, vn: string) => vi ? vn : en;
  const actions = useAsyncAction();
  const { showDialog, dialog } = useActionDialog();
  const [detail, setDetail] = useState<TeamScenarioDetail | null>(null);
  const [draft, setDraft] = useState<TeamDraft | null>(null);
  const [editingVersion, setEditingVersion] = useState<number>();
  const [template, setTemplate] = useState<TeamScenarioTemplate>();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [editorContent, setContent] = useState<TeamObject | null>(() => {
    if (id) return null;
    const town = initialTown(maps);
    return newScenarioContent("", town, maps.find(m => m.mapName === town)?.spawnPointCount);
  });
  // Keep manual edits separate from the read-only preview and the server draft.
  const preview = template && !draft ? scenarioTemplatePreview(template) : null;
  const content = preview ? null : editorContent;
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  const [valid, setValid] = useState(true);
  const [speedValid, setSpeedValid] = useState(true);
  const [routeValid, setRouteValid] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const [loading, setLoading] = useState(!!id);
  const [revision, setRevision] = useState(0);
  const [actor, setActor] = useState("ego");
  const [report, setReport] = useState<TeamValidation | null>(null);
  const [ack, setAck] = useState(false);
  const [conflict, setConflict] = useState(false);
  const conditionsChanged = useCallback((valid: boolean) => {
    setValid(valid);
    if (!valid) { setReport(null); setAck(false); }
  }, []);

  useEffect(() => {
    if (!id) return;
    let active = true;
    void Promise.resolve().then(async () => {
      if (!active) return;
      const item = await service.detail(id);
      const current = item.hasDraft ? await service.draft(id) : null;
      if (!active) return;
      const body = current?.content ?? item.latestContent;
      if (!body && item.hasDraft) throw new Error("Missing draft content.");
      setDetail(item); setDraft(current); setContent(body ?? null);
      setName(item.name); setDescription(item.description ?? "");
    }).catch(e => { if (active) setError(e.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [service, id, revision]);

  const busy = loading || actions.pending;
  const editable = !detail || detail.hasDraft || editingVersion !== undefined;
  const profileName = (template?.title ?? name).trim();
  const nameValid = !!detail || (profileName.length >= 3 && profileName.length <= 120);
  const routeIssue = content ? scenarioRouteIssue(content, vi) : null;
  const invalidConditions = !valid || (content && scenarioTimeHasError(content));
  const blocked = Boolean(busy || oracle.loading || drawing || !routeValid || !speedValid || invalidConditions || routeIssue || !nameValid);
  const ready = !blocked && !dirty && !!draft && !!report?.isValid
    && report.id === draft.lastValidationReportId && report.scenarioId === draft.scenarioId
    && report.duplicateOfVersionNumber == null && (!report.warnings.length || ack);

  function edit(value: TeamObject) {
    setContent(value); setDirty(true); setReport(null); setError(""); setAck(false);
  }
  async function perform(key: string, task: () => Promise<void>) {
    if (busy) return;
    setError("");
    try { await actions.run(key, task); }
    catch (reason) {
      if (reason instanceof TeamApiError && (reason.status === 409 || reason.status === 412 || reason.status === 404)) {
        setReport(null);
        setConflict(true);
      }
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }
  const changed = async () => {
    try { await onChanged?.(); } catch { /* Refreshing a parent cannot undo a completed save. */ }
  };

  async function profile() {
    if (detail) return detail;
    const created = await service.createProfile(profileName, template ? "" : description.trim(), template?.category ?? "free_driving", template?.key);
    // Remember the id before the next request. A failed read can be retried without a second POST.
    setDetail(created);
    return created;
  }
  function chooseTemplate(key: string) {
    setTemplate(templates?.find(item => item.key === key));
    setError("");
    setConflict(false);
  }
  function requestSample() {
    const create = () => void perform("sample", openSample);
    if (detail || !dirty) return create();
    showDialog({
      title: t("Use this sample?", "Dùng kịch bản mẫu này?"),
      message: t("The sample will replace your manual settings.", "Cấu hình mẫu sẽ thay thế các thiết lập bạn đã chỉnh."),
      action: t("Use sample", "Dùng mẫu"),
      onConfirm: create,
    });
  }
  async function openSample() {
    if (!template || !nameValid) return;
    const item = await profile();
    const current = await service.draft(item.id);
    if (!current.content) throw new Error(t("Unable to load this sample.", "Không tải được kịch bản mẫu."));
    setDraft(current); setContent(current.content); setDirty(false); setActor("ego");
    await changed();
  }
  async function beginEdit() {
    if (!detail) return;
    // Keep edits to a published version local until Save & Validate. Back can
    // then discard them without creating or deleting a shared draft.
    if (detail.latestVersion?.status === "READY") {
      const version = detail.latestVersion.versionNumber;
      const published = detail.latestContent ?? (await service.version(detail.id, version)).content;
      if (!published) throw new Error(t("Unable to load this version.", "Không tải được phiên bản này."));
      setEditingVersion(version);
      setContent(structuredClone(published));
      setActor("ego");
      return;
    }
    const next = await service.createDraft(detail.id, detail.latestVersion?.versionNumber);
    const town = initialTown(maps);
    setDraft(next); setContent(next.content ?? detail.latestContent
      ?? newScenarioContent(detail.name, town, maps.find(m => m.mapName === town)?.spawnPointCount));
    setDetail({ ...detail, hasDraft: true });
    setActor("ego"); setReport(null); setDirty(false);
    await changed();
  }
  async function saveAndValidate() {
    if (!content || blocked) return;
    setReport(null); setAck(false);
    const item = await profile();
    const current = draft ?? (editingVersion !== undefined
      ? await service.createDraft(item.id, editingVersion)
      : await service.draft(item.id));
    if (!draft) setDraft(current);
    if (editingVersion !== undefined) {
      setDetail({ ...item, hasDraft: true });
      setEditingVersion(undefined);
    }
    // A blank profile gets a server-generated skeleton. Keep the server's source
    // and any future hidden fields, then overlay the actual choices on the canvas.
    let body = content;
    if (!id && !template) {
      const base = current.content ?? {};
      body = {
        ...base, ...content,
        metadata: { ...teamObject(base.metadata), ...teamObject(content.metadata), name: item.name,
          ...(description.trim() ? { description: description.trim() } : {}) },
        source: base.source ?? content.source,
      };
    }
    body = normalizeScenarioOracle(completeScenario(body, item.name, item.category), oracle.latest?.id);
    let saved = current;
    if (dirty || !draft || !sameScenario(body, current.content)) {
      saved = await service.saveDraft(item.id, body, current.rowVersion);
      setDraft(saved); setContent(saved.content ?? body); setDirty(false);
      await changed();
    }
    const validation = await service.validate(item.id);
    const checked = await service.draft(item.id);
    if (!matchesValidation(saved, checked, validation)) {
      setConflict(true);
      throw new Error(t("The draft changed during validation. Reopen it to check the latest changes.",
        "Bản nháp đã thay đổi trong lúc kiểm tra. Hãy mở lại để xem thay đổi mới nhất."));
    }
    setDraft(checked); setReport(validation); setConflict(false);
  }
  async function publish() {
    if (!detail || !draft || !report || !ready) return;
    // The publish endpoint uses the latest draft on the server.
    if (!matchesValidation(draft, await service.draft(detail.id), report)) {
      setReport(null);
      setConflict(true);
      throw new Error(t("The draft has changed. Reopen it and validate the latest changes.",
        "Bản nháp đã thay đổi. Hãy mở lại và kiểm tra phiên bản mới nhất."));
    }
    await service.publish(detail.id, undefined, report.id);
    await changed();
    onNotify?.(t("Scenario published.", "Đã xuất bản kịch bản."));
    onBack(true, detail);
  }
  function back() {
    const leave = () => onBack(false, detail);
    if (dirty || drawing || invalidConditions || (!detail && (name.trim() || description.trim()))) {
      return showDialog({
        title: t("Discard unsaved changes?", "Bỏ thay đổi chưa lưu?"),
        message: t("You’ll lose your latest edits if you return to the scenario list.",
          "Bạn sẽ mất các chỉnh sửa chưa lưu khi quay lại danh sách kịch bản."),
        action: t("Discard changes", "Bỏ thay đổi"),
        onConfirm: leave,
      });
    }
    leave();
  }
  const profileInputs = <div className={template ? "sc-profile sc-sample" : "sc-profile"}>
    {!!templates?.length && <label>{t("Scenario template", "Kịch bản mẫu")}
      <select value={template?.key ?? ""} disabled={busy || !!detail || drawing || !speedValid || !valid}
        onChange={event => chooseTemplate(event.target.value)}>
        <option value="">{t("Blank scenario", "Kịch bản trống")}</option>
        {templates.map(item => <option key={item.key} value={item.key}>{item.title}</option>)}
      </select>
    </label>}
    {template ? <button type="button" className="btn btn-primary" disabled={busy || !nameValid} onClick={requestSample}>
      {detail ? t("Retry", "Thử lại") : t("Create from sample", "Tạo từ mẫu")}
    </button> : <>
      <label>{t("Scenario name", "Tên kịch bản")}
        <input required minLength={3} maxLength={120} value={name} placeholder={t("Enter a name", "Nhập tên kịch bản")}
          onChange={e => setName(e.target.value)} disabled={busy || !!detail} aria-invalid={!!name && !nameValid || undefined} />
        {!!name && !nameValid && <span className="team-error-text">{t("Use at least 3 characters.", "Nhập ít nhất 3 ký tự.")}</span>}
      </label>
      <label>{t("Description", "Mô tả")}
        <input value={description} maxLength={2000} placeholder={t("Optional", "Không bắt buộc")}
          disabled={busy || !!detail} onChange={e => setDescription(e.target.value)} />
      </label>
    </>}
  </div>;

  return <>
    {dialog}
    <header className="sc-top">
      <div className="sc-title">
        <button type="button" className="sc-back" aria-label={t("Back to scenarios", "Về danh sách kịch bản")}
          onClick={back} disabled={actions.pending}><Icon name="arrow-right" size={18} /></button>
        <h1>{detail?.name ?? t("Create Scenario", "Tạo kịch bản")}</h1>
        {detail && <span className={`team-scenario-state ${detail.hasDraft ? "is-draft" : detail.latestVersion?.status === "READY" ? "is-ready" : ""}`}>
          {detail.hasDraft ? t("Draft", "Bản nháp") : detail.latestVersion?.status === "READY" ? t("Ready", "Sẵn sàng") : t("Unpublished", "Chưa xuất bản")}
        </span>}
      </div>
      {detail && !editable && detail.status !== "ARCHIVED" &&
        <button className="btn btn-primary" disabled={busy} onClick={() => void perform("edit", beginEdit)}>
          <Icon name="pencil" size={16} />{content ? t("Edit", "Chỉnh sửa") : t("Create draft", "Tạo bản nháp")}
        </button>}
    </header>
    {detail?.description && <p className="sc-summary">{detail.description}</p>}
    {loading && <p role="status">{t("Loading scenario…", "Đang tải kịch bản…")}</p>}
    {!content && error && <div className="team-message team-error" role="alert">{error}
      {id && <button className="btn btn-light" onClick={() => { setLoading(true); setError(""); setRevision(n => n+1); }}>{t("Retry", "Thử lại")}</button>}
    </div>}
    {preview && template ? <section className="team-definition" aria-label={t("Template preview", "Xem trước kịch bản mẫu")}>
      {profileInputs}
      <NpcSummary content={preview} preview />
      <ScenarioRouteCanvas key={template.key} client={service.client} previewRules={oracle.rules} rulesLoading={oracle.loading}
        content={preview} activeActor="ego" readOnly onSelectActor={setActor} onChange={edit}
        durationSeconds={teamNumber(teamObject(preview.execution).timeout_s, preview) || 15} />
    </section> : content && <section className="team-definition" aria-label={t("Scenario editor", "Trình chỉnh sửa kịch bản")}>
      {!detail && profileInputs}
      <ScenarioPickers content={content} maps={maps} activeActor={actor} onSelectActor={setActor}
        readOnly={!editable} locked={busy || drawing} onChange={edit} />
      <NpcSummary content={content} />
      <ScenarioRouteCanvas key={teamString(teamObject(content.map).name)} client={service.client}
        egoBrakeAt={previewEgoBrakeAt(content)}
        previewRules={oracle.rules} rulesLoading={oracle.loading} onViolationsChange={oracle.latest ? setViolations : undefined}
        content={content} activeActor={actor} onSelectActor={setActor} readOnly={!editable || busy}
        durationSeconds={teamNumber(teamObject(content.execution).timeout_s, content) || 15}
        onChange={edit} onDrawingChange={setDrawing} onSpeedValidityChange={setSpeedValid} onRouteValidityChange={setRouteValid} />
      <TeamScenarioConditions content={content} readOnly={!editable || busy}
        onChange={edit} oracleState={oracle} violations={violations} onValidityChange={conditionsChanged} />
      {error && <div role="alert" className="team-message team-error">{error}
        {conflict && <button className="btn btn-light" onClick={back}>{t("Return to list", "Về danh sách")}</button>}
      </div>}
      {editable && <section className="team-publish-actions" aria-label={t("Draft publication", "Xuất bản bản nháp")}>
        {report && <div className="sc-validation">
          {report.errors.map((issue, index) => <p role="alert" key={index} className="team-error-text"><b>{issue.path}</b> {issue.message}</p>)}
          {report.duplicateOfVersionNumber != null && <p role="alert">{t("Identical to version", "Trùng với phiên bản")} {report.duplicateOfVersionNumber}. {t(
            "Changing only the 2D preview does not create a new version.",
            "Chỉ thay đổi bản xem trước 2D sẽ không tạo phiên bản mới.")}</p>}
          {report.warnings.map((issue, index) => <p key={index}><b>{issue.path}</b> {issue.message}</p>)}
          {!!report.warnings.length && report.isValid && <label className="sc-warning">
            <input type="checkbox" checked={ack} onChange={e => setAck(e.target.checked)} disabled={busy} />
            {t("I have reviewed the warnings", "Tôi đã xem các cảnh báo")}
          </label>}
        </div>}
        <div className="sc-save-row">
          <div aria-live="polite">
            {ready ? <span className="sc-ready"><Icon name="circle-check" size={19} />{t("Ready to publish", "Sẵn sàng xuất bản")}</span>
            : busy ? t("Please wait…", "Vui lòng chờ…")
            : drawing ? t("Apply or cancel your map changes.", "Áp dụng hoặc hủy thay đổi trên bản đồ.")
            : !speedValid ? t("Check the selected speed.", "Kiểm tra tốc độ đã nhập.")
            : routeIssue || (invalidConditions ? t("Check the simulation time.", "Kiểm tra thời gian mô phỏng.")
            : !nameValid ? t("Enter a scenario name.", "Nhập tên kịch bản.") : "")}
          </div>
          <button className="btn btn-light" disabled={blocked} onClick={() => void perform("validate", saveAndValidate)}>
            <Icon name="check" size={16} />{t("Save & Validate", "Lưu và kiểm tra")}
          </button>
          <button className="btn btn-primary" disabled={!ready} onClick={() => void perform("publish", publish)}>
            <Icon name="upload" size={16} />{t("Publish", "Xuất bản")}
          </button>
        </div>
      </section>}
    </section>}
  </>;
}
