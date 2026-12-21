import { ScenarioRoadPlanner } from "./scenarioRoadPlanner";

const sources = import.meta.glob<string>("../data/roads/*.json", { query: "?raw", import: "default" });
const roads = new Map<string, Promise<ScenarioRoadPlanner>>();

export function loadScenarioRoads(name: string): Promise<ScenarioRoadPlanner> {
  // The optimized map has the same OpenDRIVE network but different spawn indices.
  const town = name.replace(/_Opt$/, "");
  const cached = roads.get(town);
  if (cached) return cached;
  const load = sources[`../data/roads/${town}.json`];
  if (!load) return Promise.reject(new Error(`No road network for ${name}`));
  const result = load().then(raw => new ScenarioRoadPlanner(JSON.parse(raw))).catch(error => {
    roads.delete(town);
    throw error;
  });
  roads.set(town, result);
  return result;
}
