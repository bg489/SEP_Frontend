import { mapLabel } from "../data/mapNames";
import { useLocale } from "../localeContext";
import type { DemoScenario } from "../services/campaignDemo";
import { actorAppearance } from "../services/scenarioComposer";
import type { RoadData } from "../services/scenarioRoadPlanner";
import type { TeamApiClient, TeamObject } from "../services/teamContracts";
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

// Pairs are spawn indices on each town's directed lane graph. A single index
// represents a stationary car. Allow extra time for the controlled lights.
type Scene = {
  ego: [start: number, goal: number];
  traffic: ([start: number, goal: number, kmh: number] | [parked: number])[];
  seconds?: number;
};
const scenes: Record<string, Scene> = {
  A: { ego: [239, 38], traffic: [[123, 40, 50], [118, 47, 36], [1, 21, 38]] },
  B: { ego: [125, 106], traffic: [[115, 86, 40], [291, 72, 40]] },
  C: { ego: [13, 85], traffic: [], seconds: 19 },
  D: { ego: [126, 61], traffic: [[64, 61, 48]] },
  E: { ego: [41, 2], traffic: [[142, 84, 32], [26, 57, 35]], seconds: 26 },
  F: { ego: [113, 72], traffic: [[103], [86], [72]] },
};
const models = ["vehicle.audi.tt", "vehicle.nissan.patrol", "vehicle.ford.mustang"];
const point = (index: number) => ({ spawn_point_index: index });
const trigger = (time_s: number) => ({ type: "simulation_time", time_s });
const noEdit = () => {};

export function CampaignScenarioPreview({ scenario, onBack }: { scenario: DemoScenario; onBack: () => void }) {
  const vi = useLocale().locale === "vi";
  const name = scenario.town === 10 ? "Town10HD" : `Town0${scenario.town}`;
  const { ego, traffic, seconds } = scenes[scenario.id];
  const events: TeamObject[] = [];
  const actors = traffic.map(([start, goal, speed], index) => {
    const id = `npc_${index + 1}`;
    if (goal !== undefined && speed !== undefined) events.push({
      type: "vehicle_crossing", actor_ref: id, trigger: trigger(0),
      params: { destination: point(goal), speed_kmh: speed },
    });
    return { id, type: "vehicle", blueprint: models[index], spawn: point(start), behavior: goal === undefined ? "idle" : "scripted" };
  });
  if (scenario.id === "C") events.push(
    { type: "traffic_light_override", trigger: trigger(2), params: { state: "red", duration_s: 5 } },
    { type: "traffic_light_override", trigger: trigger(7), params: { state: "green", duration_s: 10 } },
  );
  if (scenario.id === "E") events.push(
    { type: "traffic_light_override", trigger: trigger(0), params: { state: "red", duration_s: 17 } },
  );
  const content: TeamObject = {
    map: { name }, route: { start: point(ego[0]), goal: point(ego[1]) },
    ego_vehicle: { target_speed_kmh: scenario.values[0] }, actors, events,
  };
  if (scenario.id === "A") content.extensions = { canvasPlayback: { speeds: [{ id: "npc_1", at: 3, speed: 5 }] } };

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
    </div>
  </div>;
}
