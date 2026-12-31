import { useLocale } from "../localeContext";
import type { OracleConfig } from "../services/teamOperations";
import type { PlaybackRisk } from "../services/scenarioPreviewRisk";
import { isOracleCheckEnabled } from "../services/teamScenarioOracle";
import { Icon } from "./Icon";
import "./TeamScenarioOracleRules.css";

const checks = [
  { id: "collision", name: "Collision", vi: "Va chạm",
    detail: "Detects vehicle collisions.", detailVi: "Phát hiện va chạm của xe." },
  { id: "lane_invasion", name: "Lane invasion", vi: "Lấn làn",
    detail: "Detects crossing a single or double solid line.", detailVi: "Phát hiện cắt vạch liền đơn hoặc đôi." },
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

type Props = { oracle: OracleConfig; violations?: readonly PlaybackRisk[] };

export function TeamScenarioOracleRules({ oracle, violations = [] }: Props) {
  const { locale } = useLocale();
  const t = (en: string, vi: string) => locale === "vi" ? vi : en;
  const format = new Intl.NumberFormat(locale === "vi" ? "vi-VN" : "en-US", { maximumFractionDigits: 12 });
  const seconds = new Intl.NumberFormat(locale === "vi" ? "vi-VN" : "en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const rows = checks.map(check => {
    const enabled = isOracleCheckEnabled(oracle, check.id);
    const at = enabled ? violations.find(event => event.kind === check.id)?.at : undefined;
    return { check, enabled, at };
  }).sort((a, b) => (b.at ?? -1) - (a.at ?? -1));

  return (
    <ul className="scenario-oracle-rules" aria-label={t("Oracle rules", "Quy tắc Oracle")} aria-live="polite">
      {rows.map(({ check, enabled, at }) => {
        const name = t(check.name, check.vi);
        const state = enabled ? t("Enabled", "Bật") : t("Disabled", "Tắt");

        return (
          <li key={check.id} title={t(check.detail, check.detailVi)} data-violation={at !== undefined}>
            <div className="scenario-oracle-rule-name">
              <strong>{name}</strong>
              {at !== undefined && <span className="scenario-oracle-hit">
                <Icon name="warning" size={14} />
                {t("Violation", "Vi phạm")} · {seconds.format(at)} {t("s", "giây")}
              </span>}
            </div>
            <div className="scenario-oracle-rule-setting">
              {"threshold" in check && Number.isFinite(oracle[check.threshold]) && <strong className="scenario-oracle-rule-threshold">
                {format.format(oracle[check.threshold])} {t(check.unit, check.unitVi)}
              </strong>}
              <span className="scenario-oracle-rule-state" data-enabled={enabled}>{state}</span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
