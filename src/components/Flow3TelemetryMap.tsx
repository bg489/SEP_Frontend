import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { baseMapName, mapLabel } from "../data/mapNames";
import { mapImage } from "../data/scenarioImages";
import { useLocale } from "../localeContext";
import { signalForEgo } from "../services/flow3Signals";
import type { Recording } from "../services/flow3Telemetry";
import { routeProjection } from "../services/scenarioRouteMap";
import { scenarioSignals } from "../services/scenarioSignals";
import { mapDistance, type MapPoint } from "../services/teamMapGeometry";

export type Phase = "loading" | "ready" | "missing" | "error" | "retrying" | "progress";
type Camera = { zoom: number; pan?: MapPoint };
const followEgo: Camera = { zoom: 1 };
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const lamps = ["red", "yellow", "green"] as const;
const lampColor = { red: "#ff4949", yellow: "#ffd53d", green: "#40ed8c", off: "#273330", unknown: "#a4afb5" };
const lampLabel = {
  red: ["Red", "Đỏ"], yellow: ["Yellow", "Vàng"], green: ["Green", "Xanh"],
  off: ["Off", "Tắt"], unknown: ["Unobserved", "Chưa ghi nhận"],
};

export function TelemetryMap({ name, data, index, live, phase, retry }: {
  name: string; data: Recording; index: number; live: boolean; phase: Phase; retry: () => void;
}) {
  const vi = useLocale().locale === "vi";
  const t = (en: string, vn: string) => vi ? vn : en;
  const status = {
    loading: live ? t("Waiting for CARLA telemetry…", "Đang chờ dữ liệu CARLA…") : t("Loading replay…", "Đang tải bản ghi…"),
    missing: t("No recorded ticks for this run.", "Lượt chạy này không có dữ liệu mô phỏng."),
    retrying: t("Connection interrupted. Retrying…", "Mất kết nối. Đang thử lại…"),
    error: t("Could not read this recording.", "Không đọc được bản ghi này."),
    progress: t("Worker snapshot · Ego only", "Dữ liệu worker · Chỉ có Ego"),
    ready: "",
  }[phase];
  const frame = data.frames[index];
  const interactive = !live && !!frame;
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; x: number; y: number; start: MapPoint } | null>(null);
  const [size, setSize] = useState({ width: 520, height: 320 });
  const [camera, setCamera] = useState(followEgo);
  const [imageFailed, setImageFailed] = useState(false);
  const photo = mapImage(name);
  const map = useMemo(() => photo ? routeProjection(baseMapName(name), []) : undefined, [name, photo]);
  const project = map?.project ?? ((point: MapPoint) => point);
  const ego = frame?.ego;
  const anchor = ego ? project(ego) : { x: 300, y: (map?.height ?? 600) / 2 };
  const { zoom, pan } = interactive ? camera : followEgo;
  const center = pan ?? anchor;
  const meter = ego ? mapDistance(anchor, project({ ...ego, x: ego.x + 1 })) : 1;
  const { width, height } = size;
  const baseScale = ego ? Math.min(width, height) / (85 * meter) :
    Math.max(width / 600, height / (map?.height ?? 600));
  const scale = baseScale * zoom;
  const origin = { x: width / 2 - center.x * scale, y: height / 2 - center.y * scale };
  const screen = (point: MapPoint) => {
    const p = project(point);
    return { x: origin.x + p.x * scale, y: origin.y + p.y * scale };
  };
  function bounded(x: number, y: number) {
    return map ? { x: clamp(x, 0, map.width), y: clamp(y, 0, map.height) } : { x, y };
  }
  function zoomBy(factor: number, dx = 0, dy = 0) {
    if (!interactive || drag.current) return;
    setCamera(current => {
      const zoom = clamp(current.zoom * factor, 0.15, 6);
      if (zoom === current.zoom) return current;
      if (!dx && !dy) return { ...current, zoom };
      // Keep the same world position under the cursor, as in the route editor.
      const shift = (1 / current.zoom - 1 / zoom) / baseScale;
      const at = current.pan ?? anchor;
      return { zoom, pan: bounded(at.x + dx * shift, at.y + dy * shift) };
    });
  }

  useEffect(() => {
    const node = stage.current;
    if (!node) return;
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width && height) setSize({ width, height });
    }) : undefined;
    observer?.observe(node);
    return () => observer?.disconnect();
  }, []);

  const wheel = useEffectEvent((event: WheelEvent) => {
    if (!event.deltaY || !stage.current || !interactive) return;
    event.preventDefault();
    const rect = stage.current.getBoundingClientRect();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1;
    const delta = clamp(event.deltaY * unit, -350, 350);
    zoomBy(Math.exp(-delta * 0.002), event.clientX - rect.left - rect.width / 2, event.clientY - rect.top - rect.height / 2);
  });
  useEffect(() => {
    const node = stage.current;
    if (!node || !interactive) return;
    node.addEventListener("wheel", wheel, { passive: false });
    return () => {
      node.removeEventListener("wheel", wheel);
      drag.current = null;
    };
  }, [interactive]);

  const trail = data.frames.slice(Math.max(0, index - 240), index + 1).map(sample => {
    const p = screen(sample.ego);
    return `${p.x},${p.y}`;
  }).join(" ");
  const goal = data.header?.goal && screen(data.header.goal);
  const labels: { at: MapPoint; text: string; color: string }[] = [];
  const scripted = new Map(Object.entries(data.header?.scripted_actors ?? {}).map(([id, n]) => [n, id]));
  const signals = scenarioSignals(name);
  const light = frame?.light?.toLowerCase();
  const observed = light === "red" || light === "green" || light === "yellow" || light === "off" ? light : undefined;
  const controllingId = frame?.signalId ?? (observed && ego ? signalForEgo(ego, signals)?.id : undefined);
  const lampScale = clamp(scale * meter / 3, 0.5, 1);
  // An unreported controller has no known colour. Never fill gaps with the preview's signal program.
  const lights = frame ? signals.flatMap(pole => {
    const at = screen(pole);
    if (at.x < -8 || at.y < -16 || at.x > width + 8 || at.y > height + 16) return [];
    const controlsEgo = pole.id === controllingId;
    const state = frame.signals?.[pole.id] ?? (controlsEgo ? observed : undefined) ?? "unknown";
    return [{ pole, at, controlsEgo, state }];
  }) : [];

  // Keep labels upright and prioritize Ego and scripted actors in dense traffic.
  function marker(point: MapPoint, kind: string, title: string, speed: number, key: string | number) {
    const at = screen(point);
    if (at.x < -15 || at.y < -15 || at.x > width + 15 || at.y > height + 15) return null;
    const color = kind === "ego" ? "#58efb8" : kind === "walker" ? "#ffd168"
      : kind === "static" ? "#ddd5f9" : "#83cfff";
    const yaw = (point.yaw ?? 0) * Math.PI / 180;
    const front = screen({ ...point, x: point.x + Math.cos(yaw), y: point.y + Math.sin(yaw) });
    const angle = Math.atan2(front.y - at.y, front.x - at.x) * 180 / Math.PI;
    const text = `${title} · ${speed.toFixed(1)} km/h`;
    for (const dy of [-23, 24, -44, 45]) {
      const pos = { x: Math.max(59, Math.min(width - 59, at.x)), y: at.y + dy };
      if (pos.y > 15 && pos.y < height - 12 &&
        !lights.some(l => Math.abs(l.at.x - pos.x) < 68 && Math.abs(l.at.y - pos.y) < 10 + 16 * lampScale) &&
        !labels.some(l => Math.abs(l.at.x - pos.x) < 122 && Math.abs(l.at.y - pos.y) < 20)) {
        labels.push({ at: pos, text: `${title.length > 12 ? title.slice(0, 11) + "…" : title} · ${speed.toFixed(1)}`, color });
        break;
      }
    }
    return <g key={key} transform={`translate(${at.x} ${at.y}) rotate(${angle})`} fill={color} stroke="#0b2924" strokeWidth={1.5}>
      <title>{text}</title>
      {kind === "ego" && <circle r={15} fillOpacity={0.19} stroke={color} strokeWidth={1} />}
      {kind === "walker" ? <><circle r={5.5} />{point.yaw != null && <path d="M5,-3 L10,0 5,3Z" />}</>
        : kind === "static" ? <rect x={-6} y={-6} width={12} height={12} rx={1} />
        : point.yaw == null ? <circle r={7} /> : <>
          <rect x={-10} y={-5.5} width={20} height={11} rx={3} />
          <path d="M-6,-3 H-4 V3 H-6Z M2,-3 L5,-2 V2 L2,3Z" stroke="none" fill="#173731" />
          <path d="M11,-4 L16,0 11,4Z" strokeWidth={1} />
        </>}
    </g>;
  }
  const egoMarker = frame && marker(frame.ego, "ego", "Ego", frame.speed, "ego");
  const actors = frame?.actors?.slice().sort((a, b) => Number(scripted.has(b.id)) - Number(scripted.has(a.id)))
    .map(actor => marker({ ...actor, z: actor.z ?? frame.ego.z }, actor.type,
      scripted.get(actor.id) ?? `#${actor.id}`, Math.hypot(actor.vx, actor.vy) * 3.6, actor.id));
  const follow = t("Follow Ego", "Theo dõi Ego");

  return <div ref={stage} className="f3t-map" data-interactive={interactive}>
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`CARLA 2D · ${mapLabel(name)}`}
      onPointerDown={e => {
        if (!interactive || drag.current || (e.button !== 0 && e.button !== 1)) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture?.(e.pointerId);
        drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, start: center };
      }}
      onPointerMove={e => {
        const d = drag.current;
        if (!interactive || !d || d.id !== e.pointerId) return;
        setCamera({ zoom, pan: bounded(d.start.x - (e.clientX - d.x) / scale, d.start.y - (e.clientY - d.y) / scale) });
      }}
      onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}
      onLostPointerCapture={() => { drag.current = null; }}>
      {map && photo && !imageFailed && <image href={photo} x={origin.x} y={origin.y} width={600 * scale}
        height={map.height * scale} preserveAspectRatio="none" onError={() => setImageFailed(true)} />}
      {goal && <g transform={`translate(${goal.x} ${goal.y})`}>
        <title>{t("Goal", "Đích")}</title><path d="M0,0 V-18 H14 L10,-13 14,-8 H0" stroke="#122e25" strokeWidth={1.6} fill="white" />
      </g>}
      {trail && <polyline points={trail} fill="none" stroke="#5df6b9" strokeWidth={3} strokeLinejoin="round" />}
      {lights.map(({ pole, at, controlsEgo, state }) => {
        const title = `${t("Traffic light", "Đèn giao thông")} ${pole.id} · ${lampLabel[state][+vi]}`;
        return <g key={pole.id} data-light={pole.id} data-color={state} aria-label={title}>
          <title>{title}</title>
          {controlsEgo && pole.lanes.map((lane, i) => {
            const yaw = lane.yaw * Math.PI / 180;
            const dx = -Math.sin(yaw) * lane.width / 2, dy = Math.cos(yaw) * lane.width / 2;
            const a = screen({ x: lane.x - dx, y: lane.y - dy, z: lane.z });
            const b = screen({ x: lane.x + dx, y: lane.y + dy, z: lane.z });
            return <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={lampColor[state]} strokeWidth={3} />;
          })}
          <g transform={`translate(${at.x} ${at.y}) scale(${lampScale})`}>
            <rect x={-6.5} y={-15} width={13} height={30} rx={5} fill="#0c211e"
              stroke={controlsEgo ? "#fff" : "#ffffffb0"} strokeWidth={controlsEgo ? 2 : 1} />
            {lamps.map((color, i) => <circle key={color} cy={(i - 1) * 9} r={color === state ? 4 : 3.2}
              fill={color === state || state === "unknown" ? lampColor[state] : "#475956"} />)}
          </g>
        </g>;
      })}
      {actors}{egoMarker}
      {labels.map(({ at, text, color }, i) => <g key={i} transform={`translate(${at.x} ${at.y})`}>
        <rect x={-(text.length * 3.1 + 6)} y={-9} width={text.length * 6.2 + 12} height={18} rx={5} fill="#0b241fee" />
        <text fill={color} textAnchor="middle" y={3.5} fontSize={10.5} fontWeight={650}>{text}</text>
      </g>)}
    </svg>
    <div className="f3t-name">{mapLabel(name) || "CARLA"} · 2D
      {(!photo || imageFailed) && ` · ${t("World coordinates", "Tọa độ thế giới")}`}
    </div>
    {interactive && <div className="f3t-controls">
      <button type="button" onClick={() => zoomBy(1.4)} aria-label={t("Zoom in", "Phóng to")}>+</button>
      <button type="button" onClick={() => zoomBy(1 / 1.4)} aria-label={t("Zoom out", "Thu nhỏ")}>−</button>
      <button type="button" onClick={() => setCamera(followEgo)} aria-label={follow} title={follow}>◎</button>
    </div>}
    {status && <div role="status" className={frame ? "f3t-notice" : "f3t-empty"}>
      {status}{(phase === "error" || phase === "missing") && <button type="button" onClick={retry}>{t("Retry", "Thử lại")}</button>}
    </div>}
    {frame && <div className="f3t-key">
      <span>Ego</span>{frame.actors && <><span>{t("Vehicle", "Xe")}</span><span>{t("Walker", "Người đi bộ")}</span></>} km/h
      {lights.some(l => l.state === "unknown") && <small className="f3t-unknown">{t("Unobserved light", "Đèn chưa ghi nhận")}</small>}
    </div>}
  </div>;
}
