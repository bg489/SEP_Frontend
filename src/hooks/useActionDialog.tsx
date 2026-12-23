import { useId, useState } from "react";
import { Icon, type IconName } from "../components/Icon";
import { useLocale } from "../localeContext";
import { useModalDialog } from "./useModalDialog";
import "./useActionDialog.css";

type DialogOptions = { title: string; message: string; icon?: IconName } & (
  | { action: string; onConfirm: () => void; dismissLabel?: string }
  | { action?: never; onConfirm?: never }
);

/** Keep the pending action with its prompt. Dismissing a prompt never runs it. */
export function useActionDialog() {
  const vi = useLocale().locale === "vi";
  const [options, showDialog] = useState<DialogOptions | null>(null);
  const ref = useModalDialog(!!options, ".action-dismiss");
  const id = useId();
  const dismiss = () => showDialog(null);
  const dialog = options && <dialog ref={ref} className="action-dialog" role="alertdialog"
    aria-modal="true" aria-labelledby={id} aria-describedby={id + "-message"}
    onCancel={event => { event.preventDefault(); dismiss(); }}
    onClick={event => { if (event.target === event.currentTarget) dismiss(); }}>
    <div className="action-body">
      <div className="action-title">
        <span><Icon name={options.icon ?? "warning"} size={21} /></span>
        <h2 id={id}>{options.title}</h2>
      </div>
      <p id={id + "-message"}>{options.message}</p>
      <div className="action-buttons">
        <button type="button" className={`btn action-dismiss ${options.action ? "btn-light" : "btn-primary"}`} onClick={dismiss}>
          {options.action ? options.dismissLabel ?? (vi ? "Hủy" : "Cancel") : (vi ? "Đóng" : "Close")}
        </button>
        {options.action && <button type="button" className="btn btn-primary" onClick={() => {
          dismiss();
          options.onConfirm();
        }}>{options.action}</button>}
      </div>
    </div>
  </dialog>;
  return { showDialog, dialog };
}
