import { useLayoutEffect, useRef, useState } from "react";
import { useLocale } from "../localeContext";
import { flow2Features, type CampaignRanking, type RankedScenario } from "../services/flow2Ranking";
import { isOracleCheckEnabled } from "../services/teamScenarioOracle";
import { CampaignOracle } from "./CampaignOracle";
import { Icon } from "./Icon";
import "./CampaignAnalysis.css";

export type AnalysisProgress = { step: number; confirmed: number };
type Props = CampaignRanking & {
  campaign: AnalysisProgress & { name: string; published: boolean };
  unlockedStep: number;
  onChange: (next: AnalysisProgress) => void;
  onSave: () => void;
  onPublish: () => void;
  onRecalculate: () => void;
  demo?: boolean;
  pending?: boolean;
};

function format(value: number | null, digits = 3) {
  return value == null ? "—" : Number(value.toFixed(digits));
}

function ScenarioName({ scenario }: { scenario: RankedScenario }) {
  return <th scope="row"><span className="cm-letter">{scenario.id}</span>{scenario.name}</th>;
}

function Vectors({ scenarios, analysis, oracle, scaled }: CampaignRanking & { scaled: boolean }) {
  const vi = useLocale().locale === "vi";
  const checks = {
    collision: vi ? "Va chạm" : "Collision",
    lane_invasion: vi ? "Lấn làn" : "Lane invasion",
    red_light: vi ? "Vi phạm đèn tín hiệu" : "Traffic light violation",
    freezing: vi ? "Xe bị kẹt" : "Freezing",
  };
  const seconds = vi ? "Giây · ước tính" : "Seconds · est.";
  const descriptions = {
    speedLimitKmh: [vi ? "Giới hạn tốc độ" : "Speed limit", "km/h"],
    peakSharedVehicles: [vi ? "Số xe NPC cùng lúc tối đa" : "Peak concurrent NPCs", vi ? "Cùng làn và hướng với Ego · ước tính" : "Ego’s lane and direction · est."],
    minTtcS: [vi ? "TTC nhỏ nhất" : "Min. TTC", seconds],
    lightOverrideCount: [vi ? "Ép đổi đèn" : "Light overrides", vi ? "Số lệnh" : "Commands"],
    frontObjectSeconds: [vi ? "Vật cản trong 10 m phía trước" : "Object within 10 m ahead", seconds],
  };
  const features = flow2Features.map(({ key, checks }, i) => {
    const [label, unit] = descriptions[key];
    const off = analysis.excludedByOracle?.[i] ?? false;
    return { key, checks, label, unit, off, className: off ? "cm-oracle-off" : undefined };
  });
  const excluded = features.filter((feature, col) => !feature.off && !analysis.active[col]).map(f => f.label);
  const available = features.filter(f => !f.off).length;
  const offLabel = vi ? "Oracle đã tắt" : "Disabled by Oracle";
  const warnings = scenarios.filter(s => s.warnings.length);
  const title = scaled ? (vi ? "Giá trị chuẩn hóa" : "Normalized values") : (vi ? "Vector kịch bản" : "Scenario vectors");
  return <>
    <div className="cm-row">
      <h2>{title}</h2>
      <small>{scenarios.length} {vi ? "kịch bản" : scenarios.length === 1 ? "scenario" : "scenarios"} · {available} / {features.length} {vi ? "đặc trưng được bật" : "features enabled"}</small>
    </div>
    <div className="cm-scroll">
      <table className="cm-table cm-vectors" aria-label={title}>
        <thead>
          <tr className="cm-violations">
            <th scope="row">{vi ? "Vi phạm có thể xảy ra" : "Potential violations"}</th>
            {features.map(feature => <td key={feature.key} className={feature.className}>
              {feature.checks.map((id, i) => <span key={id}>
                {i > 0 && " · "}
                {oracle && !isOracleCheckEnabled(oracle, id)
                  ? <s title={offLabel}>{checks[id]}</s> : checks[id]}
              </span>)}
            </td>)}
          </tr>
          <tr>
            <th scope="col">{vi ? "Kịch bản" : "Scenario"}</th>
            {features.map(({ key, label, unit, off, className }, col) =>
              <th scope="col" key={key} className={className ?? (scaled && !analysis.active[col] ? "cm-excluded" : undefined)}>
                {label}{off ? <small>{offLabel}</small> : !scaled && <small>{unit}</small>}
              </th>)}
          </tr>
        </thead>
        <tbody>{scenarios.map((scenario, i) => <tr key={scenario.id}>
          <ScenarioName scenario={scenario} />
          {(scaled ? analysis.normalized[i] : scenario.values).map((value, col) =>
            <td key={col} className={features[col].className}>{!scaled && value == null ? <small>{vi ? "Thiếu dữ liệu" : "Missing"}</small> : format(value)}</td>)}
        </tr>)}</tbody>
        {scaled && <tfoot><tr>
          <th scope="row">{vi ? "Khoảng gốc" : "Original min–max"}</th>
          {analysis.min.map((value, i) => <td key={i} className={features[i].className}>
            {features[i].off ? "—" : <>{format(value)} – {format(analysis.max[i])}</>}
          </td>)}
        </tr></tfoot>}
      </table>
    </div>
    {available < features.length && <small className="cm-oracle-note">
      {vi ? "Cột màu xám không tham gia chuẩn hóa và tính khoảng cách. Cột dùng chung vẫn được tính nếu còn quy tắc liên quan đang bật."
        : "Gray columns are excluded from normalization and distance. Shared columns count while at least one related rule is enabled."}
    </small>}
    {!analysis.active.some(Boolean) && <small>
      {vi ? "Không còn cột nào để tính khoảng cách. Độ đa dạng bằng 0, thứ tự chỉ dựa trên rủi ro."
        : "No features contribute to distance. Diversity is zero, so only risk determines the order."}
    </small>}
    {!scaled && !features[0].off && scenarios.some(s => s.values[0] == null) && <small>
      {vi ? "Thiếu giới hạn tốc độ nên cả chiến dịch bỏ qua cột này khi tính khoảng cách. Hãy lưu lại kịch bản, xuất bản và chọn phiên bản mới."
        : "A missing speed limit excludes this column from all campaign distances. Save and republish the affected scenarios, then select the new versions."}
    </small>}
    {scaled && excluded.length > 0 && <small>
      {vi ? "Không tính vào khoảng cách do thiếu dữ liệu hoặc cùng giá trị" : "Excluded from distance due to missing or constant values"}
      {" · "}{excluded.join(", ")}
    </small>}
    {!scaled && warnings.length > 0 && <details className="cm-warnings">
      <summary>{vi ? "Ghi chú dữ liệu" : "Data notes"} ({warnings.length})</summary>
      {warnings.map(s => <p key={s.id}><strong>{s.id} · {s.name}</strong> — {s.warnings.join(" · ")}</p>)}
    </details>}
  </>;
}

function DiversityAndRisk({ scenarios, analysis }: CampaignRanking) {
  const vi = useLocale().locale === "vi";
  const distanceTitle = vi ? "Khoảng cách Euclid" : "Euclidean distance";
  const riskTitle = vi ? "Rủi ro theo kịch bản" : "Risk by scenario";
  return <div className="cm-split">
    <section>
      <h2>{distanceTitle}</h2>
      <div className="cm-scroll">
        <table className="cm-table cm-distances" aria-label={distanceTitle}>
          <thead><tr><th aria-label={vi ? "Kịch bản" : "Scenario"} />
            {scenarios.map(s => <th scope="col" key={s.id} title={s.name}>{s.id}</th>)}
          </tr></thead>
          <tbody>{scenarios.map((s, i) => <tr key={s.id}>
            <th scope="row" title={s.name}>{s.id}</th>
            {analysis.distances[i].map((value, col) => <td key={col}>{format(value)}</td>)}
          </tr>)}</tbody>
        </table>
      </div>
    </section>
    <section>
      <h2>{riskTitle}</h2>
      <div className="cm-scroll">
        <table className="cm-table" aria-label={riskTitle}>
          <thead><tr>
            <th>{vi ? "Kịch bản" : "Scenario"}</th><th>{vi ? "Đạt" : "Pass"}</th>
            <th>{vi ? "Lỗi" : "Fail"}</th><th>{vi ? "Rủi ro" : "Risk"}</th>
          </tr></thead>
          <tbody>{scenarios.map((s, i) => <tr key={s.id} className={i === analysis.order[0].index ? "cm-winner" : ""}>
            <ScenarioName scenario={s} />
            <td>{s.pass}</td><td>{s.fail}</td>
            <td>{format(analysis.risks[i])}{s.isDefault && " *"}</td>
          </tr>)}</tbody>
        </table>
      </div>
      {scenarios.some(s => s.isDefault) &&
        <small>{vi ? "* Chưa có lịch sử · Rủi ro mặc định 0.5" : "* No history · Default risk 0.5"}</small>}
    </section>
  </div>;
}

function PriorityList({ scenarios, analysis, confirmed }: CampaignRanking & { confirmed: number }) {
  const vi = useLocale().locale === "vi";
  const nextTitle = vi ? "Kịch bản tiếp theo" : "Next scenario";
  const finalTitle = vi ? "Danh sách cuối" : "Final list";
  const candidates = analysis.rounds[confirmed];
  return <>
    <div className="cm-row">
      <h2>{finalTitle}</h2><small>{confirmed} / {scenarios.length}</small>
    </div>
    <ol className="cm-final" aria-label={finalTitle}>
      {analysis.order.slice(0, confirmed).map(({ index, score }, rank) =>
        <li key={index}>
          <strong aria-hidden="true">{rank + 1}</strong>
          <span>{scenarios[index].name}</span>
          <span>{rank ? format(score, 4) : vi ? "Kịch bản đầu tiên" : "First scenario"}</span>
        </li>)}
    </ol>
    {candidates && <>
      <div className="cm-row">
        <h2>{nextTitle}</h2>
        <small>{vi ? "55% rủi ro · 45% đa dạng" : "55% risk · 45% diversity"}</small>
      </div>
      <div className="cm-scroll">
        <table className="cm-table" aria-label={nextTitle}>
          <thead><tr>
            <th>{vi ? "Kịch bản" : "Scenario"}</th><th>{vi ? "Rủi ro" : "Risk"}</th>
            <th>{vi ? "Khoảng cách trung bình" : "Mean distance"}</th><th>{vi ? "Điểm" : "Score"}</th>
          </tr></thead>
          <tbody>{candidates.map(({ index, diversity, score }) =>
            <tr key={index} className={index === analysis.accepted[confirmed][0] ? "cm-winner" : ""}>
              <ScenarioName scenario={scenarios[index]} />
              <td>{format(analysis.risks[index])}</td><td>{format(diversity)}</td><td>{format(score, 4)}</td>
            </tr>)}</tbody>
        </table>
      </div>
    </>}
  </>;
}

export function CampaignAnalysis({ campaign, unlockedStep, scenarios, analysis, oracle, onChange, onSave, onPublish,
  onRecalculate, demo, pending }: Props) {
  const vi = useLocale().locale === "vi";
  const labels = vi ? ["Vector", "Min–max", "Đa dạng và rủi ro", "Xếp ưu tiên"]
    : ["Vector", "Min–max", "Diversity & risk", "Prioritization"];
  const { step, confirmed, published } = campaign;
  const [waiting, setWaiting] = useState(false);
  const busy = waiting || pending === true;
  const timer = useRef<number | undefined>(undefined);
  useLayoutEffect(() => () => window.clearTimeout(timer.current), []);

  function processStep(action: () => void) {
    if (busy || timer.current !== undefined) return;
    // Simulate latency only for the local demo. Live transitions use the already ranked response.
    if (!demo) return action();
    setWaiting(true);
    timer.current = window.setTimeout(() => {
      timer.current = undefined;
      setWaiting(false);
      action();
    }, 650);
  }
  function move(target: number) {
    if (target !== step) processStep(() => onChange({ step: target, confirmed }));
  }
  const next = analysis.accepted[confirmed];
  const pair = next?.length === 2;
  const first = next && scenarios[next[0]].name;
  const second = pair && scenarios[next[1]].name;
  const question = !confirmed ? (vi ? `Bắt đầu với ${first}?` : `Start with ${first}?`)
    : pair ? (vi ? `Thêm ${first} và ${second} theo thứ tự này?` : `Add ${first} and ${second} in this order?`)
    : (vi ? `Thêm ${first} vào danh sách cuối?` : `Add ${first} to the final list?`);
  const confirm = next && <div className="cm-row cm-confirm">
    <strong>{question}</strong>
    <div className="cm-actions">
      <button className="btn btn-light" onClick={() => processStep(onRecalculate)}>{vi ? "Tính lại" : "Calculate again"}</button>
      <button className="btn btn-primary" onClick={() =>
        processStep(() => onChange({ step: 3, confirmed: confirmed + next.length }))}>{vi ? "Có" : "Yes"}</button>
    </div>
  </div>;
  const save = !published && <button className="btn btn-light" onClick={onSave}>{vi ? "Lưu" : "Save"}</button>;

  return <><section className="cm-analysis" aria-label={campaign.name}>
    <div className="cm-steps" role="group" aria-label={vi ? "Các bước phân tích" : "Analysis steps"}>
      {labels.map((label, index) => <button key={index} disabled={busy || index > unlockedStep}
        aria-current={step === index ? "step" : undefined} onClick={() => move(index)}>
        <span aria-hidden="true">{index < unlockedStep ? <Icon name="check" size={14} /> : index + 1}</span>{label}
      </button>)}
    </div>
    {busy && <div className="cm-loading" role="status">
      <i className="button-spinner" aria-hidden="true" />{vi ? "Đang xử lý…" : "Processing…"}
    </div>}
    <fieldset className="cm-body" aria-label={labels[step]} disabled={busy} aria-busy={busy}>
      {step < 2 && <>
        <Vectors scenarios={scenarios} analysis={analysis} oracle={oracle} scaled={step === 1} />
        <div className="cm-actions">{save}
          <button className="btn btn-primary" onClick={() => move(step + 1)}>
            {labels[step + 1]}<Icon name="arrow-right" size={16} />
          </button>
        </div>
      </>}
      {step === 2 && <>
        <DiversityAndRisk scenarios={scenarios} analysis={analysis} />
        {confirmed ? <div className="cm-actions">
          <button className="btn btn-primary" onClick={() => move(3)}>{labels[3]}<Icon name="arrow-right" size={16} /></button>
        </div> : confirm}
      </>}
      {step === 3 && <>
        <PriorityList scenarios={scenarios} analysis={analysis} confirmed={confirmed} />
        {next ? confirm : published ? <strong className="cm-published"><Icon name="circle-check" size={17} />
          {vi ? "Đã xuất bản trong bản mẫu" : "Published in demo"}</strong>
          : <div className="cm-actions">
            {!demo && <button className="btn btn-light" onClick={onRecalculate}>{vi ? "Tính lại" : "Calculate again"}</button>}
            {save}
            <button className="btn btn-primary" onClick={onPublish}>{vi ? "Xuất bản" : "Publish"}</button>
          </div>}
      </>}
    </fieldset>
  </section>
    {oracle && <CampaignOracle oracle={oracle} />}
  </>;
}
