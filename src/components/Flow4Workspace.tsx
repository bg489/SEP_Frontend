import { useEffect, useRef, useState } from "react";
import { useFlow4Report } from "../hooks/useFlow4Report";
import { useLocale } from "../localeContext";
import { dateLabel } from "../services/flow3Campaigns";
import { steps, type Report } from "../services/flow4Api";
import type { TeamApiClient } from "../services/teamContracts";
import { Flow3Campaigns } from "./Flow3Campaigns";
import { PublishedReports, ResultPicker } from "./Flow4Browser";
import { Flow4Curve } from "./Flow4Curve";
import { Flow4Order } from "./Flow4Order";
import { Icon } from "./Icon";
import "./CampaignManagement.css";
import "./Flow3Campaigns.css";
import "./Flow4Workspace.css";

interface Props {
  client: TeamApiClient;
  account: string;
  userId?: string;
  preview?: string;
  onPreview: (campaignId?: string) => void;
  onNotify: (message: string) => void;
}

function ReportDetail({ client, initial, userId, close, onPublished }: {
  client: TeamApiClient; initial: Report; userId?: string; close: () => void; onPublished: () => void;
}) {
  const vi = useLocale().locale === "vi";
  const { report, step, saved, pending, error, conflict, readOnly, canWrite, move, perform } = useFlow4Report(client, initial, userId);
  const [exportState, setExportState] = useState<"idle" | "working" | "error">("idle");
  const { result, proposed, random, publishedAt, sourceChanged, errorRunIds, missingRunIds, blockedReason } = report;
  const excluded = errorRunIds.length + missingRunIds.length;
  const busy = !!pending;
  const names = vi ? ["Thứ tự đề xuất", "Thứ tự ngẫu nhiên", "Đường cong phát hiện tích lũy"]
    : ["Proposed Order", "Random Order", "Cumulative Detection Curve"];
  const index = steps.indexOf(step);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, [step, publishedAt]);
  async function publish() {
    const response = await perform("publish");
    if (response?.status === "published") onPublished();
  }

  async function exportPdf() {
    if (!publishedAt || exportState === "working") return;
    setExportState("working");
    try {
      const { downloadReport } = await import("../services/flow4Pdf");
      await downloadReport(result, proposed, random, publishedAt, vi);
      setExportState("idle");
    } catch {
      setExportState("error");
    }
  }

  return <>
    <div className="cm-row f4-header">
      <div>
        <small>{publishedAt ? vi ? "Xem lại báo cáo hiệu quả ưu tiên" : "Prioritization Effectiveness Report Review"
          : vi ? "Kết quả kiểm thử" : "Test Result"} · {result.code}</small>
        <h1 ref={heading} tabIndex={-1}>{result.name}</h1>
      </div>
      <div className="cm-actions">
        {publishedAt && <>
          <span className="f4-note">{vi ? "Công bố ngày " : "Published "}{dateLabel(publishedAt)}</span>
          <button className="btn btn-primary" disabled={exportState === "working"} onClick={exportPdf}>
            <Icon name="download" size={16} />{exportState === "working" ? vi ? "Đang xuất…" : "Exporting…" : vi ? "Xuất PDF" : "Export to PDF"}
          </button>
        </>}
        {!publishedAt && index > 0 && <button className="btn btn-light f3-back" disabled={busy} onClick={() => move(steps[index - 1])}>
          <Icon name="arrow-right" size={16} />{vi ? "Quay lại" : "Back"}</button>}
        <button className="btn btn-light f4-close" disabled={busy} aria-label={vi ? "Đóng" : "Close"} onClick={close}><Icon name="close" size={16} /></button>
      </div>
    </div>
    {excluded > 0 && <p className="f4-notice">{vi
      ? `Đã loại ${excluded} lượt chạy khỏi báo cáo (${errorRunIds.length} lỗi, ${missingRunIds.length} thiếu kết quả hợp lệ).`
      : `${excluded} runs excluded from this report (${errorRunIds.length} errors, ${missingRunIds.length} missing valid results).`}</p>}
    {publishedAt ? <>
      {exportState === "error" && <div role="alert" className="f3-error">
        {vi ? "Không thể xuất PDF. Vui lòng thử lại." : "Could not export the PDF. Please try again."}
      </div>}
      <div className="f4-columns">
        <Flow4Order score={proposed} kind="proposed" />
        <Flow4Order score={random} kind="random" />
      </div>
      <Flow4Curve proposed={proposed} random={random} />
    </> : <>
      {sourceChanged && <p className="f4-notice" role="status">{vi
        ? "Kết quả đã thay đổi sau lần lưu trước. Hãy xem lại hai thứ tự vừa được tính lại trước khi lưu hoặc công bố."
        : "Test results changed since the last save. Review both recalculated orders before saving or publishing."}</p>}
      {readOnly && <p className="f4-notice">{vi
        ? "Bạn chỉ có thể xem bản nháp này. Chỉ người tạo hoặc quản trị viên mới có thể lưu và công bố."
        : "Read-only draft. Only the creator or an administrator can save or publish it."}</p>}
      {error && <div className="cm-row f3-error" role="alert">
        <span>{conflict ? vi ? "Báo cáo hoặc kết quả đã thay đổi. Hãy tải lại trước khi tiếp tục."
          : "This report or its test results changed. Reload before continuing." : error.message}</span>
        <button className="btn btn-light" disabled={busy} onClick={() => perform("reload")}>
          {vi ? "Tải lại báo cáo" : "Reload report"}
        </button>
      </div>}
      {blockedReason ? <div className="f3-error" role="alert">{blockedReason}</div> : <>
        <ol className="f4-steps" aria-label={vi ? "Các bước tạo báo cáo" : "Report steps"}>
          {steps.map((key, i) => <li key={key} aria-current={key === step ? "step" : undefined} data-complete={i < index}>
            <span>{i < index ? <Icon name="check" size={14} /> : i + 1}</span>{names[i]}
          </li>)}
        </ol>
        {step === "curve" ? <Flow4Curve proposed={proposed} random={random} /> :
          <Flow4Order key={step} kind={step} score={step === "proposed" ? proposed : random} />}
        <div className="cm-row f4-controls">
          <span role="status">
            {saved && <><Icon name="circle-check" size={16} />{vi ? "Đã lưu bước này." : "Step saved."}</>}
            {busy && (vi ? "Đang xử lý…" : "Working…")}
          </span>
          <div className="cm-actions">
            <button className="btn btn-light" disabled={!canWrite} onClick={() => perform("save")}>
              <Icon name="check" size={16} />{vi ? "Lưu" : "Save"}
            </button>
            {step === "curve" ? <button className="btn btn-primary" disabled={!canWrite} onClick={publish}>
              <Icon name="upload" size={16} />{vi ? "Công bố báo cáo" : "Publish Report"}
            </button> : <button className="btn btn-primary" disabled={busy} onClick={() => move(steps[index + 1])}>
              {names[index + 1]}<Icon name="arrow-right" size={16} />
            </button>}
          </div>
        </div>
      </>}
    </>}
  </>;
}

export function Flow4Workspace({ client, account, userId, preview, onPreview, onNotify }: Props) {
  const vi = useLocale().locale === "vi";
  const [picker, setPicker] = useState(false);
  const [active, setActive] = useState<Report>();
  const [count, setCount] = useState<number>();
  function open(report: Report) {
    setPicker(false);
    setActive(report);
  }
  function close() {
    setActive(undefined);
    setCount(undefined);
  }

  if (preview) return <Flow3Campaigns results client={client} account={account}
    reportPreview={{ campaignId: preview, back: () => onPreview() }} />;
  return <section className="campaign-management flow3 flow4">
    {active ? <ReportDetail client={client} initial={active} userId={userId} close={close} onPublished={() => {
      close();
      onNotify(vi ? "Đã công bố báo cáo." : "Report published.");
    }} /> : <>
      <div className="cm-row">
        <div className="cm-heading">
          <h1>{vi ? "Báo cáo hiệu quả ưu tiên" : "Prioritization Effectiveness Report"}</h1>
          {count != null && <span className="cm-badge">{count} {vi ? "đã công bố" : "published"}</span>}
        </div>
        <button className="btn btn-primary" onClick={() => setPicker(true)}>
          <Icon name="plus" size={16} />{vi ? "Chọn kết quả kiểm thử" : "Choose Test Result"}
        </button>
      </div>
      <PublishedReports client={client} open={open} onCount={setCount} pickerOpen={picker} />
      {picker && <ResultPicker client={client} open={open} close={() => setPicker(false)} preview={onPreview} />}
    </>}
  </section>;
}
