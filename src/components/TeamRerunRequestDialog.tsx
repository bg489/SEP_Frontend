import { useId, useState, type FormEvent } from "react";
import { useAsyncAction } from "../hooks/useAsyncAction";
import { useModalDialog } from "../hooks/useModalDialog";
import type { campaignComparisonApi } from "../services/campaignComparison";
import { TeamApiError } from "../services/teamClient";

const maxReasonLength = 1000;
const errorText = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);

export type RerunTarget = { campaignId: string; campaignCode: string; runId: string; scenario: string };
type Translate = (en: string, vi: string) => string;

export function TeamRerunRequestDialog({ requestRerun, target, t, onClose, onSuccess }: {
  requestRerun: ReturnType<typeof campaignComparisonApi>["requestRerun"];
  target: RerunTarget;
  t: Translate;
  onClose: () => void;
  onSuccess: (newRunId: string) => void;
}) {
  const titleId = useId();
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const actions = useAsyncAction();
  const dialog = useModalDialog(true, "textarea");
  const send = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = reason.trim();
    if (!trimmed || trimmed.length > maxReasonLength || actions.pending) return;
    setError("");
    void actions.run("rerun", async () => {
      try {
        const queued = await requestRerun(target.campaignId, target.runId, trimmed);
        if (!queued.id || queued.id === target.runId || queued.previousRunId !== target.runId || queued.campaignId !== target.campaignId)
          throw new Error(t("The backend did not confirm a new linked attempt.", "Backend chưa xác nhận lượt thử mới được liên kết."));
        onSuccess(queued.id);
      } catch (cause) {
        setError(cause instanceof TeamApiError && (cause.status === 404 || cause.status === 405)
          ? t("The selected run or the rerun request API is unavailable.", "Không tìm thấy lượt đã chọn hoặc API yêu cầu chạy lại.")
          : errorText(cause));
      }
    });
  };

  return <dialog ref={dialog} className="modal-backdrop fa-evidence-backdrop" aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); if (!actions.pending) onClose(); }}>
    <form className="modal fa-confirm fa-rerun-request" onSubmit={send}>
      <h3 id={titleId}>{t("Request a rerun", "Yêu cầu chạy lại")}</h3>
      <p>{target.campaignCode} · {target.scenario}</p>
      <code>{target.runId}</code>
      <p>{t("Submitting queues a new attempt and keeps the selected run and its evidence.", "Khi gửi, hệ thống xếp hàng một lần thử mới và giữ lượt đã chọn cùng bằng chứng.")}</p>
      <label className="fa-note-label">{t("Reason for rerun", "Lý do chạy lại")}
        <textarea required maxLength={maxReasonLength} rows={3} value={reason} disabled={actions.pending}
          onChange={event => setReason(event.target.value)} />
      </label>
      {error && <p className="fa-message error" role="alert">{error}</p>}
      <div className="fa-actions">
        <button type="button" className="btn btn-light" disabled={actions.pending} onClick={onClose}>{t("Cancel", "Hủy")}</button>
        <button type="submit" className="btn btn-primary" disabled={!reason.trim() || actions.pending}>
          {actions.pending ? t("Sending…", "Đang gửi…") : t("Send rerun request", "Gửi yêu cầu chạy lại")}
        </button>
      </div>
    </form>
  </dialog>;
}
