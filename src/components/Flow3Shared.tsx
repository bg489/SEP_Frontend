import type { ReactNode } from "react";
import { useModalDialog } from "../hooks/useModalDialog";
import { useLocale } from "../localeContext";
import type { TeamApiClient } from "../services/teamContracts";
import type { OracleConfig, TeamCampaign } from "../services/teamOperations";
import { Icon } from "./Icon";

export type CampaignProps = { client: TeamApiClient; campaign: TeamCampaign; oracle?: OracleConfig };

export function FlowDialog({ title, onClose, onBack, backLabel, children }: {
  title: string; onClose: () => void; onBack?: () => void; backLabel?: string; children: ReactNode;
}) {
  const vi = useLocale().locale === "vi";
  const ref = useModalDialog(true, 'input[type="search"]');
  return <dialog className="f3-dialog" ref={ref} aria-label={title}
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="cm-row f3-dialog-head">
      <h2>{title}</h2>
      <div className="cm-actions">
        {onBack && <button className="btn btn-light f3-back" onClick={onBack}><Icon name="arrow-right" size={15} />{backLabel}</button>}
        <button className="btn btn-light" aria-label={vi ? "Đóng" : "Close"} onClick={onClose}><Icon name="close" size={16} /></button>
      </div>
    </div>
    {children}
  </dialog>;
}

export function Filters({ value, onChange, order, onOrder, scenario = false }: {
  value: string; onChange: (query: string) => void; order?: string; onOrder?: (sort: string) => void; scenario?: boolean;
}) {
  const vi = useLocale().locale === "vi";
  const search = scenario ? vi ? "Tìm kịch bản" : "Search scenarios" : vi ? "Tìm chiến dịch" : "Search campaigns";
  return <div className="f3-filters">
    {onOrder && <select aria-label={vi ? "Sắp xếp" : "Sort"} value={order} onChange={e => onOrder(e.target.value)}>
      {scenario ? <>
        <option value="default">{vi ? "Thứ tự mặc định" : "Default Order"}</option>
        <option value="reverse">{vi ? "Thứ tự đảo ngược" : "Reverse Order"}</option>
      </> : <>
        <option value="newest">{vi ? "Mới nhất" : "Newest"}</option>
        <option value="oldest">{vi ? "Cũ nhất" : "Oldest"}</option>
        <option value="az">A – Z</option><option value="za">Z – A</option>
      </>}
    </select>}
    <label><Icon name="search" size={17} /><input type="search" aria-label={search} placeholder={search}
      value={value} onChange={e => onChange(e.target.value)} /></label>
  </div>;
}

const statuses: Record<string, string> = {
  Queued: "Chưa chạy", Claimed: "Đang chuẩn bị", Running: "Đang chạy", Completed: "Đã hoàn thành",
  Preview: "Xem trước", Ready: "Sẵn sàng", Closed: "Đã đóng", Failed: "Lỗi", Starting: "Đang mở",
  Processing: "Đang xử lý", Cancelled: "Đã hủy", "Needs review": "Cần xem lại",
};

export function Status({ value }: { value: string }) {
  const vi = useLocale().locale === "vi";
  return <span className="f3-status" data-state={value}>{vi ? statuses[value] ?? value : value === "Queued" ? "Not yet" : value}</span>;
}

const checks: Record<string, [string, string]> = {
  collision: ["Collision", "Va chạm"], freezing: ["Vehicle freezing", "Xe đứng yên"],
  lane_invasion: ["Lane invasion", "Lấn làn"], red_light: ["Red light", "Vượt đèn đỏ"],
  speeding: ["Speeding", "Quá tốc độ"], route_incomplete: ["Route incomplete", "Chưa hết lộ trình"],
  ttc: ["TTC", "TTC"],
};

export function Violations({ values, warningOnly, clear }: { values?: string[]; warningOnly?: boolean; clear?: boolean }) {
  const vi = useLocale().locale === "vi";
  if (!values?.length) return clear ? <span className="f3-pass">{vi ? "Không có" : "None"}</span> : <>—</>;
  return <span className={warningOnly ? "f3-warn" : "f3-fail"}>
    {[...new Set(values)].map(key => checks[key.toLowerCase()]?.[vi ? 1 : 0] ?? key).join(", ")}
  </span>;
}

export function NoRows({ children }: { children?: ReactNode }) {
  const vi = useLocale().locale === "vi";
  return <div className="f3-empty">{children ?? (vi ? "Không có kết quả phù hợp." : "No matching results.")}</div>;
}
