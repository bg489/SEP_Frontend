import type { DemoScenario } from "./campaignDemo";
import type { TeamObject } from "./teamContracts";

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
  F: { ego: [113, 72], traffic: [[103], [86], [72]], seconds: 30 },
  G: { ego: [13, 85], traffic: [], seconds: 15 },
  H: { ego: [13, 85], traffic: [], seconds: 25 },
};
const models = ["vehicle.audi.tt", "vehicle.nissan.patrol", "vehicle.ford.mustang"];
const point = (index: number) => ({ spawn_point_index: index });
const trigger = (time_s: number) => ({ type: "simulation_time", time_s });

export function createDemoScene(scenario: DemoScenario) {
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
  if (scenario.id === "A") events.push(
    { type: "lead_vehicle_brake", actor_ref: "npc_1", trigger: trigger(3),
      params: { deceleration_ms2: 6, target_speed_kmh: 5 } },
  );
  if (scenario.id === "C") events.push(
    { type: "traffic_light_override", trigger: trigger(2), params: { state: "red", duration_s: 5 } },
    { type: "traffic_light_override", trigger: trigger(7), params: { state: "green", duration_s: 10 } },
  );
  if (scenario.id === "E") events.push(
    { type: "traffic_light_override", trigger: trigger(0), params: { state: "red", duration_s: 17 } },
  );
  if (scenario.id === "G") events.push(
    { type: "traffic_light_override", trigger: trigger(0), params: { state: "green", duration_s: 10 } },
    { type: "traffic_light_override", trigger: trigger(2.65), params: { state: "red", duration_s: 12 } },
  );
  if (scenario.id === "H") events.push(
    { type: "traffic_light_override", trigger: trigger(0), params: { state: "red", duration_s: 30 } },
  );
  const content: TeamObject = {
    map: { name }, route: { start: point(ego[0]), goal: point(ego[1]), speed_limit_kmh: scenario.values[0] },
    ego_vehicle: { target_speed_kmh: scenario.values[0] }, actors,
    events: events.map((event, i) => ({ ...event, id: "event_" + (i + 1) })),
    execution: { timeout_s: seconds ?? 60 },
  };
  return { content, name, actors, seconds };
}
