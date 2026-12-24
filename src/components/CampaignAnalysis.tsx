import { useLayoutEffect, useRef, useState } from "react";
import { useLocale } from "../localeContext";
import { analyzeCampaign, demoScenarios, type DemoCampaign, type DemoScenario } from "../services/campaignDemo";
import { Icon } from "./Icon";
import "./CampaignAnalysis.css";

type Analysis = ReturnType<typeof analyzeCampaign>;
type AnalysisProps = { scenarios: DemoScenario[]; analysis: Analysis };
type Props = {
  campaign: DemoCampaign;
  unlockedStep: number;
  onChange: (next: DemoCampaign) => void;
  onSave: () => void;
  onPublish: () => void;
  onNotify: (message: string) => void;
};

function format(value: number, digits = 3) {
  return Number(value.toFixed(digits));
}

function ScenarioName({ scenario }: { scenario: DemoScenario }) {
  return <th scope="row"><span className="cm-letter">{scenario.id}</span>{scenario.name}</th>;
}

function Vectors({ scenarios, analysis, scaled }: AnalysisProps & { scaled: boolean }) {
  const vi = useLocale().locale === "vi";
  const collision = vi ? "Va chạm" : "Collision";
  const seconds = vi ? "Giây · ước tính" : "Seconds · est.";
  const features = [
    [vi ? "Giới hạn tốc độ" : "Speed limit", "km/h", collision],
    [vi ? "Số xe NPC cùng lúc tối đa" : "Peak concurrent NPCs", vi ? "Cùng làn và hướng với Ego · ước tính" : "Ego’s lane and direction · est.",
      vi ? "Va chạm · Lấn làn" : "Collision · Lane invasion"],
    [vi ? "TTC nhỏ nhất" : "Min. TTC", seconds, collision],
    [vi ? "Ép đổi đèn" : "Light overrides", vi ? "Số lệnh" : "Commands",
      vi ? "Vi phạm đèn tín hiệu" : "Traffic light violation"],
    [vi ? "Vật cản trong 10 m phía trước" : "Object within 10 m ahead", seconds,
      vi ? "Va chạm · Xe bị kẹt" : "Collision · Freezing"],
  ];
  const title = scaled ? (vi ? "Giá trị chuẩn hóa" : "Normalized values") : (vi ? "Vector kịch bản" : "Scenario vectors");
  return <>
    <div className="cm-row">
      <h2>{title}</h2>
      <small>{scenarios.length} {vi ? "kịch bản" : scenarios.length === 1 ? "scenario" : "scenarios"} · {features.length} {vi ? "đặc trưng" : "features"}</small>
    </div>
    <div className="cm-scroll">
      <table className="cm-table cm-vectors" aria-label={title}>
        <thead>
          <tr className="cm-violations">
            <th scope="row">{vi ? "Vi phạm có thể xảy ra" : "Potential violations"}</th>
            {features.map(([label, , risk]) => <td key={label}>{risk}</td>)}
          </tr>
          <tr>
            <th scope="col">{vi ? "Kịch bản" : "Scenario"}</th>
            {features.map(([label, unit]) => <th scope="col" key={label}>{label}{!scaled && <small>{unit}</small>}</th>)}
          </tr>
        </thead>
        <tbody>{scenarios.map((scenario, i) => <tr key={scenario.id}>
          <ScenarioName scenario={scenario} />
          {(scaled ? analysis.normalized[i] : scenario.values).map((value, col) =>
            <td key={col}>{format(value)}</td>)}
        </tr>)}</tbody>
        {scaled && <tfoot><tr>
          <th scope="row">{vi ? "Khoảng gốc" : "Original min–max"}</th>
          {analysis.min.map((value, i) => <td key={i}>{format(value)} – {format(analysis.max[i])}</td>)}
        </tr></tfoot>}
      </table>
    </div>
  </>;
}

function DiversityAndRisk({ scenarios, analysis }: AnalysisProps) {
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
            <td>{format(analysis.risks[i])}{s.pass + s.fail === 0 && " *"}</td>
          </tr>)}</tbody>
        </table>
      </div>
      {scenarios.some(s => s.pass + s.fail === 0) &&
        <small>{vi ? "* Chưa có lịch sử · Rủi ro mặc định 0.5" : "* No history · Default risk 0.5"}</small>}
    </section>
  </div>;
}

function PriorityList({ scenarios, analysis, confirmed }: AnalysisProps & { confirmed: number }) {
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
          <tbody>{candidates.map(({ index, diversity, score }, rank) =>
            <tr key={index} className={rank === 0 ? "cm-winner" : ""}>
              <ScenarioName scenario={scenarios[index]} />
              <td>{format(analysis.risks[index])}</td><td>{format(diversity)}</td><td>{format(score, 4)}</td>
            </tr>)}</tbody>
        </table>
      </div>
    </>}
  </>;
}

export function CampaignAnalysis({ campaign, unlockedStep, onChange, onSave, onPublish, onNotify }: Props) {
  const vi = useLocale().locale === "vi";
  const labels = vi ? ["Vector", "Min–max", "Đa dạng và rủi ro", "Xếp ưu tiên"]
    : ["Vector", "Min–max", "Diversity & risk", "Prioritization"];
  const { step, confirmed, published, scenarioIds } = campaign;
  const scenarios = scenarioIds.map(id => demoScenarios.find(s => s.id === id)!);
  const analysis = analyzeCampaign(scenarios);
  const [busy, setBusy] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  // This component is keyed by campaign. Cancel outstanding mock work when switching.
  useLayoutEffect(() => () => window.clearTimeout(timer.current), []);
  function processStep(nextCampaign: DemoCampaign, message?: string) {
    if (timer.current !== undefined) return;
    setBusy(true);
    timer.current = window.setTimeout(() => {
      timer.current = undefined;
      setBusy(false);
      onChange(nextCampaign);
      if (message) onNotify(message);
    }, 650);
  }
  function move(target: number) {
    if (target !== step) processStep({ ...campaign, step: target });
  }
  const next = analysis.rounds[confirmed];
  const pair = confirmed > 0 && next?.length === 2;
  const first = next && scenarios[next[0].index].name;
  const second = pair && scenarios[next[1].index].name;
  const question = !confirmed ? (vi ? `Bắt đầu với ${first}?` : `Start with ${first}?`)
    : pair ? (vi ? `Thêm ${first} và ${second} theo thứ tự này?` : `Add ${first} and ${second} in this order?`)
    : (vi ? `Thêm ${first} vào danh sách cuối?` : `Add ${first} to the final list?`);
  const confirm = <div className="cm-row cm-confirm">
    <strong>{question}</strong>
    <div className="cm-actions">
      <button className="btn btn-light" onClick={() => processStep(campaign,
        vi ? "Đã tính lại. Dữ liệu mẫu và thứ tự giữ nguyên." : "Recalculated with the same sample data. The order is unchanged."
      )}>{vi ? "Tính lại" : "Calculate again"}</button>
      <button className="btn btn-primary" onClick={() =>
        processStep({ ...campaign, step: 3, confirmed: confirmed + (pair ? 2 : 1) })}>{vi ? "Có" : "Yes"}</button>
    </div>
  </div>;
  const save = !published && <button className="btn btn-light" onClick={onSave}>{vi ? "Lưu" : "Save"}</button>;

  return <section className="cm-analysis" aria-label={campaign.name}>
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
        <Vectors scenarios={scenarios} analysis={analysis} scaled={step === 1} />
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
          : <div className="cm-actions">{save}
            <button className="btn btn-primary" onClick={onPublish}>{vi ? "Xuất bản" : "Publish"}</button>
          </div>}
      </>}
    </fieldset>
  </section>;
}
