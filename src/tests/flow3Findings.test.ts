import { describe, expect, it } from "vitest";
import { telemetryFindings } from "../services/flow3Findings";
import { telemetryCollector, type Frame, type Recording } from "../services/flow3Telemetry";
import type { OracleConfig } from "../services/teamOperations";

const config: OracleConfig = {
  id: "pinned", version: 2, name: "Oracle v2", description: null, createdAt: "",
  freezingMaxStillS: 20, routeGoalToleranceM: 5, ttcThresholdS: 1.5, speedingMinDurationS: 2,
  speedingToleranceKmh: 5, disabledChecks: [],
};
const header = { kind: "header", format: "asx.telemetry/1", run_id: "demo", ego_extent: { x: 2.396, y: 1.082 },
  scripted_actors: { npc_1: 116 }, fixed_delta_seconds: 0.05, warmup_s: 0, goal: { x: 130, y: 0 } } as const;

function crossing(): Recording {
  // The front crosses Town05's stop line between two measured samples.
  const frames: Frame[] = Array.from({ length: 16 }, (_, i) => ({
    t: 3.15 + i * .05, light: i <= 1 ? "red" : "none", speed: 46,
    ego: { x: -54.54, y: i ? -13.137 + (i - 1) * .607 : -13.783, z: .13, yaw: 89.6 },
  }));
  return { header, frames, events: [] };
}
function stop(t: number) {
  const stationary = { x: 0, y: 0, vx: 0, vy: 0, yaw: 0, road_id: 47, lane_id: -2 };
  return { kind: "tick" as const, t, post_stop: false, ego: stationary, traffic_light: "none",
    actors: [{ ...stationary, x: 5.07, id: 116, type: "vehicle", extent: { x: 2, y: 1 } }] };
}
const analyze = (data: Recording) => telemetryFindings(data, config, "Town05_Opt");

describe("Flow 3 evidence from full-resolution telemetry", () => {
  it("reports a legacy crossing with its time, distinct from a recorder-confirmed event", () => {
    const data = crossing();
    expect(analyze(data).red?.time).toBeCloseTo(3.16548, 4);
    expect(analyze(data).red?.recorded).toBe(false);
    expect(analyze(data).red?.observedAt).toBeGreaterThan(3.17);
    expect(analyze(data).detected?.red_light).toBeUndefined();
    data.events.push({ kind: "event", type: "red_light", t: 3.9, post_stop: false });
    expect(analyze(data).red).toEqual({ time: 3.9, recorded: true });
    expect(analyze(data).detected?.red_light).toEqual(3.9);
    expect(telemetryFindings(data, { ...config, disabledChecks: ["red_light"] }, "Town05").red).toBeUndefined();
  });

  it("ignores the wrong signal, a phase change, a stop, another deck and incomplete evidence", () => {
    const data = crossing();
    data.frames[0].signalId = "2402";
    expect(analyze(data).red).toBeUndefined();
    const green = crossing();
    green.frames[5].signals = { "2403": "green" };
    expect(analyze(green).red).toBeUndefined();
    const brake = crossing();
    brake.frames[5].speed = 0;
    expect(analyze(brake).red).toBeUndefined();
    const bridge = crossing();
    bridge.frames.forEach(f => { f.ego.z = 10; });
    expect(analyze(bridge).red).toBeUndefined();
    expect(analyze({ ...data, frames: crossing().frames.slice(0, 9) }).red).toBeUndefined();
    expect(telemetryFindings(crossing(), undefined, "Town05")).toEqual({});
  });

  it("counts uninterrupted stationary ticks after warmup and excludes the post-stop tail", () => {
    const feed = telemetryCollector(header.run_id);
    feed.append(header);
    const clear = (t: number) => ({ ...stop(t), actors: [] });
    feed.append(clear(6.85));
    feed.append(clear(26.85));
    expect(analyze(feed.snapshot()).stop).toBeUndefined();
    feed.append(clear(26.90));
    expect(analyze(feed.snapshot()).stop?.duration).toBeCloseTo(20.05);
    feed.append(clear(48));
    feed.append({ ...clear(58), post_stop: true });
    feed.append({ kind: "end", outcome: "TIMED_OUT", t: 58 });
    const data = feed.snapshot();
    expect(analyze(data).stop).toEqual({ start: 6.85, duration: 41.15 });
    expect(analyze(data).detected).toEqual({ freezing: 26.90, route_incomplete: 58 });
    expect(analyze(data).incompleteAt).toBe(58);
    const resumed = { ...data, frames: [...data.frames, { t: 53, speed: 25, ego: header.goal, distance: 0 }],
      end: { kind: "end" as const, outcome: "COMPLETED", t: 53 } };
    expect(analyze(resumed).stop?.duration).toBeCloseTo(41.15);
    expect(analyze(resumed).incompleteAt).toBeUndefined();
    expect(telemetryFindings(data, { ...config, disabledChecks: ["freezing"] }, "Town05").stop).toBeUndefined();
  });

  it.each([
    ["scripted actor at the 15 m limit", { x: 15 }, true],
    ["background vehicle", { id: 9, vx: 0.099 }, true],
    ["actor beyond the radial limit", { x: 15, y: 0.1 }, false],
    ["actor alongside Ego", { x: 0, y: 1 }, false],
    ["actor behind Ego", { x: -2 }, false],
    ["actor moving at 0.1 m/s", { vy: 0.1 }, false],
    ["adjacent lane on the same road", { lane_id: -1, y: 1 }, false],
    ["same lane on a curve", { y: 2 }, true],
    ["new road and lane at the lateral limit", { road_id: 48, lane_id: -1, y: -1.75 }, true],
    ["new road outside the lateral limit", { road_id: 48, y: 1.751 }, false],
  ] as const)("checks freezing behind a %s", (_, changes, blocked) => {
    const feed = telemetryCollector(header.run_id);
    feed.append(header);
    for (const t of [0, 21]) {
      const tick = stop(t);
      feed.append({ ...tick, actors: [{ ...tick.actors[0], ...changes }] });
    }
    const data = feed.snapshot();
    expect(Boolean(data.frames[0].blocker)).toBe(blocked);
    expect(analyze(data).detected?.freezing).toBe(21);
  });

  it.each(["walker", "static"])("respects a stopped %s even when a scripted vehicle is ahead", type => {
    const feed = telemetryCollector(header.run_id);
    feed.append(header);
    for (const t of [0, 21]) {
      const tick = stop(t);
      feed.append({ ...tick, actors: [...tick.actors, { ...tick.actors[0], id: 9, type, x: 4, vx: 0.099 }] });
    }
    const data = feed.snapshot();
    expect(data.frames[0].blocker?.id).toBe(116);
    expect(data.frames[0].nonVehicleBlocker?.id).toBe(9);
    expect(analyze(data).detected).toEqual({});
  });

  it("uses Ego heading across roads and keeps counting behind a vehicle", () => {
    const feed = telemetryCollector(header.run_id);
    feed.append(header);
    for (const t of [0, 21]) {
      const tick = stop(t);
      const ahead = { ...tick.actors[0], road_id: 50, x: 1, y: 8 };
      feed.append({ ...tick, ego: { ...tick.ego, yaw: 90 }, actors: [{ ...ahead, id: 4, y: -1 }, ahead] });
    }
    const data = feed.snapshot();
    expect(data.frames[0].blocker).toMatchObject({ id: 116, scripted: true });
    expect(analyze(data).stoppedFor).toEqual([0, 21]);
    expect(analyze(data).detected).toEqual({ freezing: 21 });
  });

  it("warns on a timeout behind a scripted actor using the last scored tick, independently of freezing", () => {
    const feed = telemetryCollector(header.run_id);
    feed.append(header);
    for (const t of [16.4, 16.75]) feed.append({ ...stop(t), actors: [] });
    for (const t of [16.8, 62]) feed.append(stop(t));
    feed.append({ ...stop(63), actors: [], post_stop: true });
    feed.append({ kind: "end", outcome: "TIMED_OUT", t: 63 });
    const data = feed.snapshot();
    expect(analyze(data)).toMatchObject({ blockedTimeout: true, detected: { freezing: 62 } });
    expect(analyze(data).stoppedFor?.at(-1)).toBeCloseTo(45.6);
    expect(analyze(data).stoppedFor?.[1]).toBeCloseTo(0.35);
    const disabled = telemetryFindings(data, { ...config, disabledChecks: ["freezing"] }, "Town03");
    expect(disabled.blockedTimeout).toBe(true);
    expect(disabled.detected).toEqual({});
    expect(disabled.stoppedFor).toBeUndefined();
    expect(telemetryFindings(data, { ...config, disabledChecks: ["route_incomplete"] }, "Town03"))
      .not.toHaveProperty("blockedTimeout");
  });

  it("keeps a previous freeze and only exempts the timeout while Ego is still waiting", () => {
    const feed = telemetryCollector(header.run_id);
    feed.append(header);
    for (const t of [0, 20.05]) feed.append({ ...stop(t), actors: [] });
    feed.append(stop(21));
    const end = { kind: "end" as const, outcome: "TIMED_OUT", t: 22 };
    const waiting = analyze({ ...feed.snapshot(), end });
    expect(waiting.blockedTimeout).toBe(true);
    expect(waiting.detected).toEqual({ freezing: 20.05 });
    feed.append({ ...stop(22), ego: { ...stop(22).ego, vx: 0.1 } });
    feed.append(end);
    expect(analyze(feed.snapshot()).detected).toEqual({ freezing: 20.05, route_incomplete: 22 });
  });

  it("breaks a standstill at 0.1 m/s and ignores a passed signal retained on the map", () => {
    const feed = telemetryCollector(header.run_id);
    feed.append(header);
    for (const t of [0, 19, 20, 40, 40.05]) {
      const tick = stop(t);
      feed.append({ ...tick, actors: [], ego: { ...tick.ego, vx: t === 19 ? 0.1 : 0 },
        signal_id: "passed", signals: { passed: "red" } });
    }
    expect(analyze(feed.snapshot())).toMatchObject({ stop: { start: 20 }, freezeDetectedAt: 40.05 });
  });

  it("excludes only the controlling red signal when a replay has signal IDs but no Ego light field", () => {
    const frames: Frame[] = [0, 25, 26, 46, 46.05].map(t => ({
      t, speed: 0, ego: { x: 0, y: 0 }, signalId: "ego-light",
      signals: { "ego-light": t < 26 ? "red" : "green", other: "red" },
    }));
    const findings = analyze({ header, frames, events: [] });
    expect(findings.stoppedFor?.slice(0, 4)).toEqual([undefined, undefined, 0, 20]);
    expect(findings.detected).toEqual({ freezing: 46.05 });
  });

  it("excludes warmup, red and goal ticks and keeps counting when a blocker arrives and leaves", () => {
    const feed = telemetryCollector(header.run_id);
    feed.append({ ...header, warmup_s: 30 });
    for (const t of [0, 28]) feed.append({ ...stop(t), actors: [] });
    for (const t of [30, 45]) feed.append({ ...stop(t), actors: [], traffic_light: "red" });
    for (const t of [56, 84]) feed.append({ ...stop(t), actors: [], ego: { ...stop(t).ego, x: 127 } });
    for (const t of [85, 94]) feed.append({ ...stop(t), actors: [] });
    feed.append(stop(95));
    for (const t of [96, 105]) feed.append({ ...stop(t), actors: [] });
    expect(analyze(feed.snapshot()).stop).toBeUndefined();
    expect(analyze(feed.snapshot()).stoppedFor?.slice(-5)).toEqual([0, 9, 10, 11, 20]);
    feed.append({ ...stop(105.05), actors: [] });
    expect(analyze(feed.snapshot())).toMatchObject({ stop: { start: 85 }, freezeDetectedAt: 105.05 });
  });

  it.each([
    ["TIMED_OUT", 1, 40], ["TIMED_OUT", 5, 40], ["TIMED_OUT", 5.01, 40], ["TIMED_OUT", undefined, 40],
    ["COMPLETED", 5, undefined], ["STOPPED_ON_VIOLATION", 10, undefined],
    ["COMPLETED", 5.01, 40], ["COMPLETED", undefined, undefined], ["TRUNCATED", 10, undefined],
  ] as const)("checks the last distance on %s at %s m", (outcome, distance, expected) => {
    const data: Recording = { header, frames: [{ t: 40, speed: 20, ego: header.goal, distance }],
      events: [], end: { kind: "end", outcome, t: 40 } };
    expect(analyze(data).incompleteAt).toBe(expected);
  });
});
