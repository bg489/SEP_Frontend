import { fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { Flow3Comparison } from "../components/Flow3Comparison";
import { Flow3Preview } from "../components/Flow3Preview";
import { useFlow3Previews } from "../hooks/useFlow3Previews";
import { LocaleContext } from "../localeContext";
import { previewSummary } from "../services/flow3Preview";
import type { OracleConfig, TeamCampaign, TeamRun } from "../services/teamOperations";

const oracle: OracleConfig = {
  id: "pinned", name: "Campaign checks", version: 3, description: null, createdAt: "",
  speedingToleranceKmh: 3, speedingMinDurationS: 1, freezingMaxStillS: 8, routeGoalToleranceM: 5,
  ttcThresholdS: 1.5, disabledChecks: [],
};
const start = { x: 157.19, y: 133.24, z: 0.3, yaw: 0 };
const content = {
  map: { name: "Town01" }, ego_vehicle: { target_speed_kmh: 36 },
  route: { start, goal: { ...start, x: 229.014 }, speed_limit_kmh: 30 },
  actors: [{ id: "npc_1", type: "vehicle", blueprint: "vehicle.audi.tt",
    spawn: { ...start, x: start.x + 34.13 }, behavior: "idle" }],
  execution: { timeout_s: 10 },
};
const publishedAt = "2026-05-28T00:00:00Z";
const scene = { scenarioVersionId: "v1", runnable: true, publishedAt, resolvedContent: content };
const fixture = () => ({
  request: vi.fn().mockImplementation(async (path: string) => {
    if (path === "/api/v1/scenario-versions/v1/execution-package") return scene;
    if (path === "/api/v1/reference/maps/Town01") return { mapName: "Town01", spawnPoints: [{ index: 0, ...start }] };
    throw new Error("Unexpected request " + path);
  }),
  download: vi.fn(),
});

it("does not start a preview without a valid campaign Oracle", () => {
  const client = fixture();
  const panel = (config?: OracleConfig) => <LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}>
    <Flow3Preview client={client} versionId="v1" oracle={config} />
  </LocaleContext.Provider>;
  const { rerender } = render(panel());
  expect(screen.getByRole("status")).toHaveTextContent("Campaign Oracle unavailable");
  rerender(panel({ ...oracle, freezingMaxStillS: 0 }));
  expect(screen.getByRole("status")).toHaveTextContent("Campaign Oracle unavailable");
  expect(screen.queryByRole("slider")).toBeNull();
  expect(client.request).not.toHaveBeenCalled();
});

it("previews five checks from the pinned Oracle and keeps TTC warnings on the read-only canvas", async () => {
  const client = fixture();
  const { container } = render(<LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}>
    <Flow3Preview client={client} versionId="v1" oracle={{ ...oracle, name: "Campaign checks · v3" }} />
  </LocaleContext.Provider>);
  const slider = await screen.findByRole<HTMLInputElement>("slider", { name: "Preview time" });
  expect(slider.max).toBe("10");
  expect(container.querySelector(".team-oracle-version")).toHaveTextContent("NameCampaign checksVersion3");
  expect(screen.queryByText("Campaign checks · v3")).toBeNull();
  expect(screen.queryByRole("button", { name: "Draw route" })).toBeNull();
  expect(container.querySelectorAll(".f3p-rules [data-check]")).toHaveLength(5);
  expect(container.querySelector('[data-check="route_incomplete"]')).toHaveTextContent("5 m");
  expect(container.querySelector('[data-check="ttc"]')).toBeNull();
  expect(container.querySelector('[data-check="collision"]')).toHaveTextContent("None predicted");
  expect(container.querySelector('[data-check="speeding"]')).toBeNull();
  fireEvent.change(slider, { target: { value: 1 } });
  expect(screen.getByText("1.00 s")).toBeInTheDocument();
  fireEvent.change(slider, { target: { value: 10 } });
  expect(screen.getByRole("alert")).toHaveTextContent("TTC warning");
  expect(screen.getByRole("alert")).toHaveTextContent("Oracle threshold 1.5 s");
  expect(slider.valueAsNumber).toBeGreaterThan(1);
  expect(slider.valueAsNumber).toBeLessThan(3);
  const summary = await previewSummary(client, "v1", oracle);
  expect(summary.risks).toEqual(["speeding", "ttc"]);
  expect(client.request).toHaveBeenCalledTimes(2);
});

const run = { id: "run-1", scenarioVersionId: "v1", mapName: "Town01" } as TeamRun;
const campaign = { id: "campaign-1", oracleConfigId: "pinned" } as TeamCampaign;
function recordedClient() {
  const raw = [
    { kind: "header", format: "asx.telemetry/1", run_id: run.id },
    ...[0, 3, 7].map(t => ({ kind: "tick", t, post_stop: false, ego: { ...start, x: start.x + t, vx: 1, vy: 0 } })),
    { kind: "end", outcome: "COMPLETED", t: 7 },
  ].map(item => JSON.stringify(item)).join("\n");
  return { ...fixture(), media: vi.fn().mockResolvedValue({
    stream: () => new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(raw));
        controller.close();
      },
    }),
  }) };
}

it("compares both maps at the same elapsed second past a projected warning and holds the shorter recording", async () => {
  const client = recordedClient();
  const { container } = render(<LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}>
    <Flow3Comparison client={client} run={run} campaign={campaign} oracle={oracle} />
  </LocaleContext.Provider>);
  const slider = screen.getByRole<HTMLInputElement>("slider");
  await waitFor(() => expect(slider.max).toBe("10"));
  const replay = screen.getByRole("region", { name: "CARLA replay" });
  await waitFor(() => expect(replay.querySelector("h4")).toHaveTextContent("7.00 s"));
  expect(screen.getAllByRole("slider")).toHaveLength(1);
  const collision = container.querySelector('.f3p-rules [data-check="collision"]');
  expect(collision).toHaveTextContent("Clear");
  expect(container.querySelector('.f3p-rules [data-check="ttc"]')).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Play comparison" }));
  fireEvent.click(screen.getByRole("button", { name: "Pause comparison" }));
  fireEvent.change(slider, { target: { value: "3" } });
  expect(container.querySelector(".f3p-readings")).toHaveTextContent("3.00 s");
  expect(replay.querySelector(".f3t-info")).toHaveTextContent("3.00 s");
  expect(container.querySelector(".rc-risk")).toBeNull();
  fireEvent.change(slider, { target: { value: "9" } });
  expect(collision).toHaveTextContent("Clear");
  const first = () => container.querySelector(".f3p-rules > div:first-child");
  expect(first()).toHaveAttribute("data-check", "freezing");
  expect(first()).toHaveAttribute("data-tone", "warning");
  expect(first()).toHaveTextContent("Counting");
  expect(container.querySelector(".f3p-readings")).toHaveTextContent("0.0 km/h");
  expect(container.querySelector(".f3p-readings")).toHaveTextContent("9.00 s");
  expect(replay.querySelector(".f3t-info")).toHaveTextContent("7.00 s");
  expect(replay.querySelector("h4")).toHaveTextContent("Ended");
  fireEvent.change(slider, { target: { value: "0" } });
  expect(collision).toHaveTextContent("Clear");
  expect(first()).toBe(collision);
  expect(client.media).toHaveBeenCalledTimes(1);
});

it.each(["simulation", "replay"])("keeps the other comparison playable if %s is missing", async missing => {
  const client = missing === "replay" ? fixture() : recordedClient();
  if (missing === "simulation") client.request.mockRejectedValue(new Error("Package offline"));
  const { container } = render(<LocaleContext.Provider value={{ locale: "vi", setLocale: vi.fn() }}>
    <Flow3Comparison client={client} run={run} campaign={campaign} oracle={oracle} />
  </LocaleContext.Provider>);
  const slider = screen.getByRole<HTMLInputElement>("slider", { name: "Thời điểm đối chiếu" });
  await waitFor(() => expect(slider.max).toBe(missing === "replay" ? "10" : "7"));
  fireEvent.change(slider, { target: { value: "3" } });
  expect(container.querySelector(missing === "replay" ? ".f3p-readings" : ".f3t-info")).toHaveTextContent("3.00 s");
});

it("avoids map work for results and counts ego, configured actors and background traffic", async () => {
  const client = fixture();
  client.request.mockResolvedValueOnce({ ...scene, resolvedContent: {
    ...content, traffic: { npc_vehicles: { count: 5 }, pedestrians: { count: 2 } },
  } });
  const { result, rerender } = renderHook((metrics: boolean) =>
    useFlow3Previews(client, ["v1", "v1"], { ...oracle, disabledChecks: ["collision", "ttc"] }, metrics),
    { initialProps: false });
  await waitFor(() => expect(result.current.v1).toEqual({ objects: 9, timeoutSeconds: 10, publishedAt }));
  expect(client.request).toHaveBeenCalledTimes(1);
  rerender(true);
  await waitFor(() => expect(result.current.v1?.risks).toEqual(["speeding"]));
  expect(client.request).toHaveBeenCalledTimes(2);
  expect((await previewSummary(client, "v1", { ...oracle, speedingMinDurationS: 10 })).risks).toEqual(["ttc"]);
});

it("rejects another version, can retry, and keeps metadata when the map cannot be loaded", async () => {
  const client = fixture();
  client.request.mockResolvedValueOnce({ ...scene, scenarioVersionId: "wrong" }).mockResolvedValueOnce(scene)
    .mockRejectedValueOnce(new Error("Map offline"));
  expect(await previewSummary(client, "v1", oracle)).toEqual({ error: "unavailable" });
  expect(await previewSummary(client, "v1", oracle)).toEqual({ error: "unavailable", objects: 2, timeoutSeconds: 10, publishedAt });
  expect((await previewSummary(client, "v1", oracle)).risks).toEqual(["speeding", "ttc"]);
});

it("bounds concurrent package requests and reuses versions after reordering", async () => {
  const client = fixture();
  let active = 0, peak = 0;
  client.request.mockImplementation(async (path: string) => {
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setTimeout(resolve, 5));
    active--;
    const scenarioVersionId = path.split("/").at(-2);
    return { ...scene, scenarioVersionId, resolvedContent: scenarioVersionId === "v1" ? {
      ...content, execution: { timeout_s: { $param: "limit" }, warmup_s: 2 }, parameters: { limit: { value: 90 } },
    } : content };
  });
  const ids = Array.from({ length: 9 }, (_, index) => "v" + index);
  const { result, rerender } = renderHook((rows: string[]) => useFlow3Previews(client, rows, undefined, false),
    { initialProps: ids });
  await waitFor(() => expect(Object.keys(result.current)).toHaveLength(ids.length));
  rerender([...ids].reverse());
  expect(peak).toBeLessThanOrEqual(3);
  expect(client.request).toHaveBeenCalledTimes(ids.length);
  expect(result.current.v0).toEqual({ publishedAt, objects: 2, timeoutSeconds: 10 });
  expect(result.current.v1.timeoutSeconds).toBe(90);
});

it("ignores legacy speed edits and labels disabled checks in Vietnamese", async () => {
  const client = fixture();
  client.request.mockResolvedValueOnce({ ...scene, resolvedContent: { ...content, actors: [],
    route: { start, goal: content.route.goal },
    extensions: { canvasPlayback: { speeds: [{ id: "ego", at: 1, speed: 54 }] } },
  } });
  const { container } = render(<LocaleContext.Provider value={{ locale: "vi", setLocale: vi.fn() }}>
    <Flow3Preview client={client} versionId="v1" compact oracle={{ ...oracle, disabledChecks: ["ttc", "collision"] }} />
  </LocaleContext.Provider>);
  const slider = await screen.findByRole("slider", { name: "Thời gian xem trước" });
  for (const value of [2, 0.5, 4]) {
    fireEvent.change(slider, { target: { value } });
    expect(screen.getByText("36.0 km/h")).toBeInTheDocument();
    expect(screen.getByText("0.00 m/s²")).toBeInTheDocument();
  }
  expect(container.querySelector('[data-check="speeding"]')).toBeNull();
  expect(container.querySelector('[data-check="ttc"]')).toBeNull();
  expect(container.querySelector('[data-check="collision"]')).toHaveTextContent("Tắt");
  expect(container.querySelector('[data-check="collision"]')).toHaveAttribute("data-tone", "disabled");
});

it("shows route incompletion at timeout, clears on rewind and never reports it when disabled", async () => {
  const client = fixture();
  client.request.mockResolvedValueOnce({ ...scene, resolvedContent: {
    ...content, actors: [], execution: { timeout_s: 2 },
  } });
  const onDuration = vi.fn();
  const panel = (time: number, config = oracle) => <LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}>
    <Flow3Preview client={client} versionId="v1" oracle={config} comparison={{ time, onDuration }} />
  </LocaleContext.Provider>;
  const { container, rerender } = render(panel(1));
  const first = () => container.querySelector(".f3p-rules > div:first-child");
  await waitFor(() => expect(first()).toHaveAttribute("data-check", "collision"));
  rerender(panel(2));
  expect(first()).toHaveAttribute("data-check", "route_incomplete");
  expect(first()).toHaveAttribute("data-tone", "danger");
  expect(first()).toHaveTextContent("2.00 s");
  rerender(panel(1));
  expect(first()).toHaveAttribute("data-check", "collision");
  rerender(panel(2, { ...oracle, disabledChecks: ["route_incomplete"] }));
  expect(container.querySelector('[data-check="route_incomplete"]')).toHaveAttribute("data-tone", "disabled");
  expect(first()).toHaveAttribute("data-check", "collision");
});
