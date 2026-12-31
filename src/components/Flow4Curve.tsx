import { useState } from "react";
import { usePages } from "../hooks/useFlow3Pages";
import { useLocale } from "../localeContext";
import { percent } from "../services/flow4Labels";
import type { OrderScore } from "../services/flow4Reports";
import "./Flow4Analysis.css";

const ticks = [0, 20, 40, 60, 80, 100];

export function Flow4Curve({ proposed, random }: { proposed: OrderScore; random: OrderScore }) {
  const vi = useLocale().locale === "vi";
  const [active, setActive] = useState<number>();
  const n = proposed.rows.length;
  const m = proposed.first.length;
  const { rows, offset, pager } = usePages(proposed.curve, 7);
  const title = vi ? "Đường cong phát hiện tích lũy" : "Cumulative Detection Curve";
  const proposedLabel = vi ? "Thứ tự đề xuất" : "Proposed Order";
  const randomLabel = vi ? "Thứ tự ngẫu nhiên" : "Random Order";
  const x = (i: number) => 50 + i / n * 430;
  const y = (count: number) => 240 - count / m * 216;
  const ratio = (count: number) => <>{count}/{m} <b>= {percent(count / m, vi)}</b></>;

  return <section className="f3-card f4-curve" aria-label={title}>
    <div className="cm-row">
      <h3>{title}</h3>
      <span className="cm-badge">{vi ? m + " loại vi phạm" : m + (m === 1 ? " distinct violation" : " distinct violations")}</span>
    </div>
    {!m ? <p className="f4-note">{vi ? "Tất cả kịch bản đều đạt. Không có vi phạm để vẽ đường cong."
      : "All scenarios passed. There are no violations to plot."}</p> :
      <div className="f4-curve-layout">
        <div className="f4-points">
          <div className="f3-table">
            <table aria-label={title}>
              <thead><tr>
                <th>{vi ? "Thứ tự" : "Order"}</th><th>X</th>
                <th data-kind="proposed">Y · {proposedLabel}</th>
                <th data-kind="random">Y · {randomLabel}</th>
              </tr></thead>
              <tbody>{rows.map((count, index) => {
                const i = offset + index;
                return <tr key={i} data-active={active === i} onMouseEnter={() => setActive(i)}
                  onMouseLeave={() => setActive(undefined)} onFocus={() => setActive(i)} onBlur={() => setActive(undefined)} tabIndex={0}>
                  <td>{i + 1}</td><td>{percent((i + 1) / n, vi)}</td><td>{ratio(count)}</td><td>{ratio(random.curve[i])}</td>
                </tr>;
              })}</tbody>
            </table>
          </div>
          {pager}
        </div>
        <figure>
          <figcaption>
            <span className="f4-series" data-kind="proposed">{proposedLabel}</span>
            <span className="f4-series" data-kind="random">{randomLabel}</span>
          </figcaption>
          <svg className="f4-chart" viewBox="0 0 510 276" role="img" aria-label={title}>
            {ticks.map(t => <g key={t}>
              <line x1="50" x2="480" y1={240 - t * 2.16} y2={240 - t * 2.16} />
              <text x="40" y={244 - t * 2.16} textAnchor="end">{t}%</text>
              <text x={50 + t * 4.3} y="263" textAnchor="middle">{t}%</text>
            </g>)}
            <line x1="50" x2="50" y1="24" y2="240" />
            {active != null && <line x1={x(active + 1)} x2={x(active + 1)} y1="24" y2="240" className="f4-guide" />}
            {([["proposed", proposed], ["random", random]] as const).map(([key, score]) =>
              <g key={key} data-kind={key}>
                <polyline points={[0, ...score.curve].map((v, i) => x(i) + "," + y(v)).join(" ")}
                  fill="none" stroke="currentColor" strokeWidth="3" strokeLinejoin="round"
                  strokeDasharray={key === "random" ? "7 4" : undefined} />
                {score.curve.map((v, i) => <circle key={i} cx={x(i + 1)} cy={y(v)}
                  r={(key === "random" ? 3.5 : 5) + (i === active ? 2 : 0)}
                  stroke="currentColor" strokeWidth="2" fill={key === "random" ? "white" : "currentColor"} />)}
              </g>)}
            {proposed.rows.map(({ id }, i) => <rect key={id} x={x(i + 0.5)} y="14" width={430/n} height="232"
              fill="transparent" onMouseEnter={() => setActive(i)} onMouseLeave={() => setActive(undefined)}>
              <title>{percent((i + 1) / n, vi)} — {proposedLabel} {percent(proposed.curve[i] / m, vi)}, {randomLabel} {percent(random.curve[i] / m, vi)}</title>
            </rect>)}
          </svg>
          <p>{vi ? "X là tỷ lệ kịch bản đã chạy. Y là tỷ lệ loại vi phạm đã phát hiện." :
            "X is the share of scenarios run. Y is the share of distinct violations detected."}</p>
        </figure>
      </div>}
  </section>;
}
