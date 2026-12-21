import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ScenarioEditor } from "../components/ScenarioEditor";
import { LocaleContext } from "../localeContext";
import { loadScenarioRoads } from "../services/loadScenarioRoads";
import { scenarioNpcCounts } from "../services/scenarioNpcCounts";
import { routeProjection } from "../services/scenarioRouteMap";
import { canvasActors } from "../services/scenarioRoutes";
import { scenarioTemplatePreview } from "../services/scenarioTemplatePreview";
import { createWalkways, loadWalkways } from "../services/scenarioWalkways";
import type { TeamApiClient, TeamScenarioTemplate } from "../services/teamContracts";
import { TeamScenarioService } from "../services/teamScenarios";

// Only the CARLA 0.9.16 spawn points referenced by the bundled examples.
const spawns: Record<string, number[][]> = {
  Town03: [
    [8, -55.05, 0.546, 0.275, 1.667], [10, -77.887, 23.344, 0.35, -90.156],
    [15, -74.387, 59.432, 1.207, -90.156], [128, -78.045, -157.629, 0.275, -88.435],
    [261, -74.387, -18.55, 0.275, -90.156],
  ],
  Town04: [
    [6, 262.914, -384.844, 0.282, -179.57], [7, 260.34, -388.363, 0.282, -179.57],
    [45, 402.525, -124.738, 0.282, -89.401], [75, -6.299, -187.989, 0.282, 89.775],
    [76, -9.79, -185.575, 0.282, 89.775], [92, -5.905, -87.56, 0.282, 89.775],
    [100, -6.135, -146.16, 0.282, 89.775], [134, -5.329, 50.697, 0.282, 89.711],
    [205, 158.427, -389.158, 0.482, -179.499], [295, -8.438, 128.214, 0.282, 89.711],
    [296, -4.948, 126.296, 0.282, 89.711],
  ],
  Town05: [
    [32, -195.086, -53.569, 0.6, 89.984], [36, -195.061, 36.201, 0.6, 89.984],
    [87, -20.188, -87.924, 0.3, 0.086], [127, -177.55, 2.981, 0.3, -0.139],
    [128, -175.941, 6.478, 0.3, -0.139], [138, -140.374, -0.609, 0.3, 179.86],
    [188, -217.589, 6.673, 0.3, -0.139], [190, -219.997, 3.179, 0.3, -0.139],
    [203, -44.031, -11.262, 0.45, -90.391],
  ],
  Town10HD: [
    [52, 17.091, 28.104, 0.6, 0.159], [54, 74.799, 28.344, 0.6, 0.159],
    [95, -41.669, 48.906, 0.6, -90.161], [101, -89.886, 27.934, 0.6, 0.159],
  ],
};
const points = (name: string) => spawns[name].map(([index, x, y, z, yaw]) => ({ index, x, y, z, yaw }));
const lead: TeamScenarioTemplate = {
  key: "lead_vehicle_brake", title: "Lead vehicle brakes", summary: "", category: "braking",
  mapName: "Town04", eventTypes: ["lead_vehicle_brake"], reference: null,
};

describe("scenario template preview", () => {
  const samples: [string, string, string[], number, number, number][] = [
    ["pedestrian_crossing", "Town05", ["pedestrian_crossing"], 1, 10, 5],
    ["cut_in_brake", "Town04", ["vehicle_cut_in", "lead_vehicle_brake"], 1, 15, 0],
    ["lead_vehicle_brake", "Town04", ["lead_vehicle_brake"], 1, 10, 0],
    ["stopped_vehicle", "Town04", [], 1, 0, 0],
    ["slow_vehicle", "Town04", [], 1, 0, 0],
    ["red_light", "Town03", ["traffic_light_override"], 0, 15, 0],
    ["crossing_vehicle", "Town05", ["vehicle_crossing"], 1, 0, 0],
    ["left_turn_oncoming", "Town05", ["vehicle_crossing"], 1, 0, 0],
    ["turning_into_path", "Town10HD", ["vehicle_crossing"], 1, 0, 0],
    ["same_direction_turn", "Town03", ["vehicle_crossing"], 1, 0, 0],
    ["open_road", "Town04", [], 0, 20, 0],
  ];
  it.each(samples)("resolves %s paths and separates actors from background traffic", async (key, mapName, eventTypes, explicit, vehicles, pedestrians) => {
    const preview = scenarioTemplatePreview({ ...lead, key, mapName, eventTypes });
    expect(scenarioNpcCounts(preview)).toEqual({ explicit, vehicles, pedestrians, total: explicit + vehicles + pedestrians });
    const actors = canvasActors(preview, points(mapName));
    expect(actors).toHaveLength(1 + explicit);
    expect(actors[0].path).toHaveLength(2);
    const roads = await loadScenarioRoads(mapName);
    for (const actor of actors) {
      expect(actor.unresolvedStop).toBeFalsy();
      expect(actor.path.length).toBeGreaterThan(0);
      if (actor.kind === "pedestrian") {
        const walkways = createWalkways(await loadWalkways(mapName), routeProjection(mapName, points(mapName)));
        const path = walkways.previewPath(actor.path);
        expect(path).not.toBeNull();
        expect(walkways.validPath(path!)).toBe(true);
        expect(path![0].x).toBeCloseTo(-40.82, 1);
        expect(path![1]).toEqual(actor.path[1]);
        expect(walkways.previewPath([{ ...actor.path[0], x: -40 }, actor.path[1]])).toBeNull();
      } else if (actor.path.length > 1) expect(roads.trace(actor.path)).not.toBeNull();
    }
  });

  it("shows only the advertised map for unknown or changed samples", () => {
    for (const change of [{ key: "different" }, { key: "constructor" }, { mapName: "Town04_Opt" }, { eventTypes: [] }]) {
      const template = { ...lead, ...change };
      expect(scenarioTemplatePreview(template)).toEqual({ map: { name: template.mapName } });
    }
  });

  it("excludes static obstacles and resolves both traffic counts from parameters", () => {
    expect(scenarioNpcCounts({
      actors: [{ type: "bicycle" }, { type: "pedestrian" }, { type: "static_obstacle" }],
      traffic: { npc_vehicles: { count: { $param: "cars" } }, pedestrians: { count: { $param: "people" } } },
      parameters: { cars: { value: 3 }, people: { value: 2 } },
    })).toEqual({ explicit: 2, vehicles: 3, pedestrians: 2, total: 7 });
  });

  it("protects manual edits when selecting a sample or leaving the scenario editor", async () => {
    const request = vi.fn(async (path: string, _init?: RequestInit) => path.endsWith("/maps/Town04")
      ? { mapName: "Town04", spawnPoints: points("Town04") } : []);
    const service = new TeamScenarioService({ request: request as TeamApiClient["request"], download: vi.fn() });
    const maps = [{ mapName: "Town04", carlaVersion: "0.9.16", spawnPointCount: 372, previewImagePath: null }];
    const onBack = vi.fn();
    render(<LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}>
      <ScenarioEditor service={service} catalog={null} maps={maps} templates={[lead]} onBack={onBack} />
    </LocaleContext.Provider>);
    const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
    await screen.findByRole("button", { name: /Draw route/ });
    click(/^Main Vehicle · /);
    click("Audi TT");
    fireEvent.change(screen.getByLabelText("Scenario template"), { target: { value: lead.key } });
    click("Create from sample");
    expect(screen.getByRole("alertdialog")).toHaveAccessibleName("Use this sample?");
    click("Cancel");
    expect(request.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
    fireEvent.change(screen.getByLabelText("Scenario template"), { target: { value: "" } });
    expect(screen.getByRole("button", { name: "Main Vehicle · Audi TT" })).toBeVisible();
    click("Back to scenarios");
    click("Cancel");
    expect(onBack).not.toHaveBeenCalled();
    click("Back to scenarios");
    click("Discard changes");
    expect(onBack).toHaveBeenCalledWith(false, null);
  });

  it("keeps the preview on draft read failure, retries without another POST and trusts the server counts", async () => {
    const server = { ...scenarioTemplatePreview(lead), traffic: { npc_vehicles: { count: 4 } } };
    let reads = 0;
    const request = vi.fn(async (path: string, init?: RequestInit) => {
      if (path === "/api/v1/scenarios" && init?.method === "POST") return { id: "new", name: lead.title, hasDraft: true };
      if (path === "/api/v1/scenarios/new/draft") {
        if (++reads === 1) throw new Error("Connection interrupted");
        return { scenarioId: "new", content: server };
      }
      if (path.endsWith("/maps/Town04")) return { mapName: "Town04", spawnPoints: points("Town04") };
      return [];
    });
    const service = new TeamScenarioService({ request: request as TeamApiClient["request"], download: vi.fn() });
    const maps = [{ mapName: "Town04", carlaVersion: "0.9.16", spawnPointCount: 372, previewImagePath: null }];
    render(<LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}>
      <ScenarioEditor service={service} catalog={null} maps={maps} templates={[lead]} onBack={vi.fn()} />
    </LocaleContext.Provider>);
    fireEvent.change(screen.getByLabelText("Scenario template"), { target: { value: lead.key } });
    expect(await screen.findByRole("button", { name: /Speed · lead_car/ })).toBeDisabled();
    expect(screen.getByText("11 NPCs")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Create from sample" }));
    expect(await screen.findByText("Connection interrupted")).toBeVisible();
    expect(screen.getByRole("region", { name: "Template preview" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("5 NPCs")).toBeVisible();
    expect(await screen.findByRole("button", { name: /Draw route/ })).toBeEnabled();
    expect(request.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
  });
});
