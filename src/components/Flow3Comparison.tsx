import { useState } from "react";
import { useReplayClock } from "../hooks/useReplayClock";
import { useLocale } from "../localeContext";
import type { TimedFinding } from "../services/flow3Findings";
import type { RunResult, TeamRun } from "../services/teamOperations";
import { Flow3Preview } from "./Flow3Preview";
import type { CampaignProps } from "./Flow3Shared";
import { Flow3Telemetry } from "./Flow3Telemetry";
import { Icon } from "./Icon";
import "./Flow3Comparison.css";

type Props = CampaignProps & {
  run: TeamRun;
  result?: RunResult;
  onFindings?: (id: string, findings: TimedFinding[]) => void;
};

export function Flow3Comparison({ client, run, campaign, oracle, result, onFindings }: Props) {
  const vi = useLocale().locale === "vi";
  const [planned, setPlanned] = useState(0);
  const [recorded, setRecorded] = useState(0);
  // Use seconds, not percentages. Hold the shorter track at its final frame.
  const duration = Math.max(planned, recorded);
  const { position, seek, playing, toggle } = useReplayClock(0, duration);
  const progress = (end: number) => end > 0 && <span>
    {position >= end && (vi ? "Đã kết thúc · " : "Ended · ")}
    {end.toFixed(2)} s
  </span>;
  return <div className="f3-compare">
    <div className="f3-compare-controls">
      <button type="button" onClick={toggle} disabled={!duration}
        aria-label={playing ? vi ? "Tạm dừng đối chiếu" : "Pause comparison" : vi ? "Phát đối chiếu" : "Play comparison"}>
        <Icon name={playing ? "pause" : "play"} size={16} />
      </button>
      <strong>{vi ? "Phát đồng bộ" : "Synced playback"}</strong>
      <input type="range" min={0} max={duration || 1} step="0.01" value={position} disabled={!duration}
        aria-label={vi ? "Thời điểm đối chiếu" : "Comparison time"} onChange={e => seek(Number(e.target.value))} />
      <span>{position.toFixed(2)} / {duration.toFixed(2)} s</span>
    </div>
    <section aria-label={vi ? "Mô phỏng 2D" : "2D simulation"}>
      <h4><Icon name="route" size={17} />{vi ? "Mô phỏng 2D" : "2D simulation"}{progress(planned)}</h4>
      <Flow3Preview client={client} versionId={run.scenarioVersionId} oracle={oracle}
        comparison={{ time: Math.min(position, planned), onDuration: setPlanned }} />
    </section>
    <section aria-label={vi ? "Chạy thật CARLA" : "CARLA replay"}>
      <h4><Icon name="activity" size={17} />{vi ? "Chạy thật CARLA" : "CARLA replay"}{progress(recorded)}</h4>
      <Flow3Telemetry client={client} campaign={campaign} run={run} oracle={oracle} result={result} onFindings={onFindings}
        live={false} comparison={{ time: Math.min(position, recorded), onDuration: setRecorded, seek }} />
    </section>
  </div>;
}
