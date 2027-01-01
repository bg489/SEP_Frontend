import { useEffect, useMemo, useState } from "react";
import { TelemetryMap, type Phase } from "./Flow3TelemetryMap";
import { useReplayClock } from "../hooks/useReplayClock";
import type { ComparisonClock } from "./ScenarioRouteCanvas";
import { useLocale } from "../localeContext";
import { telemetryFindings, type Findings, type TimedFinding } from "../services/flow3Findings";
import { campaignEvaluation, firstFailure } from "../services/flow3Campaigns";
import { frameIndexAt, loadRecording, progressFrame, telemetryCollector,
  type Check, type Frame, type LivePage, type Recording } from "../services/flow3Telemetry";
import { TeamApiError } from "../services/teamClient";
import type { TeamApiClient } from "../services/teamContracts";
import { operationsApi, type OracleConfig, type RunResult, type TeamCampaign, type TeamRun } from "../services/teamOperations";
import { isOracleCheckEnabled } from "../services/teamScenarioOracle";
import { pollWhileVisible } from "../utils/pollWhileVisible";
import { Icon } from "./Icon";
import "./Flow3Telemetry.css";

interface Props {
  client: TeamApiClient;
  run: TeamRun;
  campaign: TeamCampaign;
  oracle?: OracleConfig;
  result?: RunResult;
  live: boolean;
  comparison?: ComparisonClock;
  onFindings?: (id: string, findings: TimedFinding[]) => void;
}

const empty: Recording = { frames: [], events: [] };
type Feed = { data: Recording; phase: Phase };
const unavailable = (error: unknown) => error instanceof TeamApiError && [404, 410].includes(error.status);
const measure = (n?: number, decimals = 1) => n != null && Number.isFinite(n) ? n.toFixed(decimals) : "—";

function useFeed(client: TeamApiClient, runId: string, live: boolean) {
  const [feed, setFeed] = useState<Feed>({ data: empty, phase: "loading" });
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    if (!live) {
      void Promise.resolve().then(async () => {
        if (signal.aborted) return;
        const data = await loadRecording(client, runId, signal);
        if (!signal.aborted) setFeed({ data: data ?? empty, phase: data?.frames.length ? "ready" : "missing" });
      }).catch(error => {
        if (!signal.aborted) setFeed({ data: empty, phase: unavailable(error) ? "missing" : "error" });
      });
      return () => controller.abort();
    }

    const collector = telemetryCollector(runId);
    let cursor = 0, nextProgress = 0;
    let data = empty;
    const stop = pollWhileVisible(async current => {
      let page: LivePage | undefined;
      try {
        page = await client.request<LivePage>(`/api/v1/flow3/runs/${encodeURIComponent(runId)}/live?after=${cursor}`,
          { signal, cache: "no-store" });
      } catch (error) {
        if (!current()) return;
        if (cursor || !unavailable(error)) {
          setFeed(previous => ({ ...previous, phase: "retrying" }));
          if (cursor) return;
        }
      }
      if (!current()) return;
      if (page) {
        try {
          if (!Number.isSafeInteger(page.next) || page.next < cursor || !Array.isArray(page.records))
            throw new Error("Invalid cursor");
          page.records.forEach(collector.append);
          cursor = page.next;
          if (page.records.length) data = collector.snapshot();
        } catch {
          setFeed({ data: empty, phase: "error" });
          return false;
        }
      }
      if (data.frames.length || data.end) {
        setFeed(previous => previous.data === data && previous.phase === "ready" ? previous
          : { data, phase: data.frames.length ? "ready" : "missing" });
        return !data.end;
      }

      // Progress is a sparse, Ego-only fallback. Never mix it into the recording.
      if (!cursor && Date.now() >= nextProgress) {
        nextProgress = Date.now() + 2500;
        try {
          const frame = progressFrame(await operationsApi(client).getRunProgress(runId), runId);
          if (current() && frame) setFeed({ data: { ...empty, frames: [frame] }, phase: "progress" });
        } catch {
          if (current()) setFeed(previous => ({ ...previous, phase: "retrying" }));
        }
      }
    }, 200);
    return () => { stop(); controller.abort(); };
  }, [client, runId, live]);
  return feed;
}

function Information({ frame }: { frame?: Frame }) {
  const vi = useLocale().locale === "vi";
  const light = (frame?.signalId && frame.signals?.[frame.signalId]) || frame?.light;
  const lights: Record<string, string> = { red: "Đỏ", yellow: "Vàng", green: "Xanh", off: "Tắt",
    none: "Ngoài vùng đèn", unknown: "Chưa ghi nhận" };
  return <section className="f3t-info">
    <h4><Icon name="activity" size={17} />{vi ? "Thông tin Ego" : "Ego information"}</h4>
    <dl>
      <div><dt>{vi ? "Tốc độ" : "Speed"}</dt><dd>{measure(frame?.speed)} <small>km/h</small></dd></div>
      <div><dt>{vi ? "Gia tốc" : "Acceleration"}</dt><dd>{measure(frame?.acceleration, 2)} <small>m/s²</small></dd></div>
      <div><dt>{vi ? "Thời gian mô phỏng" : "Simulation time"}</dt><dd>{measure(frame?.t, 2)} <small>s</small></dd></div>
      <div><dt>{vi ? "Đèn giao thông" : "Traffic light"}</dt>
        <dd className="f3t-light" data-light={light}>{light ? vi ? lights[light] ?? "—"
          : light === "none" ? "No active signal" : light : "—"}</dd></div>
    </dl>
  </section>;
}

const checkNames: Record<Check, [string, string]> = {
  collision: ["Collision", "Va chạm"],
  lane_invasion: ["Lane invasion", "Lấn làn"],
  ttc: ["TTC", "TTC"],
  red_light: ["Traffic light violation", "Vượt đèn đỏ"],
  route_incomplete: ["Route incomplete", "Chưa tới đích"],
  freezing: ["Vehicle freezing", "Xe đứng yên"],
  speeding: ["Speeding", "Quá tốc độ"],
};
const checks = Object.keys(checkNames) as Check[];
type Evaluation = RunResult["evaluations"][number];

function OraclePanel({ data, frame, config, evaluation, live, findings, seek, index, cursor, finished, stoppedBy }: {
  data: Recording; frame?: Frame; config?: OracleConfig; evaluation?: Evaluation; live: boolean;
  findings: Findings; seek?: (time: number) => void; index: number;
  cursor: number; finished: boolean; stoppedBy?: string;
}) {
  const vi = useLocale().locale === "vi";
  const summary = finished ? evaluation : undefined;
  const version = config?.version ?? evaluation?.oracleVersion;
  const official = summary?.verdict === "PASS" || summary?.verdict === "FAIL";
  const changedPass = summary?.verdict === "PASS" && (findings.stop || findings.incompleteAt != null);
  const mode = summary ? (vi ? "Kết quả chính thức" : "Official result")
    : live ? (vi ? "Tạm tính" : "Provisional")
    : !finished ? (vi ? "Theo thời gian phát lại" : "Replay") : (vi ? "Chưa đánh giá" : "Not evaluated");
  // The last scored tick can precede the end record because of the post-stop video tail.
  const until = live || finished ? Infinity : cursor;

  function row(check: Check) {
    const disabled = config && !isOracleCheckEnabled(config, check);
    const at = findings.detected?.[check];
    const reached = at != null && at <= until && (check !== "route_incomplete" || live || finished);
    const saved = evaluation?.violations.find(v => v.check === check);
    // Older evaluations timestamp continuous checks at the start of the interval.
    // Only the first tick past the threshold can establish a failure.
    const detection = (saved?.details as { detected_at_s?: number } | null)?.detected_at_s ??
      (check === "freezing" || check === "speeding" ? at : saved?.t);
    const visible = check === "route_incomplete" ? finished
      : check === "ttc" && frame ? false : finished || (detection != null && detection <= until);
    const violation = visible ? saved : undefined;
    const details = violation?.details as { min_ttc_s?: number; distance_to_goal_m?: number; actor_id?: number; reason?: string } | null;
    const stop = check === "freezing" && reached ? findings.stop : undefined;
    const red = check === "red_light" && findings.red &&
      (findings.red.observedAt ?? findings.red.time) <= until ? findings.red : undefined;
    const waiting = check === "freezing" && !stop && !violation && !!frame?.nonVehicleBlocker;
    const blocker = check === "freezing" ? frame?.nonVehicleBlocker ?? frame?.blocker : undefined;
    const stoppedFor = check === "freezing" && !stop && !violation ? findings.stoppedFor?.[index] : undefined;
    const counting = stoppedFor != null && !finished;
    const actorId = finished && details?.reason === "blocked_by_scenario_actor" ? details.actor_id : blocker?.id;
    const actorName = actorId == null ? undefined :
      Object.entries(data.header?.scripted_actors ?? {}).find(([, id]) => id === actorId)?.[0] ?? "#" + actorId;
    const lowTtc = check === "ttc" && config && frame?.ttc != null && frame.ttc < config.ttcThresholdS;
    const blockedTimeout = check === "route_incomplete" && (live || finished) && findings.blockedTimeout;
    const warning = violation?.severity ? violation.severity.toUpperCase() === "WARNING" : check === "ttc" || blockedTimeout;
    const detected = violation !== undefined || reached || lowTtc || blockedTimeout;
    // Two checks may cross their thresholds on the stopping tick. Preserve the
    // readings, but only the winning check was scored as a failure.
    const skipped = detected && stoppedBy && stoppedBy !== check && check !== "ttc";
    const thresholdCheck = check === "freezing" || check === "route_incomplete";
    const measuredFail = thresholdCheck && reached;
    const thresholdFail = thresholdCheck && (measuredFail || (detected && !warning));
    const fromRecording = !live && measuredFail && (!violation || warning);
    const measured = !disabled && !detected && !!red;
    const stopStart = stop?.start ?? violation?.t;
    const stopDuration = stop?.duration ?? violation?.durationS;
    const reading = check === "ttc" ? frame?.ttc ?? details?.min_ttc_s
      : check === "route_incomplete" ? details?.distance_to_goal_m ?? frame?.distance
      : check === "freezing" ? frame && stopStart != null && stopDuration != null
        ? Math.min(stopDuration, frame.t - stopStart) : stopDuration
      : violation ? detection ?? violation.t : reached ? at : red?.time;
    const moment = check === "freezing" ? stopStart : check === "red_light" ? violation?.t ?? red?.time : undefined;
    const note = actorName ? (vi ? "Bị chặn bởi " : "Blocked by ") + actorName +
      (blocker && blocker.id === actorId ? " · " + measure(blocker.distance, 2) + " m" : "")
      : measured && red && !red.recorded ? vi ? "Qua vạch khi đèn đỏ · chưa xác nhận" : "Crossed on red · unconfirmed"
      : measured ? vi ? "Ghi nhận từ CARLA" : "Observed in CARLA" : undefined;
    const threshold = !config || disabled ? undefined
      : check === "ttc" ? `< ${config.ttcThresholdS} s`
      : check === "freezing" ? `> ${config.freezingMaxStillS} s`
      : check === "speeding" && frame?.limit != null
        ? `> ${measure(frame.limit + config.speedingToleranceKmh)} km/h · > ${config.speedingMinDurationS} s`
      : check === "route_incomplete" && reading != null
        ? finished ? (vi ? "Khoảng cách cuối" : "Final distance") : (vi ? "Cách đích" : "To goal") : undefined;
    const unit = check === "route_incomplete" ? "m" : "s";
    const skippedRoute = check === "route_incomplete" && (!finished || !data.end ||
      !["COMPLETED", "TIMED_OUT"].includes(data.end.outcome) || !data.header?.goal);
    const tone = disabled ? "disabled" : skipped || waiting ? "pending" : thresholdFail ? "danger" : measured || counting ? "warning" : detected ? warning ? "warning" : "danger"
      : config && !skippedRoute && (official || (!live && frame)) ? "clear" : "pending";
    const status = disabled ? (vi ? "Tắt" : "Off")
      : skipped ? (vi ? "Bỏ qua" : "Skipped")
      : fromRecording ? (vi ? "FAIL · Bản ghi" : "FAIL · Telemetry")
      : thresholdFail ? "FAIL"
      : measured ? (vi ? "Bản ghi" : "Telemetry")
      : detected ? warning ? (vi ? "Cảnh báo" : "Warning") : (vi ? "Phát hiện" : "Detected")
      : counting ? (vi ? "Đang tính" : "Counting")
      : waiting ? (vi ? "Đang chờ" : "Waiting")
      : tone === "clear" ? (vi ? "Không" : "Clear")
      : config && !finished && frame?.actors ? (vi ? "Theo dõi" : "Monitoring") : "—";
    const detail = !disabled && reading != null && Number.isFinite(reading)
      ? `${measure(reading, unit === "m" ? 1 : 2)} ${unit}` : "";
    return <div key={check} data-check={check} data-tone={tone}>
      <dt>{checkNames[check][vi ? 1 : 0]}{threshold && <small>{threshold}
        {stoppedFor != null &&
          ` · ${vi ? "Đã dừng" : "Stopped"} ${measure(stoppedFor, 2)} s`}
      </small>}{!disabled && note && <small className="f3t-reason">{note}</small>}</dt>
      <dd>{detail && (seek && moment != null && data.frames.length > 1 ?
        <button type="button" className="f3t-jump" onClick={() => seek(moment)}
          title={(vi ? "Xem tại " : "Jump to ") + measure(moment, 2) + " s"}>{detail}</button> :
        <span>{detail}</span>)}<b>{status}</b></dd>
    </div>;
  }

  return <section className="f3t-oracle">
    <h4><Icon name="shield" size={17} />Oracle {version !== undefined && <span>v{version}</span>}</h4>
    <p>{changedPass && <strong>FAIL · CARLA | </strong>}{mode}{summary && ` · ${summary.verdict}`}{config && ` · ${config.name}`}</p>
    {changedPass && <p>{vi ? "Bản ghi cho thấy vi phạm theo quy tắc mới. Kết quả đã lưu vẫn là PASS."
      : "The recording fails under the new rules. The saved result remains PASS."}</p>}
    <dl>{checks.map(row)}</dl>
  </section>;
}

export function Flow3Telemetry(props: Props) {
  const [revision, setRevision] = useState(0);
  return <RunTelemetry key={`${props.run.id}/${props.live}/${revision}`}
    {...props} retry={() => setRevision(value => value + 1)} />;
}

function RunTelemetry({ client, run, campaign, oracle, result, live, retry, comparison, onFindings }: Props & { retry: () => void }) {
  const vi = useLocale().locale === "vi";
  const { data, phase } = useFeed(client, run.id, live);
  const start = data.frames[0]?.t ?? 0, end = data.frames.at(-1)?.t ?? 0;
  const player = useReplayClock(start, end);
  const onDuration = comparison?.onDuration;
  useEffect(() => { onDuration?.(end); }, [onDuration, end]);
  const cursor = comparison?.time ?? player.position;
  const index = live ? data.frames.length - 1 : frameIndexAt(data.frames, cursor);
  const finished = !live && (phase === "missing" || phase === "error" || (!!data.end && cursor >= end));
  const frame = data.frames[index];
  const evaluation = !live && result?.runId === run.id && result.campaignId === campaign.id
    ? campaignEvaluation(campaign, result) : undefined;
  const config = !campaign.oracleConfigId || oracle?.id === campaign.oracleConfigId ? oracle : undefined;
  const name = run.mapName ?? campaign.scenarios?.find(s => s.scenarioVersionId === run.scenarioVersionId)?.mapName ?? "";

  const findings = useMemo(() => telemetryFindings(data, config, name, evaluation), [data, config, name, evaluation]);
  const events = useMemo(() => Object.entries(findings.detected ?? {})
    .map(([check, at]) => ({ check, at })).sort((a, b) => a.at - b.at), [findings]);
  const stoppedBy = data.end?.outcome === "STOPPED_ON_VIOLATION"
    ? firstFailure(evaluation, config, events) ?? firstFailure(undefined, config, events) : undefined;
  useEffect(() => {
    if (!onFindings || !data.header || !config) return;
    onFindings(run.id, events);
  }, [onFindings, run.id, data.header, config, events]);

  return <div className={comparison ? "f3t f3t-compare" : "f3t"} aria-label={vi ? "Dữ liệu CARLA" : "CARLA telemetry"}>
    <div className="f3t-layout">
      <Information frame={frame} />
      <OraclePanel data={data} frame={frame} config={config} evaluation={evaluation} live={live}
        findings={findings} index={index} cursor={cursor} finished={finished} stoppedBy={stoppedBy}
        seek={live ? undefined : comparison ? comparison.seek : player.seek} />
      <div className="f3t-view">
        <TelemetryMap name={name} data={data} index={index} phase={phase} live={live} retry={retry} />
        {!live && !comparison && end > start && <div className="f3t-replay">
          <button type="button" onClick={player.toggle} aria-label={player.playing
            ? (vi ? "Tạm dừng" : "Pause replay") : (vi ? "Phát lại" : "Play replay")}>
            <Icon name={player.playing ? "pause" : "play"} size={15} />
          </button>
          <input type="range" aria-label={vi ? "Thời điểm phát lại" : "Replay time"} min={start} max={end} step="0.01"
            value={player.position} onChange={e => player.seek(Number(e.target.value))} />
          <span>{measure(player.position, 2)} / {measure(end, 2)} s</span>
        </div>}
      </div>
    </div>
  </div>;
}
