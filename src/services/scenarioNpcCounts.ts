import { editableActors } from "./scenarioComposer";
import { teamNumber, teamObject, type TeamJson, type TeamObject } from "./teamContracts";

/** Count configured participants, excluding the ego and static obstacles. */
export function scenarioNpcCounts(content: TeamObject) {
  const traffic = teamObject(content.traffic);
  const count = (group: TeamJson) => {
    const value = teamNumber(teamObject(group).count, content);
    return Number.isSafeInteger(value) && value > 0 ? value : 0;
  };
  const explicit = editableActors(content).length;
  const vehicles = count(traffic.npc_vehicles);
  const pedestrians = count(traffic.pedestrians);
  return { explicit, vehicles, pedestrians, total: explicit + vehicles + pedestrians };
}
