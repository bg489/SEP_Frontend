// Run "node scripts/export-scenario-templates.mjs [backend root]" when the API's
// embedded templates change. Only the generated JSON is needed by the app.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const api = resolve(process.argv[2] ?? "../Backend", "backend/AutoScenarioX.Api");
const project = readFileSync(resolve(api, "AutoScenarioX.Api.csproj"), "utf8");
const previews = {};
const embedded = /<EmbeddedResource\s+Include="([^"]+)"\s+LogicalName="AutoScenarioX\.Api\.Templates\.(\w+)\.json"/g;
for (const [, path, key] of project.matchAll(embedded)) {
  const source = readFileSync(resolve(api, path.replaceAll("\\", "/")), "utf8");
  const { map, route, ego_vehicle, actors, events, traffic, parameters, execution } = JSON.parse(source.replace(/^\uFEFF/, ""));
  previews[key] = {
    map, route, ego_vehicle, actors, traffic, execution,
    events: events.map(({ id, type, trigger, actor_ref, params }) => ({ id, type, trigger, actor_ref, params })),
    parameters: Object.fromEntries(Object.entries(parameters).map(([name, { value }]) => [name, { value }])),
  };
}
if (!Object.keys(previews).length) throw new Error("No scenario templates found in the API project.");
const output = new URL("../src/data/scenarioTemplatePreviews.json", import.meta.url);
writeFileSync(output, JSON.stringify(previews, null, 2) + "\n");
