import { useEffect, useRef, useState } from "react";
import { useLocale } from "../localeContext";
import { dateLabel } from "../services/flow3Campaigns";
import { compareOrders, type TestResult } from "../services/flow4Reports";
import { loadReports, saveReport, steps, type Report, type Step } from "../services/flow4Workspace";
import { PublishedReports, ResultPicker } from "./Flow4Browser";
import { Flow4Curve } from "./Flow4Curve";
import { Flow4Order } from "./Flow4Order";
import { Flow4ResultPreview } from "./Flow4ResultPreview";
import { Icon } from "./Icon";
import "./CampaignManagement.css";
import "./Flow3Campaigns.css";
import "./Flow4Workspace.css";

interface Props {
  account: string;
  preview?: TestResult;
  onPreview: (result?: TestResult) => void;
  onNotify: (message: string) => void;
}

function ReportDetail({ report, close, persist }: {
  report: Report; close: () => void; persist: (report: Report) => boolean;
}) {
  const vi = useLocale().locale === "vi";
  const [step, setStep] = useState<Step>(report.step);
  const [saved, setSaved] = useState(false);
  const [exportState, setExportState] = useState<"idle" | "working" | "error">("idle");
  const { result, randomIds, publishedAt } = report;
  const { proposed, random } = compareOrders(result, randomIds);
  const names = vi ? ["Thứ tự đề xuất", "Thứ tự ngẫu nhiên", "Đường cong phát hiện tích lũy"]
    : ["Proposed Order", "Random Order", "Cumulative Detection Curve"];
  const index = steps.indexOf(step);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, [step, publishedAt]);
  const move = (next: Step) => { setStep(next); setSaved(false); };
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
        {!publishedAt && index > 0 && <button className="btn btn-light f3-back" onClick={() => move(steps[index - 1])}>
          <Icon name="arrow-right" size={16} />{vi ? "Quay lại" : "Back"}</button>}
        <button className="btn btn-light f4-close" aria-label={vi ? "Đóng" : "Close"} onClick={close}><Icon name="close" size={16} /></button>
      </div>
    </div>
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
      <ol className="f4-steps" aria-label={vi ? "Các bước tạo báo cáo" : "Report steps"}>
        {steps.map((key, i) => <li key={key} aria-current={key === step ? "step" : undefined} data-complete={i < index}>
          <span>{i < index ? <Icon name="check" size={14} /> : i + 1}</span>{names[i]}
        </li>)}
      </ol>
      {step === "curve" ? <Flow4Curve proposed={proposed} random={random} /> :
        <Flow4Order key={step} kind={step} score={step === "proposed" ? proposed : random} />}
      <div className="cm-row f4-controls">
        <span role="status">{saved && <><Icon name="circle-check" size={16} />
          {vi ? "Đã lưu bước này trên trình duyệt." : "This step is saved in this browser."}</>}</span>
        <div className="cm-actions">
          <button className="btn btn-light" onClick={() => setSaved(persist({ ...report, step }))}>
            <Icon name="check" size={16} />{vi ? "Lưu" : "Save"}
          </button>
          {step === "curve" ? <button className="btn btn-primary"
            onClick={() => persist({ ...report, step, publishedAt: new Date().toISOString() })}>
            <Icon name="upload" size={16} />{vi ? "Công bố báo cáo" : "Publish Report"}
          </button> : <button className="btn btn-primary" onClick={() => move(steps[index + 1])}>
            {names[index + 1]}<Icon name="arrow-right" size={16} />
          </button>}
        </div>
      </div>
    </>}
  </>;
}

export function Flow4Workspace({ account, preview, onPreview, onNotify }: Props) {
  const vi = useLocale().locale === "vi";
  const [reports, setReports] = useState(() => loadReports(account));
  const [picker, setPicker] = useState(false);
  const [active, setActive] = useState<Report>();
  const [error, setError] = useState("");
  const count = [...reports.values()].filter(r => r.publishedAt).length;
  function persist(report: Report) {
    try {
      if (!saveReport(account, report)) {
        setReports(loadReports(account));
        setError(vi ? "Báo cáo đã được công bố. Đóng để xem lại." : "Already published. Close this draft to review the report.");
        return false;
      }
      setError("");
      setReports(previous => new Map(previous).set(report.result.id, report));
      if (report.publishedAt) {
        setActive(undefined);
        onNotify(vi ? "Đã công bố báo cáo mẫu." : "Demo report published.");
      }
      return true;
    } catch {
      setError(vi ? "Không thể lưu. Hãy kiểm tra bộ nhớ trình duyệt." : "Could not save. Check your browser storage.");
      return false;
    }
  }

  if (preview) return <Flow4ResultPreview result={preview} back={() => onPreview()} />;
  return <section className="campaign-management flow3 flow4">
    {error && <div className="f3-error" role="alert">{error}</div>}
    {active ? <ReportDetail report={active} close={() => { setActive(undefined); setError(""); }} persist={persist} /> : <>
      <div className="cm-row">
        <div className="cm-heading">
          <h1>{vi ? "Báo cáo hiệu quả ưu tiên" : "Prioritization Effectiveness Report"}</h1>
          <span className="cm-badge">{count} {vi ? "đã công bố" : "published"}</span>
        </div>
        <button className="btn btn-primary" onClick={() => setPicker(true)}>
          <Icon name="plus" size={16} />{vi ? "Chọn kết quả kiểm thử" : "Choose Test Result"}
        </button>
      </div>
      <PublishedReports reports={reports} open={setActive} />
      {picker && <ResultPicker reports={reports} open={report => { setPicker(false); setActive(report); }}
        close={() => setPicker(false)} preview={onPreview} />}
    </>}
    <p className="f4-footnote">{vi ? "Dữ liệu mẫu. Bản nháp và báo cáo chỉ lưu trong trình duyệt này."
      : "Demo data. Drafts and published reports are saved in this browser only."}</p>
  </section>;
}
