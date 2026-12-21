import { useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import type { DateRange } from "../services/scenarioDates";
import "./ScenarioActivityChart.css";

type ChartProps = {
  range: Pick<DateRange, "from" | "to">;
  published: number[];
  drafts: number[];
  vi: boolean;
};

const height = 276;
const top = 14;
const bottom = height - 32;
const hour = 3_600_000;
const green = "#13835b";
const amber = "#bd7417";

function cumulative(timestamps: number[], boundaries: number[]) {
  const sorted = [...timestamps].sort((a, b) => a - b);
  let count = 0;
  return boundaries.map(end => {
    while (count < sorted.length && sorted[count] < end) count++;
    return count;
  });
}

// Each sample includes completed local hours, days or months and the partial period up to now.
function samples({ range: { from, to }, published, drafts, vi }: ChartProps) {
  const start = new Date(from + "T00:00:00").getTime();
  const end = new Date(to + "T00:00:00").setHours(24);
  const until = Math.min(end, Date.now() + 1);
  const hourly = from === to;
  const monthly = end - start > 93 * 24 * hour;
  const boundaries = [start];
  let cursor = new Date(start);
  while (cursor.getTime() < until) {
    if (hourly) cursor = new Date(cursor.getTime() + hour);
    else if (monthly) cursor.setMonth(cursor.getMonth() + 1, 1);
    else cursor.setDate(cursor.getDate() + 1);
    boundaries.push(Math.min(cursor.getTime(), until));
  }
  const locale = vi ? "vi-VN" : "en-GB";
  const date = new Intl.DateTimeFormat(locale, hourly
    ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }
    : monthly ? { month: "short", year: from.slice(0, 4) !== to.slice(0, 4) ? "2-digit" : undefined }
      : { day: "numeric", month: "short" });
  const ready = cumulative(published, boundaries);
  const draft = cumulative(drafts, boundaries);
  return boundaries.map((time, i) => ({
    fraction: (time - start) / Math.max(1, until - start),
    label: hourly ? time === end ? "24:00" : date.format(time) : i ? date.format(time - 1) : "",
    published: ready[i], drafts: draft[i],
  }));
}

function ticks(max: number) {
  const size = Math.max(1, max / 5);
  const base = 10 ** Math.floor(Math.log10(size));
  const step = [1, 2, 5, 10].find(n => n * base >= size)! * base;
  return Array.from({ length: Math.max(2, Math.ceil((max || 4) / step)) + 1 }, (_, i) => i * step);
}

export function ScenarioActivityChart({ range, published, drafts, vi }: ChartProps) {
  const container = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(560);
  const [index, setIndex] = useState<number | null>(null);
  const { from, to } = range;
  const points = useMemo(() => samples({ range: { from, to }, published, drafts, vi }), [from, to, published, drafts, vi]);

  useLayoutEffect(() => {
    const node = container.current!;
    const measure = () => { if (node.clientWidth) setWidth(node.clientWidth); };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const last = points.length - 1;
  const current = Math.min(index ?? last, last);
  const selected = points[current];
  const levels = ticks(Math.max(points[last].published, points[last].drafts));
  const ceiling = levels[levels.length - 1];
  const left = 16 + String(ceiling).length * 8;
  const right = width - 7;
  const x = (i: number) => left + points[i].fraction * (right - left);
  const y = (value: number) => bottom - value / ceiling * (bottom - top);
  const series = [
    { key: "published", color: green, title: vi ? "Đã xuất bản" : "Published" },
    { key: "drafts", color: amber, title: vi ? "Bản nháp" : "Draft" },
  ] as const;
  const overlap = points.every(point => point.published === point.drafts);
  const label = selected.label || (vi ? "Bắt đầu" : "Start");

  function inspect(event: PointerEvent<HTMLDivElement>) {
    const offset = event.clientX - event.currentTarget.getBoundingClientRect().left;
    const closest = points.reduce((best, _, i) => Math.abs(x(i) - offset) < Math.abs(x(best) - offset) ? i : best, 0);
    setIndex(closest);
  }

  // Draw a monotone curve so a rising count never overshoots either neighbouring sample.
  function path(key: "published" | "drafts") {
    return points.map((point, i) => {
      if (!i) return `M${left} ${bottom}`;
      const mid = (x(i - 1) + x(i)) / 2;
      return `C${mid} ${y(points[i - 1][key])} ${mid} ${y(point[key])} ${x(i)} ${y(point[key])}`;
    }).join(" ");
  }

  const tickIndices: number[] = [];
  const gap = width < 380 && from.slice(0, 4) === to.slice(0, 4) ? 58 : 76;
  for (let i = 0; i < last; i++) {
    const previous = tickIndices.at(-1);
    if (points[i].label && right - x(i) >= gap && (previous === undefined || x(i) - x(previous) >= gap)) tickIndices.push(i);
  }
  tickIndices.push(last);
  return <div ref={container} className="scenario-activity-chart" role="slider" tabIndex={0}
    aria-label={vi ? "Số kịch bản tích lũy theo thời gian" : "Cumulative scenario counts over time"}
    aria-valuemin={0} aria-valuemax={last} aria-valuenow={current}
    aria-valuetext={[label, ...series.map(s => s.title + " " + selected[s.key])].join(", ")}
    onPointerMove={inspect} onPointerDown={inspect} onPointerLeave={() => setIndex(null)}
    onFocus={() => setIndex(i => i ?? last)} onBlur={() => setIndex(null)}
    onKeyDown={event => {
      switch (event.key) {
        case "ArrowLeft": case "ArrowDown": setIndex(Math.max(0, current - 1)); break;
        case "ArrowRight": case "ArrowUp": setIndex(Math.min(last, current + 1)); break;
        case "Home": setIndex(0); break;
        case "End": setIndex(last); break;
        case "Escape": setIndex(null); break;
        default: return;
      }
      event.preventDefault();
    }}>
    <svg viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      {levels.map(value => <g key={value}>
        <line x1={left} x2={right} y1={y(value)} y2={y(value)} stroke={value ? "#e7efeb" : "#c7d9cf"} />
        <text x={left - 10} y={y(value) + 4} textAnchor="end">{value}</text>
      </g>)}
      {tickIndices.map(i => <text key={i} x={x(i)} y={bottom + 24} textAnchor={i === last ? "end" : i === 0 ? "start" : "middle"}>
        {points[i].label}
      </text>)}
      {series.map(({ key, color }) => points[last][key] > 0 && <g key={key}>
        <path d={path(key)} fill="none" stroke={color} strokeWidth="2.75" strokeLinecap="round"
          strokeDasharray={overlap && key === "drafts" ? "5 7" : undefined} />
        <circle cx={right} cy={y(points[last][key])} r="4.5" fill={color} stroke="white" strokeWidth="2" />
      </g>)}
      {index !== null && <g>
        <line x1={x(current)} x2={x(current)} y1={top} y2={bottom} stroke="#73988b" strokeDasharray="4 4" />
        {series.map(({ key, color }) => <circle key={key} cx={x(current)} cy={y(selected[key])}
          r="4.5" fill={color} stroke="white" strokeWidth="2" />)}
      </g>}
    </svg>
    {index !== null && <div className="sac-tooltip" aria-hidden="true" style={{
      left: Math.max(0, Math.min(width - 144, x(current) + (x(current) < width / 2 ? 10 : -154))),
    }}>
      <strong>{label}</strong>
      {series.map(({ key, title, color }) => <span key={key}><i style={{ backgroundColor: color }} />{title}<b>{selected[key]}</b></span>)}
    </div>}
  </div>;
}
