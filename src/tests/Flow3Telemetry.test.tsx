import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Flow3Telemetry } from "../components/Flow3Telemetry";
import { LocaleContext } from "../localeContext";
import { observedChecks, telemetryCollector } from "../services/flow3Telemetry";
import type { TeamApiClient } from "../services/teamContracts";
import type { OracleConfig, RunResult, TeamCampaign, TeamRun } from "../services/teamOperations";

const run = { id: "ccaf6789-22a1-4f92-a9ca-f89213baaa00", campaignId: "test", mapName: "Town03_Opt" } as TeamRun;
const campaign = { id: "test", oracleConfigId: "pinned" } as TeamCampaign;
const oracle: OracleConfig = {
  id: "pinned", name: "Road safety", version: 5, description: null, createdAt: "",
  speedingToleranceKmh: 3, speedingMinDurationS: 1, freezingMaxStillS: 2, ttcThresholdS: 2, routeGoalToleranceM: 3,
  disabledChecks: ["red_light"],
};
const header = {
  kind: "header", run_id: run.id, format: "asx.telemetry/1", goal: { x: 25, y: 0 }, ego_extent: { x: 2, y: 1 },
  scripted_actors: { walker1: 13 }, route_speed_limit_kmh: 12, warmup_s: 1,
} as const;
const actor = { id: 13, type: "walker", x: 10, y: 0, vx: 0, vy: 0, yaw: 90, extent: { x: 1, y: 1 } };
const tick = (t: number, x = 0, vx = 5) => ({
  kind: "tick" as const, t, post_stop: false, actors: [actor],
  ego: { x, y: 0, vx, vy: 0, ax: 3, ay: 4, yaw: 0, speed_limit_kmh: 50 },
});
const end = { kind: "end", outcome: "COMPLETED", t: 10 };
const collision = { kind: "event" as const, type: "collision", post_stop: false, t: 2 };
const tail = [{ ...tick(9, 25, 75), post_stop: true }, { ...collision, post_stop: true }];
const renderRun = (client: TeamApiClient, live: boolean, result?: RunResult) => render(
  <LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}>
    <Flow3Telemetry client={client} run={run} campaign={campaign} oracle={oracle} live={live} result={result} />
  </LocaleContext.Provider>,
);

describe("Flow 3 live telemetry and replay", () => {
  it("follows the opaque cursor and promotes enabled violations among the five visible checks", async () => {
    const request = vi.fn().mockResolvedValueOnce({ records: [header, tick(0)], next: 686 })
      .mockResolvedValueOnce({ next: 1829, records: [tick(2, 4),
        { ...collision, type: "red_light" }, { ...collision, type: "lane_invasion", markings: ["SolidSolid"] }, ...tail, end] });
    const { container } = renderRun({ request, download: vi.fn() }, true);
    await screen.findByText("walker1 · 0.0");
    await waitFor(() => expect(container.querySelector('[data-check="lane_invasion"]')).toHaveTextContent("Detected"));
    expect(request.mock.calls.map(c => c[0])).toEqual([0, 686].map(n => `/api/v1/flow3/runs/${run.id}/live?after=${n}`));
    expect(screen.getByText("18.0")).toBeInTheDocument();
    expect(screen.getByText("5.00")).toBeInTheDocument();
    expect(screen.getByText(/Provisional/)).toBeInTheDocument();
    expect(screen.getByText("walker1 · 0.0")).toBeInTheDocument();
    expect(container.querySelector("image")).toHaveAttribute("href", "/scenario-assets/map/Town03.jpg");
    expect(container.querySelector(".team-oracle-version")).toHaveTextContent("NameRoad safetyVersion5");
    expect(container.querySelectorAll(".f3t-oracle [data-check]")).toHaveLength(5);
    expect(container.querySelector('[data-check="ttc"]')).toBeNull();
    expect(Array.from(container.querySelectorAll('.oracle-readings [data-tone="danger"]'),
      row => row.getAttribute("data-check"))).toEqual(["route_incomplete", "lane_invasion"]);
    expect(container.querySelector('[data-check="collision"]')).toHaveTextContent("Monitoring");
    expect(container.querySelector('[data-check="red_light"]')).toHaveTextContent("Disabled");
    expect(container.querySelector('[data-check="speeding"]')).toBeNull();
    expect(screen.queryByRole("slider")).toBeNull();
  });

  it("shows a sparse worker position without inventing acceleration, TTC or traffic", async () => {
    const request = vi.fn().mockResolvedValueOnce({ records: [], next: 0 }).mockResolvedValueOnce({
      runId: run.id, progress: { simulationTimeS: 3, egoX: 14, egoY: 7, speedKmh: 25 },
    }).mockResolvedValue({ records: [], next: 0 });
    const { container } = renderRun({ request, download: vi.fn() }, true);
    await screen.findByText("Worker snapshot · Ego only");
    expect(screen.getByText("25.0")).toBeInTheDocument();
    expect(container.querySelector(".f3t-info dl > div:nth-child(2) dd")).toHaveTextContent("—");
    expect(container.querySelector('[data-check="ttc"]')).toBeNull();
    expect(screen.queryByText("Walker")).toBeNull();
  });

  it("reveals the pinned verdict and route failure only at the last scored tick and hides them on rewind", async () => {
    const result = { runId: run.id, campaignId: campaign.id, evaluations: [
      { oracleConfigId: "new", verdict: "FAIL", violations: [{ check: "collision", severity: "FAILING", t: 2 }] },
      { oracleConfigId: "pinned", verdict: "FAIL", violations: [
        { check: "route_incomplete", severity: "FAILING", t: 7, details: { reason: "goal_not_reached" } },
      ] },
    ] } as RunResult;
    const raw = [header, tick(0), tick(7, 10, 0), ...tail, end].map(value => JSON.stringify(value)).join("\r\n");
    const media = vi.fn().mockResolvedValue({
      stream: () => new ReadableStream<Uint8Array>({
        start(controller) {
          const bytes = new TextEncoder().encode(raw);
          controller.enqueue(bytes.slice(0, 17));
          controller.enqueue(bytes.slice(17));
          controller.close();
        },
      }),
    });
    const { container } = renderRun({ request: vi.fn(), media, download: vi.fn() }, false, result);
    const slider = await screen.findByRole("slider");
    expect(media).toHaveBeenCalledWith(`/api/v1/runs/${run.id}/telemetry`);
    expect(screen.queryByText(/Official result · FAIL/)).toBeNull();
    expect(screen.getByText("25.0 m")).toBeInTheDocument();
    expect(container.querySelector('[data-check="route_incomplete"]')).toHaveTextContent("To goal");
    expect(container.querySelector('[data-check="route_incomplete"]')).not.toHaveTextContent("FAIL");
    expect(container.querySelector('[data-check="collision"]')).toHaveTextContent("Clear");
    expect(slider).toHaveAttribute("max", "7");
    fireEvent.click(screen.getByRole("button", { name: "Play replay" }));
    fireEvent.click(screen.getByRole("button", { name: "Pause replay" }));
    fireEvent.change(slider, { target: { value: "7" } });
    expect(screen.getByText("0.0")).toBeInTheDocument();
    expect(screen.getByText("7.00")).toBeInTheDocument();
    expect(screen.getByText(/Official result · FAIL/)).toBeInTheDocument();
    expect(screen.getByText("15.0 m")).toBeInTheDocument();
    expect(container.querySelector('[data-check="route_incomplete"]')).toHaveTextContent("FAIL");
    expect(container.querySelector('[data-check="collision"]')).toHaveTextContent("Clear");
    fireEvent.change(slider, { target: { value: "0" } });
    expect(screen.queryByText(/Official result/)).toBeNull();
    expect(screen.queryByText("15.0 m")).toBeNull();
    expect(container.querySelector('[data-check="route_incomplete"]')).not.toHaveTextContent("FAIL");
    const image = container.querySelector("image")!;
    const before = image.getAttribute("width");
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(image.getAttribute("width")).not.toBe(before);
  });

  it.each(["missing", "WARNING", "FAILING"])("replays an unblocked timeout with a %s freezing result", async severity => {
    const saved = severity === "WARNING" ? "PASS" : "FAIL";
    const result = { runId: run.id, campaignId: campaign.id, evaluations: [{
      oracleConfigId: oracle.id, verdict: saved, violations: [
        { check: "route_incomplete", severity: saved === "PASS" ? "WARNING" : "FAILING", t: 48 },
        ...(severity === "missing" ? [] : [{ check: "freezing", severity, t: 6.85, durationS: 41.15 }]),
      ],
    }] } as RunResult;
    const raw = [header, tick(0), ...[6.85, 26.85, 26.9, 35.4, 48].map(t => ({ ...tick(t, 0, 0), actors: [] })),
      { ...end, t: 48, outcome: "TIMED_OUT" }].map(r => JSON.stringify(r)).join("\n");
    const media = vi.fn().mockResolvedValue({
      stream: () => new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(raw));
          controller.close();
        },
      }),
    });
    const seek = vi.fn(), onDuration = vi.fn(), onFindings = vi.fn();
    const client = { request: vi.fn(), media, download: vi.fn() };
    const config = { ...oracle, freezingMaxStillS: 20 };
    const at = (time: number) => <LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}>
      <Flow3Telemetry client={client} run={run} campaign={campaign}
        oracle={config} live={false} result={result} onFindings={onFindings}
        comparison={{ time, seek, onDuration }} />
    </LocaleContext.Provider>;
    const { container, rerender } = render(at(26.85));
    await screen.findByText(/Stopped 20.00 s/);
    const row = container.querySelector('[data-check="freezing"]');
    expect(row).not.toHaveTextContent("FAIL");
    expect(row).not.toHaveTextContent("Blocked by");
    expect(screen.queryByText(/Official result/)).toBeNull();
    rerender(at(26.9));
    expect(row).toHaveTextContent("20.05 s");
    expect(row).toHaveAttribute("data-tone", "danger");
    rerender(at(35.4));
    fireEvent.click(screen.getByRole("button", { name: "28.55 s" }));
    expect(seek).toHaveBeenCalledWith(6.85);
    expect(onDuration).toHaveBeenLastCalledWith(48);
    expect(onFindings).toHaveBeenCalledWith(run.id, [{ check: "freezing", at: 26.9 }, { check: "route_incomplete", at: 48 }]);
    expect(row).not.toHaveTextContent("Blocked by");
    expect(row).not.toHaveTextContent("41.15 s");
    expect(row?.querySelector("b")?.textContent).toBe(severity === "FAILING" ? "FAIL" : "FAIL · Telemetry");
    expect(container.querySelector('[data-check="route_incomplete"]')).not.toHaveTextContent("FAIL");
    rerender(at(48));
    expect(screen.getByText(new RegExp("Official result · " + saved))).toBeInTheDocument();
    if (saved === "PASS") expect(screen.getByText(/saved result remains PASS/)).toBeInTheDocument();
    expect(row).toHaveTextContent("41.15 s");
    expect(container.querySelector('[data-check="route_incomplete"] b')?.textContent)
      .toBe(saved === "PASS" ? "FAIL · Telemetry" : "FAIL");
    rerender(at(6.85));
    expect(row).not.toHaveTextContent("FAIL");
    expect(screen.queryByText(/saved result remains PASS/)).toBeNull();
    expect(onFindings).toHaveBeenCalledTimes(1);
    expect(media).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("slider")).toBeNull();
  });

  it("sorts visible events by time while retaining readings from legacy configurations", async () => {
    const result = { runId: run.id, campaignId: campaign.id, evaluations: [{
      oracleConfigId: oracle.id, verdict: "FAIL", violations: [
        { check: "speeding", severity: "FAILING", t: 0, durationS: 1.05, details: { detected_at_s: 1.05 } },
        { check: "ttc", severity: "WARNING", t: 1, durationS: 1, details: { min_ttc_s: 0.01 } },
        { check: "collision", severity: "FAILING", t: 2.15 },
        { check: "lane_invasion", severity: "FAILING", t: 2.5 },
        { check: "red_light", severity: "FAILING", t: 3 },
      ],
    }] } as RunResult;
    const records = [header, { ...tick(0), actors: [] }, tick(1, 1), tick(1.05, 2),
      { ...collision, t: 2.15 }, tick(2.15, 5), { ...collision, type: "lane_invasion", markings: ["Solid"], t: 2.5 },
      tick(2.5, 8), { ...collision, type: "red_light", t: 3 }, tick(3, 12),
      { ...tick(4, 25), actors: [] }, { ...end, t: 4 }];
    const media = vi.fn().mockResolvedValue({
      stream: () => new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(records.map(r => JSON.stringify(r)).join("\n")));
          controller.close();
        },
      }),
    });
    const onFindings = vi.fn();
    const { container } = render(<LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}>
      <Flow3Telemetry client={{ request: vi.fn(), media, download: vi.fn() }} run={run} campaign={campaign}
        oracle={{ ...oracle, disabledChecks: [] }} live={false} result={result} onFindings={onFindings} />
    </LocaleContext.Provider>);
    const slider = await screen.findByRole("slider");
    const row = (check: string) => container.querySelector(`[data-check="${check}"]`);
    const seek = (value: number) => fireEvent.change(slider, { target: { value } });
    expect(container.querySelector(".f3t-oracle")).not.toHaveTextContent(/Detected|FAIL|Warning|0.01 s/);
    await waitFor(() => expect(onFindings).toHaveBeenCalledWith(run.id, [
      { check: "speeding", at: 1.05 }, { check: "collision", at: 2.15 },
      { check: "lane_invasion", at: 2.5 }, { check: "red_light", at: 3 },
    ]));
    seek(1);
    const first = () => container.querySelector(".oracle-readings > div:first-child");
    expect(row("ttc")).toBeNull();
    expect(row("speeding")).toBeNull();
    seek(1.05);
    expect(row("speeding")).toBeNull();
    expect(row("collision")).toHaveTextContent("Clear");
    seek(2.15);
    expect(row("collision")).toHaveTextContent("Detected");
    expect(row("lane_invasion")).toHaveTextContent("Clear");
    seek(2.5);
    expect(first()).toBe(row("lane_invasion"));
    expect(row("lane_invasion")).toHaveTextContent("Detected");
    expect(row("red_light")).toHaveTextContent("Clear");
    seek(3);
    expect(first()).toBe(row("red_light"));
    expect(row("red_light")).toHaveTextContent("Detected");
    seek(4);
    expect(row("ttc")).toBeNull();
    seek(0);
    expect(first()).toBe(row("collision"));
    expect(container.querySelector(".f3t-oracle")).not.toHaveTextContent(/Detected|FAIL|Warning|0.01 s/);
    expect(onFindings).toHaveBeenCalledTimes(1);
  });

  it("rejects cross-run and synthetic input and never renders its actor markers", async () => {
    const request = vi.fn().mockResolvedValue({ records: [{ ...header, run_id: "another" }, tick(0)], next: 100 });
    renderRun({ request, download: vi.fn() }, true);
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Could not read this recording."));
    expect(screen.queryByText("walker1 · 0.0")).toBeNull();
    expect(() => telemetryCollector(run.id).append({ ...header, simulated: true })).toThrow();
  });

  it("restarts the stop timer after red even when red-light violations are disabled", () => {
    const collector = telemetryCollector(run.id);
    collector.append(header);
    collector.append({ ...collision, type: "lane_invasion", markings: ["Broken"] });
    collector.append({ ...tick(1, 0, 0), actors: [] });
    for (const t of [2, 8]) collector.append({ ...tick(t, 0, 0), actors: [], traffic_light: "red" });
    for (const t of [9, 11]) collector.append({ ...tick(t, 0, 0), actors: [], traffic_light: "green" });
    expect(observedChecks(collector.snapshot(), oracle)).toEqual({});
    collector.append({ ...tick(11.05, 0, 0), actors: [] });
    expect(observedChecks(collector.snapshot(), oracle)).toEqual({ freezing: 11.05 });
    collector.append({ kind: "end", outcome: "TIMED_OUT", t: 11.05 });
    expect(observedChecks(collector.snapshot(), oracle)).toEqual({ freezing: 11.05, route_incomplete: 11.05 });
    expect(observedChecks(collector.snapshot(), { ...oracle, disabledChecks: ["freezing", "route_incomplete"] })).toEqual({});
  });

  it("keeps only the stopping failure badge when several checks trigger on the same tick", async () => {
    const request = vi.fn().mockResolvedValue({ next: 1010, records: [header, ...[1, 4].map(t => ({ ...tick(t, 0, 0), actors: [] })),
      { ...collision, t: 4 }, { ...end, outcome: "STOPPED_ON_VIOLATION", t: 4 }] });
    const { container } = renderRun({ request, download: vi.fn() }, true);
    await screen.findByText("3.00 s");
    expect(container.querySelector('[data-check="collision"]')).toHaveTextContent("Detected");
    expect(container.querySelector('[data-check="freezing"]')).toHaveTextContent("Skipped");
    expect(container.querySelectorAll('[data-tone="danger"]')).toHaveLength(1);
  });

  const blockedTick = (t: number) => ({ ...tick(t, 0, 0), actors: [{ ...actor, type: "vehicle", id: 14 }] });
  const blockedHeader = { ...header, scripted_actors: { npc_1: 14 } };

  it("retains the map without guessing rules when a pinned Oracle is missing", async () => {
    const request = vi.fn().mockResolvedValue({ next: 1010, records: [blockedHeader, blockedTick(1), blockedTick(4),
      { ...end, outcome: "TIMED_OUT", t: 4 }] });
    const client = { request, download: vi.fn() };
    const { container } = render(<LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}>
      <Flow3Telemetry client={client} run={run} campaign={campaign} oracle={{ ...oracle, id: "other" }} live />
    </LocaleContext.Provider>);
    await screen.findByText("npc_1 · 0.0");
    expect(screen.getByText(/Campaign Oracle unavailable/)).toBeInTheDocument();
    expect(container.querySelector(".oracle-readings")).toBeNull();
    expect(container.querySelector(".f3t-oracle")).not.toHaveTextContent("FAIL");
  });

  it("counts a stop behind a vehicle through the exact threshold", async () => {
    const request = vi.fn().mockResolvedValue({ next: 1010, records: [blockedHeader, blockedTick(1), blockedTick(3)] });
    const { container } = renderRun({ request, download: vi.fn() }, true);
    await screen.findByText(/Stopped 2.00 s/);
    const row = container.querySelector('[data-check="freezing"]');
    expect(container.querySelector(".oracle-readings > div:first-child")).toBe(row);
    expect(row).toHaveTextContent("Blocked by npc_1");
    expect(row).toHaveTextContent("Counting");
    expect(row).toHaveAttribute("data-tone", "warning");
    expect(row).not.toHaveTextContent("FAIL");
  });

  it("fails a blocked stop past the threshold even with a route warning", async () => {
    const request = vi.fn().mockResolvedValue({ next: 1010, records: [blockedHeader, blockedTick(1), blockedTick(4),
      { ...end, outcome: "TIMED_OUT", t: 4 }] });
    const { container } = renderRun({ request, download: vi.fn() }, true);
    await screen.findByText(/Blocked by npc_1/);
    const row = container.querySelector('[data-check="freezing"]');
    expect(row).toHaveTextContent("FAIL");
    expect(row).toHaveAttribute("data-tone", "danger");
    expect(row).toHaveTextContent("3.00 s");
    expect(container.querySelector('[data-check="route_incomplete"]')).toHaveTextContent("Warning");
  });

  it("still waits behind a pedestrian with a separate route warning", async () => {
    const request = vi.fn().mockResolvedValue({ next: 1010, records: [header, tick(1, 0, 0), tick(4, 0, 0),
      { ...end, outcome: "TIMED_OUT", t: 4 }] });
    const { container } = renderRun({ request, download: vi.fn() }, true);
    await screen.findByText(/Blocked by walker1/);
    const row = container.querySelector('[data-check="freezing"]');
    expect(row).toHaveTextContent("Blocked by walker1");
    expect(row).toHaveTextContent("Waiting");
    expect(row).not.toHaveTextContent(/FAIL|Stopped/);
    expect(container.querySelector('[data-check="route_incomplete"]')).toHaveTextContent("Warning");
  });
});
