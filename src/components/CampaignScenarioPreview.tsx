import { mapLabel } from "../data/mapNames";
import { useLocale } from "../localeContext";
import type { DemoScenario } from "../services/campaignDemo";
import { createDemoScene } from "../services/campaignScene";
import { actorAppearance } from "../services/scenarioComposer";
import type { RoadData } from "../services/scenarioRoadPlanner";
import type { TeamApiClient } from "../services/teamContracts";
import { Icon } from "./Icon";
import { ScenarioRouteCanvas } from "./ScenarioRouteCanvas";
import "./CampaignScenarioPreview.css";

// Resolve the canvas's map request from the same local CARLA export as its lane planner.
const roads = import.meta.glob<string>("../data/roads/*.json", { query: "?raw", import: "default" });
const localMaps: TeamApiClient = {
  async request<T>(path: string) {
    const mapName = path.split("/").at(-1);
    const { spawns }: RoadData = JSON.parse(await roads[`../data/roads/${mapName}.json`]());
    // The canvas derives moving vehicles' headings from their traced lanes.
    const spawnPoints = spawns.map(([x, y, z], index) => ({ index, x, y, z, yaw: 0 }));
    return { mapName, spawnPoints } as T;
  },
  async download() { throw new Error("No downloads in a campaign preview"); },
};

const noEdit = () => {};

export function CampaignScenarioPreview({ scenario, onBack }: { scenario: DemoScenario; onBack: () => void }) {
  const vi = useLocale().locale === "vi";
  const { name, actors, seconds, content } = createDemoScene(scenario);

  return <div className="campaign-scenario-preview">
    <div className="campaign-preview-heading">
      <button className="btn btn-light" type="button" onClick={onBack}>
        <Icon name="arrow-right" size={15} />{vi ? "Quay lại" : "Back"}
      </button>
      <h3>{scenario.name}</h3>
      <span><Icon name="map" size={15} />{mapLabel(name)}</span>
      <span><Icon name="eye" size={15} />{vi ? "Chỉ xem" : "Read-only"}</span>
    </div>
    <ScenarioRouteCanvas key={scenario.id} client={localMaps} content={content} readOnly activeActor="ego"
      onChange={noEdit} onSelectActor={noEdit} durationSeconds={seconds} />
    <div className="campaign-preview-legend">
      {["ego", ...actors.map(actor => actor.id)].map(id => {
        const { label, color } = actorAppearance(content, id);
        return <span key={id}><i style={{ backgroundColor: color }} />{label}</span>;
      })}
      {actors.length > 0 && <span>{vi
        ? `Cùng làn và hướng với Ego trên cùng đoạn đường · tối đa ${scenario.values[1]}/${actors.length} xe NPC (ước tính)`
        : `Up to ${scenario.values[1]}/${actors.length} NPC vehicles share Ego’s lane and direction (est.)`}</span>}
    </div>
  </div>;
}
