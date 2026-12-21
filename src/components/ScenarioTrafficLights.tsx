import { useState } from "react";
import type { Lamp, signalProgram } from "../services/scenarioPlayback";
import type { TrafficSignal } from "../services/scenarioSignals";
import type { MapPoint } from "../services/teamMapGeometry";
import "./ScenarioTrafficLights.css";

const colors: Lamp[] = ["green", "yellow", "red"];
const labels = { green: ["Green", "Xanh"], yellow: ["Yellow", "Vàng"], red: ["Red", "Đỏ"] };

interface Props {
  signals: readonly TrafficSignal[];
  stateAt: ReturnType<typeof signalProgram>;
  time: number;
  vi: boolean;
  width: number;
  height: number;
  metresToPixels: number;
  screenPoint: (point: MapPoint) => MapPoint;
  focus: string;
  onSelect: (id: string) => void;
  onEdit?: (pole: TrafficSignal, color: Lamp, seconds?: number) => void;
}

// A small marker stays on the pole. Only the selected signal (or the next one
// ahead) expands so a junction with four controllers remains legible.
export function ScenarioTrafficLights({ signals, stateAt, time, vi, width, height, metresToPixels, screenPoint, focus, onSelect, onEdit }: Props) {
  const diameter = Math.min(17, Math.max(8, metresToPixels * 7));
  const visible = signals.map(pole => ({ pole, ...screenPoint(pole) }))
    .filter(({ x, y }) => x > 0 && y > 0 && x < width && y < height);
  const current = visible.find(({ pole }) => pole.id === focus);
  const light = current && stateAt(current.pole, time);
  const name = vi ? "Đèn giao thông" : "Traffic light";
  return <>
    {visible.map(({ pole, x, y }) => {
      const { color } = stateAt(pole, time);
      const title = name + " " + pole.id + " · " + labels[color][+vi];
      return <button type="button" key={pole.id} className="rc-light-pin" data-light={pole.id}
        aria-label={title} title={title} aria-pressed={pole.id === focus}
        data-color={color} style={{ left: x, top: y, width: diameter, height: diameter }} onClick={() => onSelect(pole.id)} />;
    })}
    {current && light && <div role="group" aria-label={name + " " + current.pole.id} data-color={light.color}
      className="rc-light-display" style={{
        left: Math.max(6, Math.min(width - 154, current.x - 74)),
        top: current.y >= 138 ? current.y - 83 : current.y + 28,
      }}>
      <Countdown key={current.pole.id + "/" + time + "/" + light.color + "/" + light.seconds}
        seconds={light.seconds} vi={vi} onEdit={onEdit ? seconds => onEdit(current.pole, light.color, seconds) : undefined} />
      {colors.map(color => <button key={color} type="button" aria-pressed={color === light.color}
        data-color={color} aria-label={labels[color][+vi]} title={labels[color][+vi]}
        disabled={!onEdit} onClick={() => onEdit?.(current.pole, color)} />)}
    </div>}
  </>;
}

function Countdown({ seconds, vi, onEdit }: { seconds: number; vi: boolean; onEdit?: (seconds: number) => void }) {
  const [draft, setDraft] = useState(String(seconds));
  const valid = Number(draft) === seconds || (/^\d{1,3}$/.test(draft) && Number(draft) > 0);
  const label = vi ? "Số giây còn lại" : "Remaining seconds";
  if (!onEdit) return <output aria-label={label}>{seconds}</output>;
  return <input type="text" inputMode="numeric" autoComplete="off" maxLength={3}
    aria-label={label} title={label} value={draft} aria-invalid={!valid}
    onFocus={e => e.currentTarget.select()}
    onChange={e => setDraft(e.currentTarget.value.replace(/\D/g, "").slice(0, 3))}
    onKeyDown={e => {
      if (e.key === "Escape" || e.key === "Enter") {
        e.stopPropagation();
        e.preventDefault();
        if (e.key === "Escape") e.currentTarget.value = String(seconds);
        e.currentTarget.blur();
      }
    }}
    onBlur={e => {
      const value = Number(e.currentTarget.value);
      if (valid && value !== seconds) onEdit(value);
      else setDraft(String(seconds));
    }} />;
}
