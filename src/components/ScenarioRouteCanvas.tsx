import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { mapImage, pedestrianImage, vehicleImage } from "../data/scenarioImages";
import { mapLabel } from "../data/mapNames";
import { createWalkways, loadWalkways, type WalkwayData } from "../services/scenarioWalkways";
import { useLocale } from "../localeContext";
import { editorPlaybackRisks, firstSimulationRisk, playbackPauses, type PlaybackRisk, type PreviewRules } from "../services/scenarioPreviewRisk";
import { scenarioOracle, type OracleFrame } from "../services/teamScenarioOracle";
import { freezingTimerAt, type FreezingPeriod } from "../services/scenarioDrivingChecks";
import { routeProjection } from "../services/scenarioRouteMap";
import { loadScenarioRoads } from "../services/loadScenarioRoads";
import type { ScenarioRoadPlanner } from "../services/scenarioRoadPlanner";
import { previewMap, previewPlan } from "../services/scenarioPreviewPlan";
import { applyCanvasRoute, canvasActors, changeCanvasSpeed, routeProblem, type CanvasActor } from "../services/scenarioRoutes";
import { teamObject, teamString, type TeamApiClient, type TeamObject } from "../services/teamContracts";
import { mapDistance, type MapPoint } from "../services/teamMapGeometry";
import { referenceApi, type TeamMapDetail, type TeamSpawnPoint } from "../services/teamReferenceData";
import { maxTrajectoryPoints } from "../services/teamTrajectoryDraft";
import { backgroundActors } from "../services/scenarioBackground";
import { scenarioNpcCounts } from "../services/scenarioNpcCounts";
import { scenarioSignals } from "../services/scenarioSignals";
import { scenarioSimulation } from "../services/scenarioSimulation";
import { ScenarioTrafficLights } from "./ScenarioTrafficLights";
import { ScenarioMapEvents, VehicleEventEditor } from "./ScenarioMapEvents";
import { saveVehicleEvent, vehicleEventDraft, type VehicleEventDraft } from "../services/scenarioVehicleEvents";
import { Icon } from "./Icon";
import "./ScenarioRouteCanvas.css";

export interface ComparisonClock {
  time: number;
  onDuration: (seconds: number) => void;
  seek?: (seconds: number) => void;
}

export interface RoutePlayback {
  time: number;
  duration: number;
  drivers: readonly CanvasActor[];
  simulation: ReturnType<typeof scenarioSimulation>;
  markings: ScenarioRoadPlanner["markings"];
  valid: boolean;
  warning: PlaybackRisk | null;
}

interface Props {
  client: TeamApiClient;
  content: TeamObject;
  activeActor: string;
  onSelectActor: (id: string) => void;
  readOnly?: boolean;
  onChange: (next: TeamObject) => void;
  onDrawingChange?: (pending: boolean) => void;
  onSpeedValidityChange?: (valid: boolean) => void;
  onRouteValidityChange?: (valid: boolean) => void;
  durationSeconds?: number;
  previewRules?: PreviewRules;
  rulesLoading?: boolean;
  renderPlayback?: (frame: RoutePlayback) => ReactNode;
  onOracleChange?: (frame: OracleFrame) => void;
  comparison?: ComparisonClock;
}

const empty: TeamSpawnPoint[] = [];
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const kmh = (actor: CanvasActor, speed = actor.speed) => actor.kind === "pedestrian" ? speed * 3.6 : speed;
const speedLabel = (actor: CanvasActor, speed: number) =>
  Number(kmh(actor, speed).toFixed(actor.kind === "pedestrian" ? 2 : 0)) + " km/h";
const formatTime = (seconds: number) => {
  const whole = Math.floor(seconds);
  return [Math.floor(whole / 60), whole % 60].map(n => String(n).padStart(2, "0")).join(":");
};

export function ScenarioRouteCanvas(props: Props) {
  const name = teamString(teamObject(props.content.map).name);
  const { locale } = useLocale();
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ name: string; retry: number; map?: TeamMapDetail; planner?: ScenarioRoadPlanner }>();
  const { client, readOnly } = props;
  useEffect(() => {
    if (!name) return;
    let current = true;
    // Defer until mounted so a Strict Mode probe doesn't fetch the same map twice.
    void Promise.resolve().then(async () => {
      if (!current) return;
      try {
        const [map, planner] = await Promise.all([
          readOnly ? previewMap(client, name) : referenceApi(client).map(name), loadScenarioRoads(name),
        ]);
        if (current) setResult({ name, retry, map, planner });
      } catch {
        if (current) setResult({ name, retry });
      }
    });
    return () => { current = false; };
  }, [client, name, readOnly, retry]);

  const ready = result?.name === name && result.retry === retry;
  const points = ready && result?.map?.mapName === name ? result.map.spawnPoints : empty;
  if (!name || !points.length || !result?.planner) {
    return <div className="route-placeholder" role="status">
      {!name ? (locale === "vi" ? "Chọn bản đồ" : "Choose a map") : !ready
        ? <><i className="button-spinner" />{locale === "vi" ? "Đang tải bản đồ…" : "Loading map…"}</>
        : <>{locale === "vi" ? "Không tải được các điểm trên bản đồ." : "Could not load the map points."}
          <button type="button" onClick={() => setRetry(v => v + 1)}>{locale === "vi" ? "Thử lại" : "Try again"}</button></>}
    </div>;
  }
  return <RouteStage key={name} {...props} name={name} points={points} planner={result.planner} />;
}

function usePlayback(duration: number, risks: PlaybackRisk[], routeKey: string, trackViolations: boolean) {
  const first = risks.at(0) ?? null;
  const initial = { time: 0, from: null as number | null, first, risk: first, duration, routeKey, stopped: false };
  const [state, setState] = useState(initial);
  const { time, from, stopped, risk } = state;
  const nextRisk = trackViolations ? risks.find(event => event.at > time + 1e-8) ?? null
    : risk?.kind === "ttc" ? risks.at(1) ?? null : null;
  // Re-evaluate a changed risk without rewinding an edit made during a pause.
  if (state.routeKey !== routeKey || state.duration !== duration) setState(initial);
  else if (state.first !== first) seek(time);
  function seek(to: number, jumpToEvent = false) {
    let target = to > 0 && state.first === first && first && to >= first.at ? risk : first;
    if (trackViolations && state.first === first && to > 0) {
      // Seeking back re-arms only the events ahead of the new position.
      if (to < time - 1e-8) target = risks.find(event => event.at >= to - 1e-8) ?? null;
      else if (stopped && to > time + 1e-8) target = nextRisk;
    }
    // A jump to a map event may skip the TTC warning, but not a violation.
    if (jumpToEvent && target?.kind === "ttc" && to > target.at) {
      const warningTime = target.at;
      target = risks.find(event => event.kind !== "ttc" && event.at >= warningTime) ?? null;
    }
    // A range input may emit the clamped time again with fewer decimal places.
    if (to > 0 && target && to + 1e-8 >= target.at) setState({ ...initial, risk: target, time: target.at, stopped: true });
    else setState({ ...initial, risk: target, time: to });
  }
  function setPlaying(play: boolean) {
    if (play && stopped && (nextRisk || (trackViolations && time < duration))) {
      setState({ ...initial, risk: nextRisk, time, from: time });
    } else if (play && (stopped || time >= duration)) {
      setState({ ...initial, from: 0 });
    } else setState({ ...state, from: play ? time : null });
  }
  useEffect(() => {
    if (from == null) return;
    const start = performance.now() - from * 1000;
    function tick(now: number) {
      const elapsed = clamp((now - start) / 1000, 0, duration);
      const hit = risk && elapsed >= risk.at ? risk : null;
      const next = hit ? hit.at : elapsed;
      const done = !!hit || next >= duration;
      setState(previous => previous.from !== from || previous.risk !== risk ? previous
        : { ...previous, time: next, stopped: !!hit, from: done ? null : from });
      if (!done) handle = requestAnimationFrame(tick);
    }
    let handle = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(handle);
  }, [from, duration, risk]);
  return { playing: from !== null, setPlaying, seek, time, warning: stopped ? risk : null, nextRisk };
}

const fallbackRules = scenarioOracle([]).rules;
const warningColor = "#d51f32";

interface Camera { center: MapPoint; zoom: number }
type StageProps = Props & { name: string; points: TeamSpawnPoint[]; planner: ScenarioRoadPlanner };

function RouteStage({ content, points, name, planner, activeActor, onSelectActor, onChange, readOnly, onDrawingChange, onSpeedValidityChange, onRouteValidityChange, durationSeconds, previewRules = fallbackRules, rulesLoading, renderPlayback, onOracleChange, comparison }: StageProps) {
  const vi = useLocale().locale === "vi";
  const t = (en: string, vn: string) => vi ? vn : en;
  const projection = useMemo(() => routeProjection(name, points), [name, points]);
  const signals = scenarioSignals(name);
  const routes = useMemo(() => canvasActors(content, points), [content, points]);
  const egoBrakeAt = routes[0]?.previewBrakeAt;
  const hasWalker = routes.some(a => a.kind === "pedestrian") || scenarioNpcCounts(content).pedestrians > 0;
  const [nav, setNav] = useState<WalkwayData | null | undefined>();
  useEffect(() => {
    if (!hasWalker || nav !== undefined) return;
    let live = true;
    void loadWalkways(name).then(data => { if (live) setNav(data); }, () => { if (live) setNav(null); });
    return () => { live = false; };
  }, [hasWalker, name, nav]);
  const walkways = useMemo(() => nav && createWalkways(nav, projection), [nav, projection]);
  // Preserve the user's sparse stops for editing and the API. Only drawing and
  // playback use the dense lane samples. Pedestrians can cross the carriageway.
  const { actors, drivers, duration, routeTime } = useMemo(
    () => previewPlan(content, routes, planner, walkways, durationSeconds),
    [content, routes, planner, walkways, durationSeconds]);
  const unavailable = actors.find(a => a.unavailable);
  const valid = !unavailable;
  useLayoutEffect(() => {
    onRouteValidityChange?.(valid);
    return () => onRouteValidityChange?.(false);
  }, [valid, onRouteValidityChange]);
  const actor = actors.find(a => a.id === activeActor) ?? actors[0];
  const allowWaypoints = actor.kind === "ego";
  const walking = actor.kind === "pedestrian";
  const chooseWalkway = t("Choose a point on a highlighted sidewalk or crossing.",
    "Chọn điểm trên vỉa hè hoặc phần đường được tô màu.");
  const blockedWalk = t("This crossing is blocked. Choose a clear, straight path on the highlighted area.",
    "Lối đi bị chắn. Chọn đoạn thẳng thông thoáng trong vùng được tô màu.");
  const [sketch, setSketch] = useState<{ id: string; points: MapPoint[] } | null>(null);
  const drawing = sketch && sketch.id === actor.id && !readOnly ? sketch.points : null;
  const [hover, setHover] = useState<MapPoint | null>(null);
  const draft = useMemo(() => {
    if (!drawing) return null;
    return walking ? { path: drawing, stops: drawing } : planner.plan(drawing);
  }, [walking, drawing, planner]);
  const draftPath = draft?.path;
  const tooManyStops = allowWaypoints && !!draft && draft.stops.length > maxTrajectoryPoints;
  const hasDetour = !!draft && !!drawing && draft.stops.length > drawing.length;
  const legStart = allowWaypoints ? drawing?.at(-1) : drawing?.[0];
  const nextLeg = useMemo(() => {
    if (!hover || !legStart || mapDistance(hover, legStart) < 0.1) return null;
    if (!walking) return planner.trace([legStart, hover]);
    return walkways?.canWalk(legStart, hover) ? [legStart, hover] : null;
  }, [walking, legStart, hover, planner, walkways]);
  const noRoad = allowWaypoints
    ? t("No connected route found. Undo and choose another road point.",
        "Không tìm thấy tuyến đường nối hai điểm. Hãy hoàn tác và chọn điểm khác.")
    : t("No connected route found. Choose a different destination.",
        "Không tìm thấy tuyến đường nối hai điểm. Hãy chọn điểm cuối khác.");
  const tooLong = t("The detour needs more than 52 stops. Undo and use fewer points.",
    "Đường vòng cần hơn 52 điểm. Hãy hoàn tác và chọn ít điểm hơn.");
  const [hint, setHint] = useState("");
  const [speedId, setSpeedId] = useState("");
  const [lightId, setLightId] = useState<string | null>(null);
  const [action, setAction] = useState<VehicleEventDraft | null>(null);
  const [pickingSpawn, setPickingSpawn] = useState(false);
  const placing = !!action && pickingSpawn;
  const pending = Boolean(drawing || action);
  if (action && (readOnly || actor.id !== action.actorId)) setAction(null);
  useEffect(() => {
    onDrawingChange?.(pending);
    return () => { if (pending) onDrawingChange?.(false); };
  }, [pending, onDrawingChange]);
  // A selection change invalidates any uncommitted points for the previous actor.
  if (sketch && !drawing) setSketch(null);
  if (speedId && (readOnly || speedId !== actor.id)) setSpeedId("");

  const image = mapImage(name);
  const map = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ width: 860, height: 420 });
  useLayoutEffect(() => {
    const node = map.current;
    if (!node) return;
    const measure = () => {
      const { width, height } = node.getBoundingClientRect();
      if (width && height) setSize({ width, height });
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const [camera, setCamera] = useState<Camera>(() => {
    // A many-vehicle route can contain more samples than a spread call allows.
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity, count = 0;
    for (const vehicle of actors) {
      for (const point of vehicle.stops.length === 1 ? vehicle.stops : vehicle.path) {
        const { x, y } = projection.project(point);
        left = Math.min(left, x); top = Math.min(top, y);
        right = Math.max(right, x); bottom = Math.max(bottom, y);
        count++;
      }
    }
    if (count < 2) return { center: { x: projection.width / 2, y: projection.height / 2 }, zoom: 1 };
    const w = right - left, h = bottom - top;
    const fit = Math.min(size.width / projection.width, size.height / projection.height);
    return {
      center: { x: left + w / 2, y: top + h / 2 },
      zoom: clamp(Math.min(size.width / (w + 80), size.height / (h + 90)) / fit, 1, 3),
    };
  });
  const baseScale = Math.min(size.width / projection.width, size.height / projection.height);
  const scale = baseScale * camera.zoom;
  const metresToPixels = scale * mapDistance(projection.project({ x: 0, y: 0 }), projection.project({ x: 1, y: 0 }));
  const offsetX = size.width / 2 - camera.center.x * scale, offsetY = size.height / 2 - camera.center.y * scale;
  const screenPoint = useCallback((point: MapPoint) => {
    const projected = projection.project(point);
    return { x: projected.x * scale + offsetX, y: projected.y * scale + offsetY };
  }, [projection, scale, offsetX, offsetY]);
  const [panning, setPanning] = useState(false);
  const drag = useRef<{ id: number; x: number; y: number; start: Camera; point: MapPoint | null; pan: boolean } | null>(null);
  const zoomBy = useCallback((factor: number, dx = 0, dy = 0) => {
    if (drag.current) return;
    setHover(null);
    setCamera(current => {
      const zoom = clamp(current.zoom * factor, 1, 12);
      if (zoom === 1) return { center: { x: projection.width / 2, y: projection.height / 2 }, zoom };
      // Keep the world location under the mouse fixed while changing scale.
      const shift = (1 / current.zoom - 1 / zoom) / baseScale;
      return { zoom, center: {
        x: clamp(current.center.x + dx * shift, 0, projection.width),
        y: clamp(current.center.y + dy * shift, 0, projection.height),
      } };
    });
  }, [baseScale, projection]);
  useEffect(() => {
    const scene = map.current?.parentElement;
    if (!scene) return;
    function wheel(event: WheelEvent) {
      if (event.target instanceof Element && event.target.closest(".rc-speed, .rc-light-display, .rc-event-editor")) return;
      if (!event.deltaY || !map.current) return;
      event.preventDefault();
      const rect = map.current.getBoundingClientRect();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1;
      const delta = clamp(event.deltaY * unit, -350, 350);
      zoomBy(Math.exp(-delta * 0.002), event.clientX - rect.left - rect.width / 2, event.clientY - rect.top - rect.height / 2);
    }
    scene.addEventListener("wheel", wheel, { passive: false });
    return () => scene.removeEventListener("wheel", wheel);
  }, [zoomBy]);

  function pickPoint(event: PointerEvent<HTMLDivElement>): MapPoint | null {
    if (!map.current) return null;
    const rect = map.current.getBoundingClientRect();
    const x = (event.clientX - rect.left - offsetX) / scale;
    const y = (event.clientY - rect.top - offsetY) / scale;
    return walking ? walkways?.pick({ x, y }) ?? null : projection.pick({ x, y });
  }
  function beginStroke(event: PointerEvent<HTMLDivElement>) {
    if (drag.current || (event.button !== 0 && event.button !== 1)) return;
    if (event.button === 0 && event.target !== map.current) return;
    if (event.button === 1) event.preventDefault();
    const pan = event.button === 1 || (!drawing && !placing);
    setSpeedId("");
    setLightId("");
    setHover(null);
    setPanning(pan);
    event.currentTarget.setPointerCapture?.(event.pointerId);
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, start: camera, pan,
      point: pan ? null : pickPoint(event) };
  }
  function pan(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current;
    if (!start?.pan) {
      if (drawing || placing) setHover(pickPoint(event));
      return;
    }
    if (event.pointerId !== start.id) return;
    setCamera({ zoom: start.start.zoom, center: {
      x: clamp(start.start.center.x - (event.clientX - start.x) / scale, 0, projection.width),
      y: clamp(start.start.center.y - (event.clientY - start.y) / scale, 0, projection.height),
    } });
  }
  function cancelStroke(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.id !== event.pointerId) return;
    drag.current = null;
    setPanning(false);
    setHover(null);
  }
  function endStroke(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current;
    if (!start || start.id !== event.pointerId) return;
    cancelStroke(event);
    if (start.pan) return;
    const point = pickPoint(event);
    if (placing && action) {
      if (point?.index == null) return setHint(t("Choose a marked road point.", "Chọn một điểm trên đường."));
      setAction({ ...action, spawn: point.index });
      setPickingSpawn(false);
      setHint("");
      return;
    }
    if (!drawing) return;
    if (walking && (!start.point || !point)) return setHint(chooseWalkway);
    if (!point) return setHint(t("Choose a marked road point.", "Chọn một điểm trên đường."));
    // NPCs keep their spawn. A later click or drag replaces the crossing target.
    const next = allowWaypoints ? [...drawing] : drawing.slice(0, 1);
    if ((allowWaypoints || !next.length) && start.point && Math.hypot(start.x - event.clientX, start.y - event.clientY) > 12
        && (!next.length || mapDistance(start.point, next[next.length - 1]) > 0.1)) next.push(start.point);
    if (!next.length || mapDistance(point, next[next.length - 1]) > 0.1) next.push(point);
    else if (!allowWaypoints) return setHint(t("Choose an end point different from the start.", "Chọn điểm cuối khác điểm đầu."));
    if (next.length > maxTrajectoryPoints) return setHint(t("Route limited to 52 points.", "Tuyến có tối đa 52 điểm."));
    if (walking && !walkways?.validPath(next)) return setHint(blockedWalk);
    setSketch({ id: actor.id, points: next });
    setHint("");
    setHover(null);
  }

  const traffic = useMemo(() => backgroundActors(content, points, planner, nav, duration),
    [content, points, planner, nav, duration]);
  const simulation = useMemo(
    () => scenarioSimulation(content, drivers, traffic, points, signals, duration),
    [content, drivers, traffic, points, signals, duration]);
  const { motions, ambient, stateAt, stops } = simulation;
  // In review, predictions stay visible in the Oracle panel without pausing the shared clock.
  const canPlay = !pending && !rulesLoading && valid && !!routeTime;
  const reportDuration = comparison?.onDuration;
  useEffect(() => {
    reportDuration?.(canPlay ? duration : 0);
  }, [reportDuration, canPlay, duration]);
  const trackViolations = !!onOracleChange;
  const { risks, periods } = useMemo(() => {
    const periods: FreezingPeriod[] = [];
    if (reportDuration || pending || rulesLoading || !valid || (trackViolations && !routeTime)) return { risks: [], periods };
    if (trackViolations) {
      const risks = editorPlaybackRisks(drivers, duration, previewRules, simulation, planner.markings, periods);
      return { risks: playbackPauses(risks, simulation.motions), periods };
    }
    const first = firstSimulationRisk(drivers, duration, previewRules, simulation, planner.markings);
    if (!first) return { risks: [], periods };
    // A TTC warning can be a near miss. Look for a subsequent failure.
    const afterTtc = first.kind === "ttc"
      ? firstSimulationRisk(drivers, duration, { ...previewRules, ttc: false }, simulation, planner.markings) : null;
    return { risks: afterTtc ? playbackPauses([first, afterTtc], simulation.motions) : [first], periods };
  }, [reportDuration, pending, rulesLoading, valid, trackViolations, routeTime, drivers, duration, previewRules, simulation, planner]);
  const routeKey = useMemo(() => JSON.stringify(actors.map(a => [a.id, a.kind, a.blueprint, a.stops, a.delay])), [actors]);
  const { playing, setPlaying, seek, time: previewTime, warning, nextRisk } = usePlayback(duration, risks, routeKey, trackViolations);
  const time = comparison ? clamp(comparison.time, 0, duration) : previewTime;
  const reached = trackViolations && (time > 0 || warning)
    ? risks.findLastIndex(event => event.at <= time + 1e-8) + 1 : 0;
  const violations = useMemo(() => risks.slice(0, reached).filter(event => event.kind !== "ttc"), [risks, reached]);
  const { since, seconds } = freezingTimerAt(periods, time) ?? {};
  useLayoutEffect(() => {
    onOracleChange?.({ violations, freezing: since !== undefined && seconds !== undefined ? { since, seconds } : undefined });
  }, [onOracleChange, violations, since, seconds]);
  useLayoutEffect(() => () => onOracleChange?.({ violations: [] }), [onOracleChange]);
  function startAction(event?: TeamObject) {
    const target = event ? actors.find(a => a.id === event.actor_ref) : actor;
    if (readOnly || !target || target.kind !== "vehicle") return;
    setPlaying(false);
    setSpeedId("");
    setLightId("");
    setHint("");
    onSelectActor(target.id);
    setAction(vehicleEventDraft(content, target.id, time, event));
    setPickingSpawn(!target.stops.length);
    if (!target.stops.length) seek(0);
  }
  function closeAction() {
    setAction(null);
    setPickingSpawn(false);
    setHover(null);
    setHint("");
  }
  function changeDrawing(next: MapPoint[] | null) {
    setPlaying(false);
    setSpeedId("");
    setLightId(null);
    setHint("");
    setHover(null);
    setSketch(next ? { id: actor.id, points: next } : null);
  }
  function finish() {
    if (!drawing || !draft || tooManyStops || readOnly) return;
    if (walking && !walkways?.validPath(drawing)) return setHint(blockedWalk);
    const issue = routeProblem(content, actor, drawing, points, vi);
    if (issue) return setHint(issue);
    // Only Ego can persist detour points. CARLA routes NPCs to their target.
    onChange(applyCanvasRoute(content, actor, allowWaypoints ? draft.stops : drawing));
    changeDrawing(null);
    seek(0);
  }
  const tracks = useMemo(() => actors.map(a => {
    const editing = drawing && actor.id === a.id;
    const stops = (editing ? drawing : a.kind === "pedestrian" ? a.path : a.stops).map(screenPoint);
    // Spawn-only traffic follows its lane but has no user-authored destination.
    const path = (editing ? draftPath ?? [] : a.stops.length === 1 ? a.stops : a.path).map(screenPoint);
    const end = path.at(-1), prev = path.at(-2);
    const angle = prev && end ? Math.atan2(end.y - prev.y, end.x - prev.x) * 180 / Math.PI : 0;
    const coords = path.map(p => p.x.toFixed(2) + "," + p.y.toFixed(2)).join(" ");
    return <g key={a.id} color={a.color} strokeLinejoin="round" strokeLinecap="round">
      {prev && end && <>
        <polyline points={coords} stroke="#fff" opacity={0.85} strokeWidth={7} fill="none" />
        <polyline points={coords} stroke="currentColor" strokeWidth={4} fill="none" />
        <path d="M-11 -8 L3 0 L-11 8" transform={`translate(${end.x} ${end.y}) rotate(${angle})`} stroke="currentColor" strokeWidth={4.5} fill="none"/>
      </>}
      {stops.slice(0, prev ? -1 : undefined).map((pos, index) =>
        <circle key={index} cx={pos.x} cy={pos.y} r={4.5} stroke="#fff" strokeWidth={1.6} fill="currentColor" />)}
    </g>;
  }), [actors, actor.id, drawing, draftPath, screenPoint]);
  const markers = actors.flatMap(a => {
    // The large vehicle thumbnails can obscure both ends of a short crossing.
    // The coloured route dots still mark the other actors' spawn points.
    if (drawing && (walking || a.id === actor.id)) return [];
    const at = motions.get(a.id)?.positionAt(time);
    if (!at) return [];
    const pos = screenPoint(at);
    const rad = at.yaw * Math.PI / 180;
    const ahead = screenPoint({ x: at.x + Math.cos(rad), y: at.y + Math.sin(rad), z: at.z });
    const heading = Math.atan2(ahead.y - pos.y, ahead.x - pos.x);
    return [{ ...a, ...pos, heading, actual: at.speed, distance: at.distance }];
  });
  const egoDistance = motions.get("ego")?.positionAt(time)?.distance;
  const nextLight = egoDistance == null ? undefined :
    stops.get("ego")?.find(s => s.distance > egoDistance)?.signal.id;
  const violation = warning?.kind === "red_light" ? warning.stop : null;
  const invasion = warning?.kind === "lane_invasion" ? {
    ...screenPoint(warning.crossing.point),
    line: warning.crossing.line.map(screenPoint).map(p => `${p.x},${p.y}`).join(" "),
  } : null;
  const alertAbove = warning && markers.some(m => m.kind === "ego" && m.y > size.height / 2 - 20);
  const stopLine = violation && (() => {
    const lane = violation.lane, yaw = lane.yaw * Math.PI / 180;
    const center = screenPoint(lane);
    const forward = screenPoint({ x: lane.x + Math.cos(yaw), y: lane.y + Math.sin(yaw), z: lane.z });
    const angle = Math.atan2(forward.y - center.y, forward.x - center.x) * 180 / Math.PI;
    return { ...center, angle, radius: Math.max(26, lane.width * mapDistance(center, forward) / 2) };
  })();
  const selected = !readOnly && actor.id === speedId && markers.find(marker => marker.id === speedId);
  const canAdjust = (a: CanvasActor) => !readOnly && !pending && (a.kind !== "pedestrian" || a.crossing >= 0);
  const inView = ({ x, y }: { x: number; y: number }) => x >= 0 && x <= size.width && y >= 0 && y <= size.height;

  return <><section className="route-canvas" data-risk={warning?.kind} aria-label={t("Routes and speed", "Tuyến đường và tốc độ")}
    onKeyDown={event => {
      if (event.key === "Escape" && (drawing || action || selected || lightId)) {
        event.stopPropagation();
        event.preventDefault();
        if (action) closeAction();
        else if (drawing || selected) changeDrawing(null);
        else setLightId("");
      }
    }}>
    {image && <img className="rc-backdrop" src={image} alt="" aria-hidden="true" />}
    <div className="rc-tools">
      {!readOnly && (!action || placing) && <div className="rc-group">
        {placing ? <button type="button" onClick={closeAction}>{t("Cancel", "Hủy")}</button>
        : drawing ? <>
          <button type="button" disabled={!drawing.length} onClick={() => changeDrawing(drawing.slice(0, -1))}>{t("Undo", "Hoàn tác")}</button>
          <button type="button" onClick={() => changeDrawing(null)}>{t("Cancel", "Hủy")}</button>
          <button type="button" className="rc-primary" disabled={drawing.length < 2 || !draftPath || tooManyStops} onClick={finish}><Icon name="check" size={14}/>{t("Apply route", "Áp dụng tuyến")}</button>
        </> : <button type="button" className="rc-primary" disabled={actor.kind === "bicycle" || (walking && !walkways)}
          onClick={() => { changeDrawing([]); seek(0); }}>
          <Icon name="pencil" size={15}/>{t("Draw route", "Vẽ tuyến")}<i style={{ background: actor.color }}/>{actor.label}
        </button>}
        {!pending && actor.kind === "vehicle" && <button type="button" onClick={() => startAction()}>
          <Icon name="plus" size={15} />{t("Vehicle event", "Sự kiện xe")}
        </button>}
        {!pending && actor.kind === "ego" && <button type="button" disabled={!nextLight}
          title={nextLight ? "#" + nextLight : t("No signal ahead on Ego’s route.", "Không còn đèn nào trên đường Ego.")}
          onClick={() => {
            const pole = signals.find(s => s.id === nextLight);
            if (!pole) return;
            setPlaying(false);
            setSpeedId("");
            setLightId(pole.id);
            setCamera(current => ({ center: projection.project(pole), zoom: Math.max(4, current.zoom) }));
          }}><Icon name="activity" size={15} />{t("Next light", "Đèn kế tiếp")}</button>}
      </div>}
      <div className="rc-group rc-zoom">
        <button type="button" aria-label={t("Zoom out", "Thu nhỏ")} disabled={camera.zoom <= 1} onClick={() => zoomBy(1 / 1.5)}>−</button>
        <button type="button" aria-label={t("Whole map", "Toàn bản đồ")} onClick={() => zoomBy(0)}><Icon name="map" size={15}/></button>
        <button type="button" aria-label={t("Zoom in", "Phóng to")} disabled={camera.zoom >= 12} onClick={() => zoomBy(1.5)}>+</button>
      </div>
    </div>
    <div className="rc-scene"
      onPointerDown={beginStroke} onPointerMove={pan} onPointerUp={endStroke}
      onPointerCancel={cancelStroke} onLostPointerCapture={cancelStroke} onPointerLeave={() => setHover(null)}
      onAuxClick={event => { if (event.button === 1) event.preventDefault(); }}>
      <svg ref={map} aria-label={mapLabel(name)} className={panning ? "panning" : drawing || placing ? "drawing" : ""}>
        <title>{t("Scroll to zoom. Hold the middle button and drag to pan.", "Lăn chuột để thu phóng. Giữ nút chuột giữa và kéo để di chuyển.")}</title>
        {image && <image href={image} x={offsetX} y={offsetY} width={projection.width * scale} height={projection.height * scale} preserveAspectRatio="none" />}
        {walking && drawing && walkways && <svg x={offsetX} y={offsetY} width={projection.width * scale}
          height={projection.height * scale} viewBox={`0 0 ${projection.width} ${projection.height}`} aria-hidden="true">
          <path d={walkways.road} fill="#32dca5" opacity=".25"/>
          <path d={walkways.sidewalk} fill="#18bd70" opacity=".56"/>
          <path d={walkways.crossing} fill="#03e6b0" opacity=".68"/>
        </svg>}
        {(!image || drawing || placing) && actor.kind !== "pedestrian" && points.map(point => {
          const { x, y } = screenPoint(point);
          return <circle key={point.index} cx={x} cy={y} r={clamp(scale * 1.2, 1.6, 4.5)} fill="#fff" stroke="#105339" strokeWidth={1}/>;
        })}
        {tracks}
        {action?.spawn != null && !placing && points.filter(p => p.index === action.spawn).map(p =>
          <circle key={p.index} cx={screenPoint(p).x} cy={screenPoint(p).y} r={9} fill={actor.color} stroke="white" strokeWidth={3} />)}
        {invasion && <g data-lane-invasion="">
          <polyline points={invasion.line} stroke="white" strokeWidth={7} strokeLinecap="round"/>
          <polyline points={invasion.line} stroke={warningColor} strokeWidth={3} strokeLinecap="round"/>
          <circle cx={invasion.x} cy={invasion.y} r={24} stroke={warningColor} strokeWidth={3} fill="none"/>
        </g>}
        {stopLine && violation && <g data-stop-line={violation.signal.id}
          transform={`translate(${stopLine.x} ${stopLine.y}) rotate(${stopLine.angle})`}>
          {[8, 4].map(width => <line key={width} x1={0} x2={0}
            y1={-stopLine.radius} y2={stopLine.radius}
            stroke={width === 8 ? "white" : warningColor} strokeWidth={width} strokeLinecap="round" />)}
        </g>}
        {!drawing && traffic.map(a => {
          const at = ambient.get(a.id)?.positionAt(time);
          if (!at) return null;
          const p = screenPoint(at);
          const rad = at.yaw * Math.PI / 180;
          const ahead = screenPoint({ x: at.x + Math.cos(rad), y: at.y + Math.sin(rad), z: at.z });
          const angle = Math.atan2(ahead.y - p.y, ahead.x - p.x) * 180 / Math.PI;
          const label = speedLabel(a, at.speed);
          const width = label.length * 5.5 + 8;
          const dx = clamp(p.x, width / 2, size.width - width / 2) - p.x;
          return <g key={a.id} data-background={a.kind} aria-hidden="true" transform={`translate(${p.x} ${p.y})`}>
            <g transform={`rotate(${angle})`} stroke="white" strokeWidth="1.3">
              {a.kind === "pedestrian" ? <circle r="4" fill="#8251ac"/> : <>
                <rect x="-7" y="-4" width="14" height="8" rx="2" fill="#294563"/>
                <path d="M2 -2.5 V2.5" stroke="#bce5ff" strokeWidth="2"/>
              </>}
            </g>
            {inView(p) && <g className="rc-traffic-speed"
              transform={`translate(${dx} ${p.y > size.height - 82 ? -18 : 18})`}>
              <rect x={-width / 2} y="-8" width={width} height="16" rx="5" />
              <text textAnchor="middle" y="3.5">{label}</text>
            </g>}
          </g>;
        })}
        {(draftPath || !allowWaypoints) && nextLeg && <polyline points={nextLeg.map(screenPoint).map(p => p.x + "," + p.y).join(" ")}
          fill="none" stroke={actor.color} strokeWidth={2.5} strokeDasharray="6 5"/>}
        {(drawing || placing) && hover && <circle cx={screenPoint(hover).x} cy={screenPoint(hover).y} r={7}
          fill={legStart && !nextLeg ? "#ad322c" : actor.color} stroke="white" strokeWidth={2}/>}
      </svg>
      {!pending && !selected && <ScenarioTrafficLights signals={signals} stateAt={stateAt} time={time}
        vi={vi} width={size.width} height={size.height} screenPoint={screenPoint} metresToPixels={metresToPixels}
        focus={lightId ?? violation?.signal.id ?? (warning?.kind === "freezing" ? "" : nextLight ?? "")}
        onSelect={id => setLightId(id === lightId ? "" : id)}
        editor={playing || readOnly ? undefined : { content, preview: simulation, onChange }}/>}
      {markers.map((marker, index) => {
        if (marker.id === action?.actorId && (placing || action.spawn != null)) return null;
        const avatar = marker.kind === "pedestrian" ? pedestrianImage(marker.blueprint) : vehicleImage(marker.blueprint);
        const description = marker.label + " · " + Number(kmh(marker).toFixed(2)) + " km/h";
        const liveSpeed = speedLabel(marker, marker.actual);
        const halfWidth = liveSpeed.length * 3 + 6;
        const dx = clamp(marker.x, halfWidth, size.width - halfWidth) - marker.x;
        // Keep the speed clear of the timeline, the open editor and nearby labels.
        const above = marker.y > 50 && (selected && selected.id === marker.id ? marker.y < 148 :
          marker.y > size.height - 102 || markers.some((other, i) =>
            i < index && Math.abs(other.x - marker.x) < 65 && Math.abs(other.y - marker.y) < 20));
        return <button key={marker.id} type="button" className={`rc-marker${actor.id === marker.id ? " active" : ""}`}
          disabled={!canAdjust(marker)} title={description} aria-label={t("Speed", "Tốc độ") + " · " + description}
          aria-description={t("Current speed", "Tốc độ hiện tại") + " " + liveSpeed}
          data-speed={marker.actual.toFixed(2)} data-distance={marker.distance.toFixed(3)}
          style={{ left: marker.x, top: marker.y, borderColor: warning ? warningColor : marker.color }}
          onClick={() => { setPlaying(false); onSelectActor(marker.id); setSpeedId(marker.id); }}>
          {marker.path.length > 1 && <i className="rc-heading" aria-hidden="true" style={{ color: warning ? warningColor : marker.color, transform: "rotate(" + marker.heading + "rad)" }}/>}
          {avatar ? <img src={avatar} alt=""/> : <Icon name={marker.kind === "pedestrian" ? "users" : "car"} size={20}/>}
          {!drawing && inView(marker) &&
            <span className="rc-live-speed" aria-hidden="true" style={{
              bottom: above ? "calc(100% + 5px)" : undefined, transform: `translateX(${dx}px)`,
            }}>{liveSpeed}</span>}
        </button>;
      })}
      {selected && <SpeedControl key={selected.id} actor={selected} label={selected.label}
        onValidityChange={onSpeedValidityChange}
        x={selected.x} y={selected.y} width={size.width} height={size.height} vi={vi}
        onClose={() => setSpeedId("")} onSave={value => {
          if (!readOnly && value !== selected.speed) onChange(changeCanvasSpeed(content, actor, value));
        }}/>}
    </div>
    {action && !placing && <VehicleEventEditor content={content} draft={action} points={points} vi={vi}
      setDraft={setAction} place={() => { setPickingSpawn(true); seek(0); }} cancel={closeAction}
      save={() => {
        const next = saveVehicleEvent(content, action, points);
        if (next === content || readOnly) return;
        onChange(next);
        closeAction();
        seek(0);
      }} />}
    {placing && <div className="rc-guide" role={hint ? "alert" : "status"}>{hint ||
      t(`Choose a starting point for ${actor.label} on the road.`, `Chọn điểm xuất phát cho ${actor.label} trên đường.`)}</div>}
    {!pending && hasWalker && !walkways ? <div className="rc-guide" role={nav === null ? "alert" : "status"}>
      {nav === null ? <>
        {t("Cannot load pedestrian paths.", "Không tải được vùng đi bộ.")}{" "}
        <button type="button" className="rc-primary" onClick={() => setNav(undefined)}>{t("Retry", "Thử lại")}</button>
      </> : t("Loading pedestrian paths…", "Đang tải vùng đi bộ…")}
    </div> : !pending && unavailable && <div className="rc-guide" role="alert">
      {unavailable.label} · {unavailable.kind === "pedestrian" ? blockedWalk :
        t("Route unavailable. Please redraw on connected roads.", "Tuyến bị đứt. Hãy vẽ lại trên các đường nối nhau.")}
    </div>}
    {drawing && <div className="rc-guide" role={hint || !draftPath || tooManyStops ? "alert" : "status"}>
      {hint || (!draftPath ? noRoad : tooManyStops ? tooLong
        : drawing.length < 2 ? walking ? chooseWalkway : t("Choose a start and an end point.", "Chọn điểm đầu và điểm cuối.")
        : !allowWaypoints ? t("Apply the route or click to replace the destination.", "Áp dụng tuyến hoặc bấm để đổi điểm cuối.")
        : hasDetour ? t("Detour found. Apply to include the turn in the route.", "Đã tìm được đường vòng. Bấm Áp dụng tuyến để lưu các điểm rẽ.")
        : t("Add points or apply the route.", "Thêm điểm hoặc áp dụng tuyến."))}
    </div>}
    {warning && <div className="rc-risk" role="alert"
      style={alertAbove ? { top: size.width >= 790 ? 12 : 61, bottom: "auto" } : undefined}>
      <Icon name="warning" size={20} />
      <div>
        <strong>{warning.kind === "ttc" && renderPlayback
          ? t("Preview paused · TTC warning", "Đã dừng xem trước · Cảnh báo TTC")
          : t("Preview paused · This scenario may FAIL", "Đã dừng xem trước · Kịch bản này có khả năng FAIL")}</strong>
        <span>Ego{warning.actorId !== "ego" && " / " + actors.find(a => a.id === warning.actorId)?.label} · {warning.at.toFixed(2)} s · {
          warning.kind === "red_light" ? t("Traffic-light violation", "Vượt đèn đỏ") + " #" + warning.stop.signal.id
          : warning.kind === "lane_invasion" ? t("Lane invasion · Solid line crossed", "Lấn làn · Cắt vạch liền")
          : warning.kind === "freezing" ? t("Vehicle freezing", "Xe đứng yên bất thường") + " · " + warning.stillFor.toFixed(2) + " s"
          : warning.kind === "route_incomplete" ? t("Route incompletion", "Chưa hoàn thành tuyến")
          : warning.kind === "collision" ? t("Possible collision", "Nguy cơ va chạm")
          : t(`Estimated TTC ${warning.ttc!.toFixed(2)} s`, `TTC ước tính ${warning.ttc!.toFixed(2)} giây`)}</span>
        {warning.kind === "ttc" && <span>{previewRules.estimated
          ? t("Estimated threshold", "Ngưỡng ước tính") : t("Oracle threshold", "Ngưỡng Oracle")} {previewRules.ttcThresholdS} s</span>}
        {warning.kind === "ttc" && nextRisk && <span>{nextRisk.kind === "collision" && nextRisk.actorId === warning.actorId
          ? t(`Press Play to see the predicted collision at ${nextRisk.at.toFixed(2)} s.`,
            `Nhấn Phát để xem va chạm dự kiến ở giây ${nextRisk.at.toFixed(2)}.`)
          : t("Press Play to continue.", "Nhấn Phát để xem tiếp.")}</span>}
      </div>
      <button type="button" aria-label={t("Reset preview", "Về đầu bản xem trước")} title={t("Reset preview", "Về đầu bản xem trước")}
        onClick={() => seek(0)}><Icon name="refresh" size={16}/></button>
    </div>}
    {!comparison && !action && <div className="rc-timeline">
      <time>{formatTime(time)}</time>
      <input type="range" min={0} max={duration || 1} step="any" value={time}
        aria-label={t("Preview time", "Thời gian xem trước")} disabled={!canPlay || !duration}
        onChange={event => { setSpeedId(""); seek(Number(event.target.value)); }}/>
      <time>{formatTime(duration)}</time>
      <button type="button" className="rc-primary" aria-label={playing ? t("Pause", "Tạm dừng") : t("Play", "Phát")}
        disabled={!canPlay || !duration} onClick={() => {
          setSpeedId("");
          setPlaying(!playing);
        }}>
        <Icon name={playing ? "pause" : "play"} size={16}/>
      </button>
    </div>}
  </section>
    {egoBrakeAt !== undefined && egoBrakeAt < duration && <small className="team-condition-note">
      {t(`Ego starts braking at ${egoBrakeAt} s in the 2D preview only.`,
        `Ego bắt đầu phanh ở giây ${egoBrakeAt} chỉ trong mô phỏng 2D.`)}
    </small>}
    {!readOnly && <ScenarioMapEvents content={content} time={time} duration={duration} vi={vi}
      preview={simulation} issues={simulation.vehicleEventIssues} disabled={pending} edit={startAction}
      seek={at => { setSpeedId(""); setLightId(null); seek(at, true); }}
      onChange={next => { onChange(next); seek(0); }} />}
    {renderPlayback?.({ time, duration, simulation, drivers, markings: planner.markings, valid, warning })}
  </>;
}

interface SpeedProps extends MapPoint {
  actor: CanvasActor; label: string; width: number; height: number; vi: boolean;
  onSave: (value: number) => void; onClose: () => void;
  onValidityChange?: (valid: boolean) => void;
}

function SpeedControl({ actor, label, x, y, width, height, vi, onClose, onSave, onValidityChange }: SpeedProps) {
  const [draft, setDraft] = useState(String(actor.speed));
  const speed = draft.trim() ? Number(draft) : NaN;
  const min = actor.min;
  const invalid = !Number.isFinite(speed) || speed < min || speed > actor.max;
  useEffect(() => {
    onValidityChange?.(!invalid);
    return () => { if (invalid) onValidityChange?.(true); };
  }, [invalid, onValidityChange]);
  const title = vi ? "Tốc độ" : "Speed";
  const pedestrian = actor.kind === "pedestrian";
  function update(value: string) {
    setDraft(value);
    const number = value.trim() ? Number(value) : NaN;
    if (Number.isFinite(number) && number >= min && number <= actor.max) onSave(number);
  }
  function step(direction: number) {
    const value = (invalid ? actor.speed : speed) + direction * (pedestrian ? 0.1 : 1);
    update(String(clamp(Math.round(value * 10) / 10, min, actor.max)));
  }
  return <div className="rc-speed" style={{ left: clamp(x - 94, 8, width - 196), top: clamp(y < 148 ? y + 30 : y - 132, 8, height - 105) }}>
    <div><strong>{title} · {label}</strong>
      <button type="button" aria-label={vi ? "Đóng" : "Close"} onClick={onClose}><Icon name="close" size={13}/></button>
    </div>
    <div>
      <button type="button" aria-label={vi ? "Giảm tốc độ" : "Decrease speed"} disabled={speed <= actor.min} onClick={() => step(-1)}>−</button>
      <input type="number" min={min} max={actor.max} step="any" aria-label={title} value={draft} aria-invalid={invalid}
        onChange={event => update(event.target.value)}
        onKeyDown={event => {
          if (event.key === "Enter") {
            event.preventDefault();
            if (!invalid) onClose();
          }
        }}/>
      <button type="button" aria-label={vi ? "Tăng tốc độ" : "Increase speed"} disabled={speed >= actor.max} onClick={() => step(1)}>+</button>
    </div>
    <small role={invalid ? "alert" : undefined}>
      {vi ? "Cả tuyến" : "Whole route"} · {min}–{actor.max} {pedestrian ? "m/s" : "km/h"}
    </small>
  </div>;
}
