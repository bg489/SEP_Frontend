import previews from "../data/scenarioTemplatePreviews.json";
import type { TeamObject, TeamScenarioTemplate } from "./teamContracts";

// GET /reference/scenario-templates lists metadata only. Match the embedded
// examples exported by scripts/export-scenario-templates.mjs, never save them.
export function scenarioTemplatePreview(template: TeamScenarioTemplate): TeamObject {
  if (Object.hasOwn(previews, template.key)) {
    const sample = previews[template.key as keyof typeof previews];
    const types = new Set(sample.events.map(event => event.type));
    if (sample.map.name === template.mapName && template.eventTypes.length === types.size
      && template.eventTypes.every(type => types.has(type))) return sample as TeamObject;
  }
  // A new or changed template can still show the correct town without inventing a route.
  return { map: { name: template.mapName } };
}
