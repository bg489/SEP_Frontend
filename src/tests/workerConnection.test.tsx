import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { TeamAdministrationWorkspace } from "../components/TeamAdministrationWorkspace";
import { LocaleContext } from "../localeContext";
import type { ManagedWorker, WorkerConnectionTest } from "../services/teamAdministration";
import { TeamApiError } from "../services/teamClient";
import type { TeamApiClient } from "../services/teamContracts";
import type { UserRole } from "../types";

const first: ManagedWorker = {
  id: "worker-1", name: "CARLA laptop", host: "127.0.0.1", rpcPort: 2000, capacity: 2,
  activeRuns: 1, availableCapacity: 1, enabled: true, health: "Healthy", quality: "Low",
  carlaVersion: "0.9.16", maps: ["Town01"], lastHeartbeatAt: "2026-12-07T01:00:00Z", lastError: null,
};
const second = { ...first, id: "worker-2", name: "Lab worker", health: "Offline", lastHeartbeatAt: null };
const initialTest: WorkerConnectionTest = {
  id: "test-1", workerId: first.id, status: "pending", requestedAt: "2026-12-07T02:00:00Z",
  finishedAt: null, timeoutSeconds: 10, reason: null, version: null, map: null, currentRunId: "run-238",
};
const finishedAt = "2026-12-07T02:00:10Z";
const unavailable = () => new TeamApiError(404, { detail: "No connection test has been requested." });
const workerPath = "/api/v1/workers";
const probePath = (id: string) => `${workerPath}/${id}/connection-tests`;

function mount(request: ReturnType<typeof vi.fn>, role: UserRole = "Administrator") {
  const client = { request, download: vi.fn() } as TeamApiClient;
  return render(<LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}>
    <TeamAdministrationWorkspace client={client} page="nodes" role={role} />
  </LocaleContext.Provider>);
}

async function selectWorker(id = first.id) {
  const panel = within(await screen.findByRole("region", { name: "Worker connection test" }));
  await userEvent.selectOptions(panel.getByRole("combobox", { name: "Worker to test" }), id);
  return panel;
}

describe("BA06 worker connection tests", () => {
  it("sends a probe to the selected worker and renders the backend timeout alongside an independent heartbeat", async () => {
    let release!: (test: WorkerConnectionTest) => void;
    const started = new Promise<WorkerConnectionTest>(resolve => { release = resolve; });
    let latestRead = 0;
    const request = vi.fn(async (path: string, init?: RequestInit) => {
      if (path === workerPath) return [first, second];
      if (path === probePath(first.id) && init?.method === "POST") return started;
      if (path === `${probePath(first.id)}/latest`) {
        latestRead += 1;
        if (latestRead === 1) throw unavailable();
        if (latestRead === 2) return initialTest;
        return { ...initialTest, status: "timed_out", finishedAt, reason: "Worker did not report a result before the timeout." };
      }
      throw new Error(`Unexpected request ${path}`);
    });
    mount(request);
    expect(await screen.findByText("CARLA laptop", { selector: "b" })).toBeVisible();
    expect(request.mock.calls).toEqual([[workerPath]]);
    const panel = await selectWorker();
    await panel.findByText("No connection test has been requested for this worker.");
    await userEvent.click(panel.getByRole("button", { name: "Test connection" }));
    expect(panel.getByRole("button", { name: "Sending test request…" })).toBeDisabled();
    expect(request.mock.calls).toContainEqual([probePath(first.id), { method: "POST", body: "{}" }]);

    await act(async () => release(initialTest));
    expect(await panel.findByText("Waiting for worker")).toBeVisible();
    expect(panel.getByText("run-238")).toBeVisible();
    expect(panel.getByRole("button", { name: "Test connection" })).toBeDisabled();
    expect(await panel.findByText("Test timed out", {}, { timeout: 5000 })).toBeVisible();
    expect(panel.getByText("Worker did not report a result before the timeout.")).toBeVisible();
    expect(panel.getByRole("button", { name: "Test connection" })).toBeEnabled();
    expect(screen.getByRole("columnheader", { name: "Heartbeat" })).toBeVisible();
    expect(screen.getByText("Healthy", { exact: true })).toBeVisible();
    expect(request.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
  });

  it.each([
    { status: "ok", label: "Connection succeeded", reason: null, version: "0.9.16", map: "Town10HD_Opt" },
    { status: "failed", label: "Connection failed", reason: "CARLA RPC refused connection", version: null, map: null },
  ])("shows the $status result after opening the selected worker", async ({ label, ...result }) => {
    const request = vi.fn(async (path: string) => {
      if (path === workerPath) return [first];
      if (path === `${probePath(first.id)}/latest`) return { ...initialTest, ...result, finishedAt, currentRunId: null };
      throw new Error(`Unexpected request ${path}`);
    });
    mount(request);
    const panel = await selectWorker();
    expect(await panel.findByText(label)).toBeVisible();
    expect(panel.getByText("No run assigned")).toBeVisible();
    if (result.reason) expect(panel.getByText(result.reason)).toBeVisible();
    if (result.map) expect(panel.getByText("Town 10 (optimized)")).toBeVisible();
    expect(request.mock.calls).toEqual([[workerPath], [`${probePath(first.id)}/latest`]]);
  });

  it("ignores an old worker's test response after the target changes", async () => {
    let release!: (test: WorkerConnectionTest) => void;
    const latest = new Promise<WorkerConnectionTest>(resolve => { release = resolve; });
    const request = vi.fn(async (path: string) => {
      if (path === workerPath) return [first, second];
      if (path === `${probePath(first.id)}/latest`) return latest;
      if (path === `${probePath(second.id)}/latest`) {
        return { ...initialTest, id: "test-2", workerId: second.id, status: "ok", finishedAt, currentRunId: "run-504" };
      }
      throw new Error(`Unexpected request ${path}`);
    });
    mount(request);
    const panel = await selectWorker();
    await waitFor(() => expect(request).toHaveBeenCalledWith(`${probePath(first.id)}/latest`));
    await selectWorker(second.id);
    expect(await panel.findByText("run-504")).toBeVisible();
    await act(async () => release({ ...initialTest, status: "failed", finishedAt }));
    expect(panel.getByText("Connection succeeded")).toBeVisible();
    expect(panel.queryByText("run-238")).not.toBeInTheDocument();
  });

  it("keeps connection test actions and requests restricted to administrators", async () => {
    const request = vi.fn().mockResolvedValue([first]);
    mount(request, "Test Engineer");
    expect(await screen.findByText(first.name)).toBeVisible();
    expect(screen.queryByRole("region", { name: "Worker connection test" })).not.toBeInTheDocument();
    expect(request.mock.calls).toEqual([[workerPath]]);
  });
});
