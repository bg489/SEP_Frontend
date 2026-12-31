import { useLocale } from "../localeContext";
import { isDisabled, limits, newDraft, ruleIds, type OracleDraft, type RuleId, type ThresholdRule } from "../services/flow5Oracles";
import type { AdminOracle } from "../services/teamAdministration";
import { Flow5Scene } from "./Flow5Scene";
import "./Flow5Rules.css";

const names: Record<RuleId, [string, string]> = {
  collision: ["Collision", "Va chạm"],
  lane_invasion: ["Lane Invasion", "Lấn làn"],
  ttc: ["TTC", "TTC"],
  red_light: ["Traffic-light Violation", "Vượt đèn đỏ"],
  route_incomplete: ["Route Incompletion", "Không hoàn thành lộ trình"],
  freezing: ["Vehicle Freezing", "Xe đứng yên quá lâu"],
};
const details: Record<RuleId, [string, string]> = {
  collision: ["Detect any collision involving Ego.", "Phát hiện mọi va chạm của xe Ego."],
  lane_invasion: ["Detect crossings of single or double solid lines.", "Phát hiện khi xe cắt vạch liền đơn hoặc đôi."],
  ttc: ["Warn when time to collision falls below the threshold.", "Cảnh báo khi thời gian đến va chạm thấp hơn ngưỡng."],
  red_light: ["Detect when Ego crosses a stop line on red.", "Phát hiện khi Ego vượt vạch dừng lúc đèn đỏ."],
  route_incomplete: ["Set how close Ego must get to the destination.", "Đặt khoảng cách tối đa để tính là đã đến đích."],
  freezing: ["Limit how long Ego can stop without a valid reason.", "Giới hạn thời gian Ego dừng mà không có lý do hợp lệ."],
};
const fields = { ttc: "ttcThresholdS", route_incomplete: "routeGoalToleranceM", freezing: "freezingMaxStillS" } as const;

type Props = { value: OracleDraft; onChange: (draft: OracleDraft) => void } | { value: AdminOracle; onChange?: never };

export function Flow5Rules({ value, onChange }: Props) {
  const vi = useLocale().locale === "vi";
  const lang = vi ? 1 : 0;
  return <div className="f5-rules">
    {ruleIds.map(rule => {
      const enabled = !isDisabled(value, rule);
      const name = names[rule][lang];
      const status = enabled ? vi ? "Đã bật" : "Enabled" : vi ? "Đã tắt" : "Disabled";
      const threshold = rule in fields ? rule as ThresholdRule : undefined;
      const field = threshold && fields[threshold];
      const amount = field && value[field];
      const max = threshold && limits[threshold];
      const unit = rule === "route_incomplete" ? "m" : "s";
      const invalid = amount !== undefined && max !== undefined && !(amount > 0 && amount <= max);
      const toggle = () => {
        if (!onChange) return;
        const disabledChecks = enabled ? [...value.disabledChecks, rule] : value.disabledChecks.filter(id => id !== rule);
        onChange({ ...value, disabledChecks, ...(field && invalid ? { [field]: newDraft()[field] } : {}) });
      };
      return <div className="f5-rule" key={rule} data-enabled={enabled}>
        <div className="f5-description">
          <strong>{name}</strong>
          <p>{details[rule][lang]}</p>
        </div>
        {field && <div className="f5-measure">
          {onChange ? <input type="number" min={0} max={max} step="any" required name={field}
            aria-label={name + " (" + unit + ")"} disabled={!enabled} aria-invalid={invalid}
            aria-describedby={invalid ? field + "-error" : undefined}
            value={Number.isFinite(amount) ? amount : ""}
            onChange={e => onChange({ ...value, [field]: e.target.valueAsNumber })} />
            : <strong>{amount?.toLocaleString(vi ? "vi-VN" : "en-US", { maximumFractionDigits: 10 })}</strong>}
          <span>{unit}</span>
          {onChange && invalid && <small id={field + "-error"} role="alert">
            {vi ? "Nhập số lớn hơn 0 và tối đa " : "Enter a value above 0 and up to "}{max}.
          </small>}
        </div>}
        {onChange ? <button className="f5-toggle" type="button" role="switch" aria-label={name}
          aria-checked={enabled} onClick={toggle}><i aria-hidden="true" />{status}</button>
          : <span className="f5-status" data-active={enabled}>{status}</span>}
        <div className="f5-scene"><Flow5Scene rule={rule} value={invalid ? undefined : amount} vi={vi} /></div>
      </div>;
    })}
  </div>;
}
