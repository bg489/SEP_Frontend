import { useEffect, useState } from "react";
import { mapLabel } from "../data/mapNames";
import { useScenarioOracle } from "../hooks/useScenarioOracle";
import { useLocale } from "../localeContext";
import type { DemoScenario } from "../services/campaignDemo";
import { createDemoScene } from "../services/campaignScene";
import { actorAppearance, editableActors } from "../services/scenarioComposer";
import type { RoadData } from "../services/scenarioRoadPlanner";
import { teamNumber, teamObject, teamString, type TeamApiClient, type TeamExecutionPackage, type TeamObject } from "../services/teamContracts";
import { TeamScenarioService } from "../services/teamScenarios";
import { Icon } from "./Icon";
import { OraclePreviewNotice } from "./TeamScenarioConditions";
import { ScenarioRouteCanvas } from "./ScenarioRouteCanvas";
import "./CampaignScenarioPreview.css";

// Resolve the canvas's map request from the same local CARLA export as its lane planner.
const roads = import.meta.glob<string>("../data/roads/*.json", { query: "?raw", import: "default" });
const localMaps: TeamApiClient = {
  async request<T>(path: string) {
    const mapName = path.split("/").at(-1);
    const { spawns, edges }: RoadData = JSON.parse(await roads[`../data/roads/${mapName}.json`]());
    // Parked vehicles have no trajectory. Use the nearest directed lane segment for their heading.
    const spawnPoints = spawns.map(([x, y, z, lane], index) => {
      const shape = edges[lane]?.[4] ?? [];
      let nearest = Infinity, yaw: number | undefined;
      for (let i = 1; i < shape.length; i++) {
        const [ax, ay] = shape[i - 1], [bx, by] = shape[i];
        const distance = Math.hypot(x - (ax + bx) / 2, y - (ay + by) / 2);
        if (distance >= nearest || (ax === bx && ay === by)) continue;
        nearest = distance;
        yaw = Math.atan2(by - ay, bx - ax) * 180 / Math.PI;
      }
      return { index, x, y, z, yaw };
    });
    return { mapName, spawnPoints } as T;
  },
  async download() { throw new Error("No downloads in a campaign preview"); },
};

const noEdit = () => {};

type HeadingProps = { name: string; map: string; onBack: () => void };

function Heading({ name, map, onBack }: HeadingProps) {
  const vi = useLocale().locale === "vi";
  return <div className="campaign-preview-heading">
    <button className="btn btn-light" type="button" onClick={onBack}>
      <Icon name="arrow-right" size={15} />{vi ? "Quay lại" : "Back"}
    </button>
    <h3>{name}</h3>
    {map && <span><Icon name="map" size={15} />{map}</span>}
    <span><Icon name="eye" size={15} />{vi ? "Chỉ xem" : "Read-only"}</span>
  </div>;
}

function Legend({ content, peak }: { content: TeamObject; peak?: number }) {
  const vi = useLocale().locale === "vi";
  const actors = editableActors(content);
  return <div className="campaign-preview-legend">
    {["ego", ...actors.map(actor => teamString(actor.id))].map(id => {
      const { label, color } = actorAppearance(content, id);
      return <span key={id}><i style={{ backgroundColor: color }} />{label}</span>;
    })}
    {peak !== undefined && actors.length > 0 && <span>{vi
      ? `Cùng làn và hướng với Ego trên cùng đoạn đường · tối đa ${peak}/${actors.length} xe NPC (ước tính)`
      : `Up to ${peak}/${actors.length} NPC vehicles share Ego’s lane and direction (est.)`}</span>}
  </div>;
}

// The offline training examples have no API client or campaign pin.
const demoRules = {
  collision: true, ttc: true, laneInvasion: true, redLight: true, freezing: true,
  ttcThresholdS: 2, freezingMaxStillS: 10, routeGoalToleranceM: 5,
};

export function CampaignScenarioPreview({ scenario, onBack }: { scenario: DemoScenario; onBack: () => void }) {
  const { name, seconds, content } = createDemoScene(scenario);
  return <div className="campaign-scenario-preview">
    <Heading name={scenario.name} map={mapLabel(name)} onBack={onBack} />
    <ScenarioRouteCanvas key={scenario.id} client={localMaps} previewRules={demoRules} content={content} readOnly activeActor="ego"
      onChange={noEdit} onSelectActor={noEdit} durationSeconds={seconds} />
    <Legend content={content} peak={scenario.values[1]} />
  </div>;
}

export function ReadyScenarioPreview({ client, versionId, ...heading }: HeadingProps & {
  client: TeamApiClient; versionId: string;
}) {
  const vi = useLocale().locale === "vi";
  const oracle = useScenarioOracle(client);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ versionId: string; retry: number; data?: TeamExecutionPackage }>();
  useEffect(() => {
    let current = true;
    // An editor draft can be newer than the selected version. Preview only
    // the immutable package the runner receives, with parameters resolved.
    void Promise.resolve().then(async () => {
      if (!current) return;
      const data = await new TeamScenarioService(client).executionPackage(versionId);
      if (current) setResult({ versionId, retry, data: data.scenarioVersionId === versionId ? data : undefined });
    }).catch(() => { if (current) setResult({ versionId, retry }); });
    return () => { current = false; };
  }, [client, versionId, retry]);
  const ready = result?.versionId === versionId && result.retry === retry;
  const data = ready ? result.data : undefined;
  const content = data?.resolvedContent;
  return <div className="campaign-scenario-preview">
    <Heading {...heading} />
    {!ready ? <p role="status">{vi ? "Đang tải kịch bản…" : "Loading scenario…"}</p>
      : !content || !data?.runnable || !teamString(teamObject(content.map).name) ? <div className="cm-row" role="alert">
        <span>{vi ? "Không thể xem trước kịch bản." : "Could not preview this scenario."} {data?.issues?.join(" ")}</span>
        <button type="button" className="btn btn-light" onClick={() => setRetry(n => n + 1)}>
          {vi ? "Thử lại" : "Try again"}
        </button>
      </div> : <>
        <ScenarioRouteCanvas key={versionId} client={client} content={content} readOnly activeActor="ego"
          onChange={noEdit} onSelectActor={noEdit} durationSeconds={teamNumber(teamObject(content.execution).timeout_s)}
          previewRules={oracle.rules} rulesLoading={!oracle.latest} />
        <OraclePreviewNotice state={oracle} />
        <Legend content={content} />
      </>}
  </div>;
}
