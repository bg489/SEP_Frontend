import { useLocale } from "../localeContext";
import type { OracleConfig } from "../services/teamOperations";
import { isOracleCheckEnabled } from "../services/teamScenarioOracle";
import "./TeamScenarioOracleRules.css";

const checks = [
  { id: "collision", name: "Collision", vi: "Va chạm",
    detail: "Detects vehicle collisions.", detailVi: "Phát hiện va chạm của xe." },
  { id: "lane_invasion", name: "Lane invasion", vi: "Lấn làn",
    detail: "Detects crossing a single or double solid line.", detailVi: "Phát hiện cắt vạch liền đơn hoặc đôi." },
  { id: "ttc", name: "TTC", vi: "TTC",
    detail: "Flags a predicted time to collision below the threshold.", detailVi: "Cảnh báo khi thời gian dự kiến đến va chạm thấp hơn ngưỡng.",
    threshold: "ttcThresholdS", unit: "s", unitVi: "giây" },
  { id: "red_light", name: "Traffic-light violation", vi: "Vượt đèn đỏ",
    detail: "Detects running a red light.", detailVi: "Phát hiện xe vượt đèn đỏ." },
  { id: "route_incomplete", name: "Route incompletion", vi: "Chưa hoàn thành tuyến",
    detail: "The run fails if the vehicle is still outside the goal radius at timeout or completion.",
    detailVi: "Lần chạy nhận FAIL nếu xe vẫn ngoài bán kính đích khi hết giờ hoặc khi báo hoàn thành.",
    threshold: "routeGoalToleranceM", unit: "m", unitVi: "m" },
  { id: "freezing", name: "Vehicle freezing", vi: "Xe đứng yên quá lâu",
    detail: "After warmup, a continuous stop outside the goal radius beyond the time limit fails the run. The timer resets at a red light or when a stopped vehicle or pedestrian blocks the lane within 15 m ahead.",
    detailVi: "Sau khi khởi động, xe dừng liên tục ngoài bán kính đích quá ngưỡng sẽ nhận FAIL. Bộ đếm về 0 khi xe chờ đèn đỏ hoặc có xe hay người đi bộ đứng yên chắn cùng làn trong phạm vi 15 m phía trước.",
    threshold: "freezingMaxStillS", unit: "s", unitVi: "giây" },
] as const;

export function TeamScenarioOracleRules({ oracle }: { oracle: OracleConfig }) {
  const { locale } = useLocale();
  const t = (en: string, vi: string) => locale === "vi" ? vi : en;
  const format = new Intl.NumberFormat(locale === "vi" ? "vi-VN" : "en-US", { maximumFractionDigits: 12 });

  return (
    <ul className="scenario-oracle-rules" aria-label={t("Oracle rules", "Quy tắc Oracle")}>
      {checks.map(check => {
        const name = t(check.name, check.vi);
        const enabled = isOracleCheckEnabled(oracle, check.id);
        const state = enabled ? t("Enabled", "Bật") : t("Disabled", "Tắt");

        return (
          <li key={check.id} title={t(check.detail, check.detailVi)}>
            <strong>{name}</strong>
            <div className="scenario-oracle-rule-setting">
              {"threshold" in check
                ? <strong className="scenario-oracle-rule-threshold">{format.format(oracle[check.threshold])} {t(check.unit, check.unitVi)}</strong>
                : <input type="checkbox" aria-label={name} checked={enabled} disabled />}
              <span className="scenario-oracle-rule-state" data-enabled={enabled}>{state}</span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
