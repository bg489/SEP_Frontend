import { useId, useState, type FormEvent } from "react";
import { useAsyncAction } from "../hooks/useAsyncAction";
import { useLocale } from "../localeContext";
import type { failureAnalysisApi, FaultGroup, PriorRunsResponse } from "../services/teamFailureAnalysis";
import type { FailureEvidenceTarget } from "./TeamFailureEvidence";

const classifications: Record<string, [string, string]> = {
  collision: ["Collision", "Va chạm"],
  speeding: ["Speeding", "Quá tốc độ"],
  freezing: ["Freezing", "Đứng yên quá lâu"],
  ttc: ["Time to collision", "Thời gian tới va chạm"],
  lane_invasion: ["Lane invasion", "Lấn làn"],
  red_light: ["Red-light violation", "Vượt đèn đỏ"],
  route_incomplete: ["Incomplete route", "Chưa hoàn thành lộ trình"],
};

const MAX_NOTE = 2000;

type FaultReviewProps = {
  api: ReturnType<typeof failureAnalysisApi>;
  campaignId: string;
  fault: FaultGroup;
  canReview: boolean;
  busy: boolean;
  onClassify: (faultId: string, classification: string, note: string | null, showError: (message: string) => void) => void;
  onInspectRun: (target: FailureEvidenceTarget) => void;
};

export function TeamFaultReview({ api, campaignId, fault, canReview, busy, onClassify, onInspectRun }: FaultReviewProps) {
  const { locale } = useLocale();
  const timeLocale = locale === "vi" ? "vi-VN" : "en-GB";
  const label = (en: string, vi: string) => locale === "vi" ? vi : en;
  const classificationLabel = (value: string) => classifications[value]?.[locale === "vi" ? 1 : 0] ?? value;
  const { faultId, classification, classificationNote, classifiedAt, classifiedBy } = fault;
  const initialClassification = classification ?? fault.check;
  const [draftClassification, setDraftClassification] = useState(Object.hasOwn(classifications, initialClassification) ? initialClassification : "");
  const [draftNote, setDraftNote] = useState(classificationNote ?? "");
  const [classificationError, setClassificationError] = useState("");
  const [history, setHistory] = useState<PriorRunsResponse | null>(null);
  const [historyError, setHistoryError] = useState("");
  const actions = useAsyncAction();
  const formId = useId();
  const canEdit = canReview && Boolean(faultId);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canReview || !faultId || busy || !Object.hasOwn(classifications, draftClassification) || draftNote.length > MAX_NOTE) return;
    setClassificationError("");
    onClassify(faultId, draftClassification, draftNote.trim() || null, setClassificationError);
  };

  const findPriorRuns = () => {
    if (!canReview || !faultId || busy) return;
    void actions.run("prior-runs", async () => {
      setHistory(null);
      setHistoryError("");
      try {
        const response = await api.priorRuns(campaignId, faultId);
        if (response.faultId !== faultId) throw new Error(label("The backend returned history for a different fault.", "Backend trả về lịch sử của một lỗi khác."));
        setHistory(response);
      } catch (cause) {
        setHistoryError(cause instanceof Error ? cause.message : String(cause));
      }
    });
  };

  if (!canEdit && !classification) return null;

  const formatDate = (value: string) => {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString(timeLocale);
  };

  return <div className="fa-fault-review">
    {classification && <div className="fa-classification">
      <strong>{label("Saved classification", "Phân loại đã lưu")}</strong>
      <span>{classificationLabel(classification)}</span>
      {classificationNote && <p>{classificationNote}</p>}
      {(classifiedBy || classifiedAt) && <small>
        {classifiedBy && <>{label("Reviewer ID", "ID người duyệt")} <code>{classifiedBy}</code></>}
        {classifiedBy && classifiedAt && " · "}
        {classifiedAt && <time dateTime={classifiedAt}>{formatDate(classifiedAt)}</time>}
      </small>}
    </div>}
    {canEdit && <>
      <details className="fa-classification-editor">
        <summary>{classification ? label("Edit classification", "Sửa phân loại") : label("Review classification", "Duyệt phân loại")}</summary>
        <form aria-label={label("Fault classification", "Phân loại lỗi")} onSubmit={submit}>
          <label htmlFor={`${formId}-classification`}>{label("Fault type", "Loại lỗi")}
            <select id={`${formId}-classification`} value={draftClassification} disabled={busy} required
              onChange={event => { setDraftClassification(event.target.value); setClassificationError(""); }}>
              <option value="" disabled>{label("Select a fault type", "Chọn loại lỗi")}</option>
              {Object.keys(classifications).map(value => <option key={value} value={value}>{classificationLabel(value)}</option>)}
            </select>
          </label>
          <label htmlFor={`${formId}-note`}>{label("Classification note", "Ghi chú phân loại")}
            <textarea id={`${formId}-note`} rows={2} maxLength={MAX_NOTE} value={draftNote} disabled={busy}
              onChange={event => { setDraftNote(event.target.value); setClassificationError(""); }}/>
          </label>
          <button className="btn btn-light" disabled={busy || !draftClassification} type="submit">
            {label("Save classification", "Lưu phân loại")}
          </button>
          {classificationError && <p className="fa-message error" role="alert">{classificationError}</p>}
        </form>
      </details>
      <div className="fa-actions">
        <button className="btn btn-light" type="button" disabled={busy || actions.pending} onClick={findPriorRuns}>
          {history ? label("Refresh similar historical runs", "Tải lại lượt tương tự trong lịch sử")
            : label("Find similar historical runs", "Tìm lượt tương tự trong lịch sử")}
        </button>
      </div>
      {actions.pending && <p className="fa-help" role="status">{label("Finding similar historical runs…", "Đang tìm lượt tương tự trong lịch sử…")}</p>}
      {historyError && <p className="fa-message error" role="alert">{historyError}</p>}
      {history && (history.runs.length ? <ul className="fa-prior-runs" aria-label={label("Similar historical runs", "Lượt tương tự trong lịch sử")}>
        {history.runs.map(run => {
          const firstEvent = run.eventTimes?.find(time => Number.isFinite(time) && time >= 0);
          return <li key={run.runId}>
            <div>
              <strong>{label("Similarity score", "Điểm tương tự")} {Number.isFinite(run.score)
                ? run.score.toLocaleString(timeLocale, { style: "percent", maximumFractionDigits: 2 }) : "—"}</strong>
              {firstEvent !== undefined && <span>{label("First matching event", "Sự kiện tương ứng đầu tiên")} {firstEvent.toLocaleString(timeLocale, { maximumFractionDigits: 3 })} s</span>}
              {run.finishedAt && <time dateTime={run.finishedAt}>{formatDate(run.finishedAt)}</time>}
              <code>{run.runId}</code>
            </div>
            <button className="btn btn-light" type="button" onClick={() => onInspectRun({ runId: run.runId, check: history.check, timeS: firstEvent })}>
              {label("Inspect historical run", "Xem lượt chạy trong lịch sử")}
            </button>
          </li>;
        })}
      </ul> : <p className="fa-help" role="status">{label("No similar runs were found in the history.", "Không tìm thấy lượt tương tự trong lịch sử.")}</p>)}
    </>}
  </div>;
}
