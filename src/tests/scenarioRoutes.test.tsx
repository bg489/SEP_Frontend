import { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ScenarioRouteCanvas } from "../components/ScenarioRouteCanvas";
import { LocaleContext } from "../localeContext";
import { routeProjection } from "../services/scenarioRouteMap";
import { applyCanvasRoute, canvasActors, changeCanvasSpeed, routeProblem, scenarioRouteIssue } from "../services/scenarioRoutes";
import type { TeamObject } from "../services/teamContracts";

const points = [
  { index: 11, x: -64, y: 0, z: 0.3, yaw: 0 },
  { index: 22, x: 64, y: 0, z: 0.3, yaw: 0 },
  { index: 33, x: 0, y: -64, z: 0.3, yaw: 90 },
  { index: 44, x: 0, y: 64, z: 0.3, yaw: 90 },
  { index: 55, x: 0, y: 0, z: 0.3, yaw: 90 },
];
const sample: TeamObject = {
  map: { name: "Town10HD" },
  route: { start: { spawn_point_index: 11 }, goal: { spawn_point_index: 22 }, goal_tolerance_m: 5 },
  ego_vehicle: { blueprint: "vehicle.tesla.model3", initial_speed_kmh: 0, target_speed_kmh: { $param: "speed" } },
  actors: [{ id: "npc_1", type: "vehicle", blueprint: "vehicle.audi.tt" }],
  parameters: { speed: { value: 60 } }, extensions: { oracle_config_id: "fixture" },
  events: [{ id: "crossing_1", type: "traffic_light_override", trigger: { type: "simulation_time", time_s: 2 } }],
};

describe("Scenario Management route data", () => {
  it("keeps the plotted Ego path and produces a schema-compatible NPC event", () => {
    expect(scenarioRouteIssue(sample)).toContain("npc_1");
    const drawn = applyCanvasRoute(sample, canvasActors(sample, points)[1], [points[2], points[4], points[3]]);
    expect(scenarioRouteIssue(drawn)).toBeNull();
    expect(drawn.route).toEqual(sample.route);
    expect(drawn.actors).toEqual([{
      id: "npc_1", type: "vehicle", blueprint: "vehicle.audi.tt", spawn: { spawn_point_index: 33 }, behavior: "scripted",
    }]);
    expect(drawn.events).toEqual([
      ...(sample.events as TeamObject[]),
      { id: "crossing_2", type: "vehicle_crossing", actor_ref: "npc_1",
        trigger: { type: "simulation_time", time_s: 0 }, params: { destination: { spawn_point_index: 44 }, speed_kmh: 30 } },
    ]);
    expect(drawn.extensions).toEqual({ oracle_config_id: "fixture" });
    const [ego, npc] = canvasActors(drawn, points);
    expect(npc.path).toEqual([points[2], points[3]]);
    expect(ego.speed).toBe(60);
    const changed = changeCanvasSpeed(drawn, npc, 20);
    expect(canvasActors(changed, points).map(a => a.speed)).toEqual([60, 20]);
    expect(changed.ego_vehicle).toEqual(sample.ego_vehicle);
    const redrawn = applyCanvasRoute(changed, canvasActors(changed, points)[1], [points[3], points[2]]);
    expect(redrawn.events).toHaveLength(2);
    expect(redrawn.extensions).toEqual({ oracle_config_id: "fixture" });
    expect(canvasActors(redrawn, points)[1].speed).toBe(20);
    const next = applyCanvasRoute(redrawn, ego, [points[1], points[4], points[0]]);
    expect(next.events).toEqual(redrawn.events);
    expect(next.route).toMatchObject({ start: { spawn_point_index: 22 }, goal: { spawn_point_index: 11 },
      waypoints: [{ spawn_point_index: 55 }], goal_tolerance_m: 5 });
  });

  it("ignores legacy NPC via points when previewing saved vehicle and pedestrian crossings", () => {
    const previous: TeamObject = {
      ...sample,
      actors: [
        { id: "car", type: "vehicle", spawn: { spawn_point_index: 33 } },
        { id: "walker", type: "pedestrian", spawn: { spawn_point_index: 11 } },
      ],
      events: [
        { type: "vehicle_crossing", actor_ref: "car", params: { destination: { spawn_point_index: 44 } } },
        { type: "pedestrian_crossing", actor_ref: "walker", params: { sync: { point: { spawn_point_index: 22 } } } },
      ],
      extensions: { canvasRoutes: { car: [{ spawn_point_index: 999 }], walker: [{ spawn_point_index: 55 }] } },
    };
    const [, car, walker] = canvasActors(previous, points);
    expect(car.path).toEqual([points[2], points[3]]);
    expect(walker.path).toEqual([points[0], points[1]]);
  });

  it("keeps the walker target and walking speed in the pedestrian event", () => {
    const scenario: TeamObject = { ...sample, actors: [{ id: "walker", type: "pedestrian", blueprint: "walker.pedestrian.0001" }] };
    const drawn = applyCanvasRoute(scenario, canvasActors(scenario, points)[1], [{ x: 0, y: 5 }, { x: 3, y: 3 }, { x: 0, y: -5 }]);
    const actor = canvasActors(drawn, points)[1];
    expect(drawn.extensions).toEqual(scenario.extensions);
    expect(actor.speed).toBe(1.4);
    expect(actor.path).toHaveLength(2);
    expect(changeCanvasSpeed(drawn, actor, 6.1)).toBe(drawn);
    const changed = changeCanvasSpeed(drawn, actor, 1.9);
    expect((changed.events as TeamObject[])[1]).toMatchObject({
      type: "pedestrian_crossing", params: { speed_ms: 1.9, sync: { point: { x: 0, y: -5 } } },
    });
  });

  it("flags a missing waypoint instead of previewing an incomplete prefix", () => {
    const route = { start: { spawn_point_index: 11 }, waypoints: [{ spawn_point_index: 999 }], goal: { spawn_point_index: 22 } };
    const [ego, newNpc] = canvasActors({ ...sample, route }, points);
    expect(ego.unresolvedStop).toBe(true);
    expect(newNpc.unresolvedStop).toBe(false);
  });

  it("blocks overlaps and start/goal collisions before writing", () => {
    const [ego, npc] = canvasActors(sample, points);
    expect(routeProblem(sample, npc, [points[0], points[2]], points, false)).toContain("already starts");
    expect(routeProblem(sample, ego, [points[0], points[0]], points, false)).toContain("different");
    expect(routeProblem(sample, ego, [points[0], { ...points[1], x: -60 }], points, false)).toContain("5 m");
    expect(scenarioRouteIssue({})).toContain("main vehicle");
  });

  it.each(["Town01", "Town02", "Town03", "Town04", "Town05", "Town10HD", "Town04_Opt"])(
    "returns the original CARLA spawn when picking a projected point on %s", name => {
      const projection = routeProjection(name, points);
      for (const point of points) expect(projection.pick(projection.project(point))).toBe(point);
      expect(projection.pick({ x: 9999, y: 9999 })).toBeNull();
    });
});

// Town10HD spawns 0, 51, 134, 32, 31 mapped to the draft's test indices.
const townSpawns = [
  { index: 11, x: -64.645, y: 24.471, z: 0.6, yaw: 0.159 },
  { index: 22, x: 19.601, y: 24.611, z: 0.6, yaw: 0.159 },
  { index: 33, x: 27.142, y: 66.283, z: 0.6, yaw: -179.927 },
  { index: 44, x: -7.967, y: 66.283, z: 0.6, yaw: -179.927 },
  { index: 55, x: 6.007, y: 66.283, z: 0.6, yaw: -179.927 },
];

it("places Town05 landmarks on the correct sides of the aerial photo, including the optimized variant", () => {
  const landmarks = [
    { index: 131, x: -191.567, y: 14.351, z: 0.6, yaw: 89.984 },
    { index: 68, x: -88.963, y: 91.465, z: 0.3, yaw: 0.066 },
  ];
  for (const name of ["Town05", "Town05_Opt"]) {
    const map = routeProjection(name, landmarks);
    // Two adjacent streets bracketing the south-east city block on a 600 px photo.
    const road = [{ x: 319, y: 471 }, { x: 394, y: 366 }];
    for (const [i, actual] of landmarks.entries()) {
      const { x, y } = map.project(actual);
      expect(Math.hypot(x - road[i].x, y - road[i].y)).toBeLessThan(2);
      expect(map.pick(road[i])).toBe(actual);
    }
    expect(map.pick({ x: 360, y: 420 })).toBeNull();
  }
});

it("plays the Town03 roundabout along the same lanes as the visible route", async () => {
  const spawnPoints = [
    { index: 219, x: -2.648, y: -50.371, z: 0.275, yaw: 92 },
    { index: 250, x: 44.424, y: 7.184, z: 0.275, yaw: 0.856 },
  ];
  const client = { request: vi.fn().mockResolvedValue({ mapName: "Town03", spawnPoints }), download: vi.fn() };
  const content = { map: { name: "Town03" }, ego_vehicle: { target_speed_kmh: 36 },
    route: { start: { spawn_point_index: 219 }, goal: { spawn_point_index: 250 } } };
  const { container } = render(<LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}>
    <ScenarioRouteCanvas activeActor="ego" content={content} client={client}
    onSelectActor={vi.fn()} onChange={vi.fn()} />
  </LocaleContext.Provider>);
  const marker = await screen.findByRole("button", { name: /Speed · Ego/ });
  const line = container.querySelector("polyline")!.getAttribute("points")!.split(" ");
  expect(line.length).toBeGreaterThan(50);
  const position = () => [parseFloat(marker.style.left), parseFloat(marker.style.top)];
  const start = position();
  const slider = screen.getByRole("slider", { name: "Preview time" });
  // After 60 m the car is above the island. A straight shortcut heads down.
  fireEvent.change(slider, { target: { value: "6" } });
  const [x, y] = position();
  expect(y).toBeLessThan(start[1] - 10);
  expect(Math.min(...line.map(point => {
    const [px, py] = point.split(",").map(Number);
    return Math.hypot(px - x, py - y);
  }))).toBeLessThan(6);
  fireEvent.change(slider, { target: { value: "14" } });
  expect(position()[1]).toBeGreaterThan(start[1] + 30);
});

it("previews, applies and reloads an alternate Town05 route without a shortcut", async () => {
  const spawnPoints = [
    { index: 232, x: -141.632, y: 87.905, z: 0.3, yaw: 0 },
    { index: 298, x: 155.015, y: -5.702, z: 0.6, yaw: 0 },
  ];
  const client = { request: vi.fn().mockResolvedValue({ mapName: "Town05", spawnPoints }), download: vi.fn() };
  const content = { map: { name: "Town05" }, route: { start: { spawn_point_index: 232 }, goal: { spawn_point_index: 298 } } };
  const change = vi.fn(), valid = vi.fn();
  const view = (value: TeamObject) => <LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}>
    <ScenarioRouteCanvas activeActor="ego" content={value} client={client}
    onSelectActor={vi.fn()} onChange={change} onRouteValidityChange={valid} />
  </LocaleContext.Provider>;
  const { container, rerender } = render(view(content));
  fireEvent.click(await screen.findByRole("button", { name: /Draw route/ }));
  const map = container.querySelector("svg.drawing")!;
  for (const dot of map.querySelectorAll('circle[stroke="#105339"]')) {
    const options = { button: 0, pointerId: 1, clientX: Number(dot.getAttribute("cx")), clientY: Number(dot.getAttribute("cy")) };
    fireEvent.pointerDown(map, options);
    fireEvent.pointerUp(map, options);
  }
  expect(screen.getByText(/Detour found/)).toBeVisible();
  const drawn = container.querySelector("polyline")!.getAttribute("points");
  expect(drawn!.split(" ").length).toBeGreaterThan(100);
  fireEvent.click(screen.getByRole("button", { name: "Apply route" }));
  const saved = change.mock.calls[0][0];
  expect(saved.route).toMatchObject({ ...content.route, waypoints: [
    { x: expect.any(Number), y: expect.any(Number), z: expect.any(Number) },
  ] });
  rerender(view(saved));
  expect(valid).toHaveBeenLastCalledWith(true);
  expect(container.querySelector("polyline")!.getAttribute("points")).toBe(drawn);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("draws through real spawn points and locks changes when showing a published route", async () => {
  const client = { request: vi.fn().mockResolvedValue({ mapName: "Town10HD", spawnPoints: townSpawns }), download: vi.fn() };
  const onChange = vi.fn(), onDrawingChange = vi.fn();
  function view(readOnly: boolean) {
    return <LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}>
      <ScenarioRouteCanvas content={sample} client={client} activeActor="npc_1" onSelectActor={vi.fn()} readOnly={readOnly}
        onDrawingChange={onDrawingChange} onChange={onChange}/>
    </LocaleContext.Provider>;
  }
  const { rerender } = render(view(false));
  fireEvent.click(await screen.findByRole("button", { name: /Draw route/ }));
  const map = screen.getByLabelText("Town 10");
  const roadPoints = map.querySelectorAll(":scope > circle");
  const pos = (index: number) => ({
    clientX: Number(roadPoints[index].getAttribute("cx")), clientY: Number(roadPoints[index].getAttribute("cy")),
    pointerId: 1, button: 0,
  });
  fireEvent.pointerDown(map, pos(2));
  fireEvent.pointerUp(map, pos(2));
  expect(screen.getByRole("button", { name: "Apply route" })).toBeDisabled();
  fireEvent.pointerDown(map, pos(4));
  fireEvent.pointerUp(map, pos(4));
  expect(screen.getByText(/replace the destination/)).toBeVisible();
  fireEvent.pointerDown(map, pos(3));
  fireEvent.pointerUp(map, pos(3));
  // Only the most recent target remains. Undo once to return to the spawn.
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  expect(screen.getByRole("button", { name: "Apply route" })).toBeDisabled();
  fireEvent.pointerDown(map, pos(4));
  fireEvent.pointerUp(map, pos(3));
  fireEvent.click(screen.getByRole("button", { name: "Apply route" }));
  expect(onChange).toHaveBeenCalledWith(applyCanvasRoute(sample, canvasActors(sample, townSpawns)[1], [townSpawns[2], townSpawns[3]]));
  expect(onDrawingChange).toHaveBeenLastCalledWith(false);
  fireEvent.click(screen.getByRole("button", { name: /Draw route/ }));
  rerender(view(true));
  expect(screen.queryByRole("button", { name: /Draw route|Apply route/ })).not.toBeInTheDocument();
  expect(onDrawingChange).toHaveBeenLastCalledWith(false);
  expect(onChange).toHaveBeenCalledTimes(1);
});

it("shows live km/h for vehicles and pedestrians, including background traffic and delayed starts", async () => {
  const client = { request: vi.fn().mockResolvedValue({ mapName: "Town10HD", spawnPoints: townSpawns }), download: vi.fn() };
  const content: TeamObject = {
    ...sample,
    actors: [
      { id: "car", type: "vehicle", behavior: "idle", spawn: { spawn_point_index: 33 } },
      { id: "walker", type: "pedestrian", blueprint: "walker.pedestrian.0001", spawn: { x: 0, y: 59.5 } },
    ],
    events: [{ type: "pedestrian_crossing", actor_ref: "walker", trigger: { type: "simulation_time", time_s: 2 },
      params: { speed_ms: 1.4, sync: { point: { x: 0, y: 78 } } } }],
    traffic: { npc_vehicles: { count: 1 }, pedestrians: { count: 1, running_probability: 1 } },
  };
  const { container } = render(<LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}>
    <ScenarioRouteCanvas activeActor="ego" content={content} client={client} durationSeconds={20}
      onSelectActor={vi.fn()} onChange={vi.fn()} />
  </LocaleContext.Provider>);
  const walker = await screen.findByRole("button", { name: /5\.04 km\/h/ });
  const timeline = screen.getByRole("slider", { name: "Preview time" });
  // The seeded background walker spawns outside the initial route-focused view.
  fireEvent.click(screen.getByRole("button", { name: "Whole map" }));
  expect(container.querySelectorAll(".rc-marker .rc-live-speed")).toHaveLength(3);
  expect(container.querySelector('[data-background="vehicle"]')).toHaveTextContent(/\d+ km\/h/);
  expect(container.querySelector('[data-background="pedestrian"]')).toHaveTextContent("10.8 km/h");
  expect(walker).toHaveTextContent("0 km/h");
  fireEvent.change(timeline, { target: { value: "3" } });
  expect(walker).toHaveTextContent("5.04 km/h");
  expect(walker).toHaveAttribute("data-speed", "1.40");
  expect(container.querySelectorAll(".rc-marker")[1]).toHaveTextContent("0 km/h");
  fireEvent.change(timeline, { target: { value: "18" } });
  expect(walker).toHaveTextContent("0 km/h");
});

it("edits only the selected vehicle, previews both and keeps the paused time", async () => {
  const client = { request: vi.fn().mockResolvedValue({ mapName: "Town10HD", spawnPoints: townSpawns }), download: vi.fn() };
  const pending = vi.fn();
  const initial = applyCanvasRoute(sample, canvasActors(sample, townSpawns)[1], [townSpawns[2], townSpawns[3]]);
  function Harness() {
    const [content, update] = useState(initial);
    const [actor, select] = useState("ego");
    return <LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}>
      <ScenarioRouteCanvas client={client} content={content} activeActor={actor} onSelectActor={select} onChange={update}
        durationSeconds={20} onDrawingChange={pending} />
    </LocaleContext.Provider>;
  }
  render(<Harness />);
  const marker = await screen.findByRole("button", { name: /Speed · Ego · 60/ });
  fireEvent.click(marker);
  fireEvent.change(screen.getByRole("spinbutton", { name: "Speed" }), { target: { value: "35" } });
  fireEvent.click(screen.getByRole("button", { name: "Increase speed" }));
  expect(screen.getByRole("button", { name: /Speed · Ego · 36/ })).toBeVisible();
  expect(screen.getByRole("button", { name: /Speed · NPC 1 · 30/ })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  const timeline = screen.getByRole("slider", { name: "Preview time" });
  const left = marker.style.left;
  // Spawn 0 is already on the stop line of red signal 949. The vehicle
  // moves only once its direction receives a green light.
  fireEvent.change(timeline, { target: { value: "4" } });
  expect(marker.style.left).toBe(left);
  expect(marker).toHaveTextContent("0 km/h");
  fireEvent.click(screen.getByRole("button", { name: "Green" }));
  expect((timeline as HTMLInputElement).valueAsNumber).toBe(4);
  fireEvent.change(timeline, { target: { value: "6" } });
  expect(marker.style.left).not.toBe(left);
  fireEvent.click(screen.getByRole("button", { name: "Play" }));
  fireEvent.click(screen.getByRole("button", { name: "Pause" }));
  expect(screen.getByRole("button", { name: /Speed · NPC 1/ })).toHaveTextContent(/\d+ km\/h/);
  expect((timeline as HTMLInputElement).valueAsNumber).toBeGreaterThanOrEqual(6);
  fireEvent.click(screen.getByRole("button", { name: /Draw route/ }));
  await waitFor(() => expect(pending).toHaveBeenLastCalledWith(true));
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(pending).toHaveBeenLastCalledWith(false);
  expect(client.request).toHaveBeenCalledTimes(1);
});
