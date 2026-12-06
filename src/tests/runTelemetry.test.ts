import { describe, expect, it, vi } from "vitest";
import { readRunTelemetry, RunTelemetryIdentityError } from "../services/runTelemetry";

const runId = "ca0e0000-0000-4000-8000-000000000001";
const header = { kind: "header", format: "asx.telemetry/1", run_id: runId, ego_extent: { x: 2, y: 1 } };
const end = { kind: "end", t: 5, outcome: "STOPPED_ON_VIOLATION" };
const event = (t: number, type: string, postStop = false) => ({ kind: "event", t, type, post_stop: postStop });
const actor = { x: 18, y: 4, vx: 0, vy: 0, extent: { x: 1, y: 0.5 } };
const tick = (t: number, x: number, y: number, vx: number, vy: number, actors = [actor], postStop = false) => ({
  kind: "tick", t, post_stop: postStop, ego: { x, y, vx, vy }, actors,
});

function ndjson(...records: unknown[]) {
  return records.map(record => JSON.stringify(record)).join("\r\n");
}

function recording(text: string, chunkSize = 23) {
  const bytes = new TextEncoder().encode(text);
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.length) {
        controller.close();
        return;
      }
      controller.enqueue(bytes.subarray(offset, offset + chunkSize));
      offset += chunkSize;
    },
  });
}

describe("TU04 run telemetry", () => {
  it("streams speed, planar path distance, TTC and timestamped events for the selected run", async () => {
    const stream = recording(ndjson(
      header, tick(0, 0, 0, 3, 4), tick(1, 3, 4, 6, 0), event(1.25, "collision"),
      event(0.5, "lane_invasion"), tick(2, 80, 4, 40, 0, [{ ...actor, x: 80 }], true),
      event(2.25, "détection", true), end,
    ), 3);

    const summary = await readRunTelemetry(stream, runId.toUpperCase());
    expect(summary.peakSpeedKmh).toBeCloseTo(21.6);
    expect(summary.distanceM).toBe(5);
    expect(summary.minTtcS).toBeCloseTo(2);
    expect(summary.eventCount).toBe(3);
    expect(summary.events).toEqual([
      { type: "lane_invasion", timeS: 0.5, postStop: false },
      { type: "collision", timeS: 1.25, postStop: false },
      { type: "détection", timeS: 2.25, postStop: true },
    ]);
  });

  it("distinguishes an immediate predicted collision from having no closing encounter", async () => {
    const overlap = recording(ndjson(header, tick(0, 18, 4, 0, 0), end));
    const receding = recording(ndjson(header, tick(0, 2, 4, -4, 0), end));
    expect(await readRunTelemetry(overlap, runId)).toMatchObject({ distanceM: 0, peakSpeedKmh: 0, minTtcS: 0 });
    expect(await readRunTelemetry(receding, runId)).toMatchObject({ minTtcS: null });
  });

  it.each(["INFRA_FAILED", "CANCELLED"])("shows unavailable metrics for a zero-tick %s recording", async (outcome) => {
    const stream = recording(ndjson(header, { ...end, t: 0, outcome }));
    expect(await readRunTelemetry(stream, runId)).toEqual({
      peakSpeedKmh: null, distanceM: null, minTtcS: null, events: [], eventCount: 0,
    });
  });

  it("limits the event preview and keeps the total number of records", async () => {
    const events = Array.from({ length: 115 }, (_, index) => event(index / 100, "collision"));
    const summary = await readRunTelemetry(recording(ndjson(header, tick(0, 0, 0, 0, 0), ...events, end)), runId);
    expect(summary.events).toHaveLength(100);
    expect(summary.eventCount).toBe(115);
  });

  it("rejects a recording for another run before returning any evidence", async () => {
    const stream = recording(ndjson(header, tick(0, 0, 0, 0, 0), end));
    await expect(readRunTelemetry(stream, "ca0e0000-0000-4000-8000-000000000002")).rejects.toBeInstanceOf(RunTelemetryIdentityError);
  });

  it.each([`{${runId.toUpperCase()}}`, runId.replaceAll("-", "")])("accepts equivalent GUID spelling %s", async (artifactRunId) => {
    const stream = recording(ndjson({ ...header, run_id: artifactRunId }, tick(0, 0, 0, 0, 0), end));
    expect(await readRunTelemetry(stream, runId)).toMatchObject({ peakSpeedKmh: 0 });
  });

  it.each([
    [ndjson({ ...header, format: "asx.telemetry/2" }, end), "asx.telemetry/1 header"],
    [ndjson(header, tick(0, 0, 0, 0, 0)), "No end-of-run record"],
    [`${ndjson(header)}\n{malformed}\n${ndjson(end)}`, "invalid JSON"],
    [ndjson(header, tick(0, 0, 0, 0, 0), end, event(1, "collision")), "cannot follow the end record"],
  ])("rejects malformed or incomplete recordings", async (source, message) => {
    await expect(readRunTelemetry(recording(source), runId)).rejects.toThrow(message);
  });

  it("cancels an in-flight read when the selected run is abandoned", async () => {
    const abort = new AbortController();
    const cancel = vi.fn();
    const source = new ReadableStream<Uint8Array>({ cancel });
    const result = readRunTelemetry(source, runId, abort.signal);
    abort.abort();
    await expect(result).rejects.toMatchObject({ name: "AbortError" });
    expect(cancel).toHaveBeenCalledOnce();
    expect(source.locked).toBe(false);
  });
});
