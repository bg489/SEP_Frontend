import { useLayoutEffect, useRef, type ReactNode } from "react";
import { useLocale } from "../localeContext";
import type { OracleConfig } from "../services/teamOperations";
import { isOracleCheckEnabled, type OracleFrame } from "../services/teamScenarioOracle";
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
    detail: "Checks the goal at the end of the run. Timing out behind a stopped scenario actor is a warning.",
    detailVi: "Kiểm tra đích khi kết thúc. Nếu xe đang dừng sau đối tượng của kịch bản lúc hết giờ thì chỉ cảnh báo.",
    threshold: "routeGoalToleranceM", unit: "m", unitVi: "m" },
  { id: "freezing", name: "Vehicle freezing", vi: "Xe đứng yên quá lâu",
    detail: "After warmup, a continuous stop outside the goal radius beyond the time limit fails the run, even behind another vehicle. A red light, stopped pedestrian or static obstacle in the way resets the timer.",
    detailVi: "Sau khi khởi động, xe dừng liên tục ngoài bán kính đích quá ngưỡng sẽ nhận FAIL kể cả khi bị xe khác chắn đường. Bộ đếm về 0 khi xe chờ đèn đỏ, người đi bộ đứng chắn hoặc vật cản tĩnh.",
    threshold: "freezingMaxStillS", unit: "s", unitVi: "giây" },
] as const;

type Props = { oracle: OracleConfig } & Partial<OracleFrame>;

function useRuleMotion<T extends HTMLUListElement | HTMLDListElement>(order: string) {
  const list = useRef<T>(null);
  const positions = useRef(new Map<HTMLElement, number>());

  useLayoutEffect(() => {
    if (!list.current?.animate) return;
    const items = Array.from(list.current.querySelectorAll<HTMLElement>(":scope > *"));
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const moves = items.map(item => {
      const before = positions.current.get(item);
      if (before === undefined || reduceMotion) return 0;
      // A second seek can interrupt a slide. Start from the visible position.
      const transform = getComputedStyle(item).transform;
      const offset = transform === "none" ? 0 : new DOMMatrixReadOnly(transform).m42;
      return before + offset - item.offsetTop;
    });
    const measure = () => {
      positions.current = new Map(items.map(item => [item, item.offsetTop]));
    };
    measure();
    items.forEach((item, index) => {
      item.getAnimations().find(animation => animation.id === "rule-slide")?.cancel();
      const distance = moves[index];
      if (Math.abs(distance) < 0.5) return;
      const zIndex = distance > 0 ? 2 : 1;
      item.animate([
        { transform: `translateY(${distance}px)`, zIndex },
        { transform: "translateY(0px)", zIndex },
      ], { id: "rule-slide", duration: 340, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
    });
    // Wrapped labels can change the resting positions on narrow screens.
    const observer = new ResizeObserver(measure);
    items.forEach(item => observer.observe(item));
    return () => observer.disconnect();
  }, [order]);

  return list;
}

export function OracleVersion({ oracle }: { oracle: OracleConfig }) {
  const vi = useLocale().locale === "vi";
  const name = oracle.name.trim().replace(/\s+(?:·\s*)?v(\d+)$/i,
    (suffix, version) => version === String(oracle.version) ? "" : suffix);
  return <dl className="team-oracle-version">
    <div><dt>{vi ? "Tên" : "Name"}</dt><dd translate="no">{name || "Oracle"}</dd></div>
    <div><dt>{vi ? "Phiên bản" : "Version"}</dt><dd>{oracle.version}</dd></div>
  </dl>;
}

export function OracleSummary({ note, ...props }: Props & { note: string }) {
  return <div className="team-oracle-summary">
    <OracleVersion oracle={props.oracle} />
    <p className="team-condition-note">{note}</p>
    <TeamScenarioOracleRules {...props} />
  </div>;
}

export type VisibleOracleCheck = (typeof checks)[number]["id"];
export type OracleReading = {
  tone: "disabled" | "pending" | "clear" | "danger" | "warning";
  triggeredAt?: number;
  note?: ReactNode;
  value?: ReactNode;
  status: string;
};

/** The simulation and CARLA use the same visible rows, even for older Oracles with extra checks. */
export function OracleReadings({ oracle, reading, className = "" }: {
  oracle: OracleConfig; reading: (id: VisibleOracleCheck) => OracleReading; className?: string;
}) {
  const vi = useLocale().locale === "vi";
  const rows = checks.map(check => {
    const result: OracleReading = isOracleCheckEnabled(oracle, check.id) ? reading(check.id)
      : { tone: "disabled", status: vi ? "Tắt" : "Disabled" };
    return { check, ...result };
  }).sort((a, b) => (b.triggeredAt ?? -1) - (a.triggeredAt ?? -1));
  const list = useRuleMotion<HTMLDListElement>(rows.map(row => row.check.id).join(","));
  return <dl ref={list} className={`oracle-readings ${className}`} aria-label={vi ? "Quy tắc Oracle" : "Oracle rules"}>
    {rows.map(({ check, tone, status, value, note }) =>
      <div key={check.id} data-check={check.id} data-tone={tone} title={vi ? check.detailVi : check.detail}>
        <dt>{vi ? check.vi : check.name}
          {"threshold" in check && <small>{oracle[check.threshold]} {vi ? check.unitVi : check.unit}</small>}
          {note}
        </dt>
        <dd>{value}<b>{status}</b></dd>
      </div>)}
  </dl>;
}

export function TeamScenarioOracleRules({ oracle, violations = [], freezing }: Props) {
  const { locale } = useLocale();
  const t = (en: string, vi: string) => locale === "vi" ? vi : en;
  const format = new Intl.NumberFormat(locale === "vi" ? "vi-VN" : "en-US", { maximumFractionDigits: 12 });
  const seconds = new Intl.NumberFormat(locale === "vi" ? "vi-VN" : "en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const rows = checks.map(check => {
    const enabled = isOracleCheckEnabled(oracle, check.id);
    const at = enabled ? violations.find(event => event.kind === check.id)?.at : undefined;
    const timer = enabled && check.id === "freezing" && at === undefined ? freezing : undefined;
    return { check, enabled, at, timer, triggeredAt: at ?? timer?.since ?? -1 };
  }).sort((a, b) => b.triggeredAt - a.triggeredAt);
  const list = useRuleMotion<HTMLUListElement>(rows.map(row => row.check.id).join(","));

  return (
    <ul ref={list} className="scenario-oracle-rules" aria-label={t("Oracle rules", "Quy tắc Oracle")} aria-live="polite">
      {rows.map(({ check, enabled, at, timer }) => {
        const name = t(check.name, check.vi);
        const state = enabled ? t("Enabled", "Bật") : t("Disabled", "Tắt");

        return (
          <li key={check.id} title={t(check.detail, check.detailVi)} data-violation={at !== undefined} data-counting={!!timer}>
            <div className="scenario-oracle-rule-name">
              <strong>{name}</strong>
              {timer && <span className="scenario-oracle-hit" role="timer" aria-live="off">
                <Icon name="clock" size={14} />
                {t("Counting", "Đang đếm")} · {seconds.format(timer.seconds)} {t("s", "giây")}
              </span>}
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
