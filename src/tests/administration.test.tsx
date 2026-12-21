import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { TeamAdministrationWorkspace } from "../components/TeamAdministrationWorkspace";
import { LocaleContext } from "../localeContext";
import type { AppPage, UserRole } from "../types";
import type { TeamApiClient } from "../services/teamContracts";
import type { ManagedWorker } from "../services/teamAdministration";
import { TeamApiError } from "../services/teamClient";

const account = { id: "user-1", displayName: "Scenario User", email: "scenario@example.invalid", role: "SCENARIO_ENGINEER", isActive: true };
const worker: ManagedWorker = {
  id: "worker-1", name: "CARLA laptop", host: "127.0.0.1", rpcPort: 2000, capacity: 1,
  activeRuns: 0, availableCapacity: 1, enabled: true, health: "Healthy", quality: "Low",
  carlaVersion: "0.9.16", maps: ["Town01", "Town03"], configuredMaps: ["Town01"],
  lastHeartbeatAt: "2026-11-03T00:00:00Z", lastError: null,
};
const emptyDashboard = {
  from: "2026-11-09T00:00:00Z", asOf: "2026-12-09T00:00:00Z",
  verdicts: { pass: 0, fail: 0, error: 0, total: 0 },
  violationsByRule: [], workers: [], recentActivity: [],
};
function mount(page: AppPage, request: ReturnType<typeof vi.fn>, role: UserRole = "Administrator") {
  const client = { request, download: vi.fn() } as TeamApiClient;
  return render(<LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}><TeamAdministrationWorkspace client={client} page={page} role={role} /></LocaleContext.Provider>);
}
describe("FE-UT-051 persisted administration", () => {
  it("a non-Admin cannot trigger account management requests", async () => {
    const request = vi.fn(); mount("users", request, "Test Engineer");
    expect(screen.getByRole("alert")).toHaveTextContent("Administrator access");
    await new Promise(resolve => setTimeout(resolve, 10)); expect(request).not.toHaveBeenCalled();
  });
  it("blocking an account waits for the API and reads its persisted status back", async () => {
    let active = true; let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const request = vi.fn(async (_path: string, init?: RequestInit) => {
      if (init?.method === "PATCH") { await pending; active = false; return { ...account, isActive: false }; }
      return { items: [{ ...account, isActive: active }], totalCount: 1, totalPages: 1, page: 1, pageSize: 25 };
    });
    mount("users", request); const user = userEvent.setup(); await user.click(await screen.findByRole("button", { name: "Block account" }));
    expect(screen.getByRole("button", { name: "Block account" })).toBeDisabled(); expect(screen.queryByText("Account access saved.")).not.toBeInTheDocument();
    expect(JSON.parse(request.mock.calls.find(([, init]) => init?.method === "PATCH")![1]!.body as string)).toEqual({ isActive: false });
    release(); expect(await screen.findByRole("button", { name: "Unblock account" })).toBeEnabled();
    expect(screen.getByText("Blocked")).toBeVisible(); expect(request.mock.calls.filter(([, init]) => !init)).toHaveLength(2);
  });
  it("last-Admin protection remains an error and offers a retry", async () => {
    const request = vi.fn(async (_path: string, init?: RequestInit) => {
      if (init?.method === "PATCH") throw new Error("The last active administrator cannot be blocked.");
      return { items: [{ ...account, role: "ADMIN" }], totalCount: 1, totalPages: 1 };
    });
    mount("users", request); await userEvent.click(await screen.findByRole("button", { name: "Block account" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("last active administrator");
    expect(screen.getByRole("button", { name: "Block account" })).toBeEnabled(); expect(screen.queryByText("Account access saved.")).not.toBeInTheDocument();
  });
  it("settings save the real policy without claiming evidence has been deleted", async () => {
    const settings = { similarityWarningPercent: 85, similarityBlockPercent: 98, retentionDays: 30, retentionEnabled: false, activeOracleConfigId: null, updatedAt: "2026-11-03T00:00:00Z" };
    const request = vi.fn(async (path: string, init?: RequestInit) => {
      if (path.endsWith("/dashboard")) return emptyDashboard;
      return init?.method === "PUT" ? JSON.parse(init.body as string) : settings;
    });
    mount("analytics", request); const field = await screen.findByLabelText("Retention days"); await userEvent.clear(field); await userEvent.type(field, "60");
    await userEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("System settings saved"));
    expect(JSON.parse(request.mock.calls.find(([, init]) => init?.method === "PUT")![1]!.body as string).retentionDays).toBe(60);
    expect(screen.getByText(/saving a policy does not delete run artifacts/)).toBeVisible();
  });
  it("an unavailable worker API is never replaced with a healthy mock worker", async () => {
    mount("nodes", vi.fn().mockRejectedValue(new Error("Worker service unavailable")));
    expect(await screen.findByRole("alert")).toHaveTextContent("Worker service unavailable");
    expect(screen.queryByText("Healthy", { exact: true })).not.toBeInTheDocument();
    expect(screen.getByText(/Start-ASX-Worker.bat/)).toHaveTextContent("C:\\Users\\admin\\Downloads\\CARLA_0.9.16");
  });
});

describe("BA02 worker configuration", () => {
  it("checks a draft on the server and only persists it when Save is clicked", async () => {
    let saved = { ...worker };
    let reject = true;
    const request = vi.fn(async (path: string, init?: RequestInit) => {
      if (path.endsWith("/check")) {
        expect(init?.method).toBe("POST");
        if (reject) {
          reject = false;
          throw new TeamApiError(400, {
            title: "Configuration failed a server check.",
            errors: { host: ["Choose another host."] },
          });
        }
        return { valid: true };
      }
      if (init?.method === "PATCH") {
        saved = { ...saved, ...JSON.parse(init.body as string) };
        return saved;
      }
      return [saved];
    });
    mount("nodes", request);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Edit configuration" }));
    const editor = within(screen.getByRole("form", { name: "Edit configuration for CARLA laptop" }));
    const host = editor.getByLabelText("Host / IP");
    const check = editor.getByRole("button", { name: "Check worker configuration" });
    await user.clear(host);
    await user.type(host, "worker.example.invalid");
    await user.click(check);
    expect(await editor.findByText("Choose another host.")).toBeVisible();
    expect(host).toHaveValue("worker.example.invalid");
    await user.click(check);
    expect(await editor.findByRole("status")).toHaveTextContent("Configuration is valid.");
    expect(screen.getByText("127.0.0.1:2000")).toBeVisible();
    const mutations = request.mock.calls.filter(([, init]) => Boolean(init?.method));
    expect(mutations.map(([path, init]) => [path, init?.method])).toEqual([
      ["/api/v1/workers/worker-1/check", "POST"], ["/api/v1/workers/worker-1/check", "POST"],
    ]);

    await user.click(editor.getByRole("button", { name: "Save worker configuration" }));
    expect(await screen.findByText("worker.example.invalid:2000")).toBeVisible();
    expect(request.mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(1);
  });

  it("shows configuration read-only to a Test Engineer", async () => {
    const request = vi.fn().mockResolvedValue([worker]);
    mount("nodes", request, "Test Engineer");

    expect(await screen.findByText("127.0.0.1:2000")).toBeVisible();
    expect(screen.getByText("CARLA 0.9.16", { exact: true })).toBeVisible();
    expect(screen.getByText("Configured maps: Town 1")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Edit configuration" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Register worker" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Disable" })).not.toBeInTheDocument();
    expect(request.mock.calls).toEqual([["/api/v1/workers"]]);
  });

  it("shows invalid host, port, version and maps beside the field before sending a request", async () => {
    const request = vi.fn().mockResolvedValue([worker]);
    mount("nodes", request);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Edit configuration" }));
    const form = within(screen.getByRole("form", { name: "Edit configuration for CARLA laptop" }));
    const host = form.getByLabelText("Host / IP");
    const port = form.getByLabelText("RPC port");
    const version = form.getByLabelText("CARLA version");
    const maps = form.getByLabelText("Supported maps (comma separated)");

    await user.clear(host);
    await user.clear(port);
    await user.type(port, "65536");
    await user.clear(version);
    await user.type(version, "0.9.15");
    await user.clear(maps);
    await user.type(maps, "Town01, UnknownTown");
    await user.click(form.getByRole("button", { name: "Save worker configuration" }));

    expect(host).toHaveFocus();
    expect(host).toHaveAccessibleDescription("Enter a host or IP of up to 255 characters.");
    expect(port).toHaveAccessibleDescription("Enter a whole port number between 1 and 65535.");
    expect(version).toHaveAccessibleDescription("Only CARLA 0.9.16 is supported.");
    expect(maps).toHaveAccessibleDescription(/Unsupported maps: UnknownTown/);
    for (const field of [host, port, version, maps]) expect(field).toHaveAttribute("aria-invalid", "true");
    expect(request.mock.calls).toEqual([["/api/v1/workers"]]);
  });

  it("keeps edits on a rejected save and renders API-persisted settings after retry and reload", async () => {
    let saved = { ...worker };
    let reject = true;
    const request = vi.fn(async (_path: string, init?: RequestInit) => {
      if (init?.method !== "PATCH") return [saved];
      if (reject) {
        reject = false;
        throw new TeamApiError(400, {
          title: "Worker configuration could not be saved.",
          errors: { maps: ["That map is unavailable for this worker."] },
        });
      }
      const { maps: configuredMaps, ...form } = JSON.parse(init.body as string);
      saved = { ...saved, ...form, configuredMaps };
      return saved;
    });
    mount("nodes", request);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Edit configuration" }));
    const editor = within(screen.getByRole("form", { name: "Edit configuration for CARLA laptop" }));
    const host = editor.getByLabelText("Host / IP");
    const port = editor.getByLabelText("RPC port");
    const maps = editor.getByLabelText("Supported maps (comma separated)");
    const save = editor.getByRole("button", { name: "Save worker configuration" });
    expect(editor.getByLabelText("CARLA version")).toHaveValue("0.9.16");
    expect(maps).toHaveValue("Town 1");
    await user.clear(host);
    await user.type(host, "carla.example.invalid");
    await user.clear(port);
    await user.type(port, "2300");
    await user.clear(maps);
    await user.type(maps, "Town03");

    await user.click(save);
    expect(await editor.findByText("Worker configuration could not be saved.")).toHaveAttribute("role", "alert");
    expect(maps).toHaveAccessibleDescription(/That map is unavailable for this worker/);
    expect(host).toHaveValue("carla.example.invalid");
    expect(port).toHaveValue(2300);
    expect(maps).toHaveValue("Town03");
    expect(screen.getByText("Configured maps: Town 1")).toBeVisible();
    await user.click(save);
    expect(await screen.findByText("Worker configuration saved.")).toBeVisible();
    const patches = request.mock.calls.filter(([, init]) => init?.method === "PATCH");
    expect(patches).toHaveLength(2);
    for (const [path, init] of patches) {
      expect(path).toBe("/api/v1/workers/worker-1");
      expect(JSON.parse(init?.body as string)).toEqual({
        host: "carla.example.invalid", rpcPort: 2300, carlaVersion: "0.9.16",
        capacity: 1, enabled: true, maps: ["Town03"],
      });
    }
    expect(screen.getByText("carla.example.invalid:2300")).toBeVisible();
    expect(screen.getByText("Configured maps: Town 3")).toBeVisible();
    expect(screen.getByText("Reported maps: Town 1, Town 3")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Refresh" }));
    const edit = await screen.findByRole("button", { name: "Edit configuration" });
    await waitFor(() => expect(edit).toBeEnabled());
    await user.click(edit);
    expect(screen.getByLabelText("Host / IP")).toHaveValue("carla.example.invalid");
    expect(screen.getByLabelText("Supported maps (comma separated)")).toHaveValue("Town 3");
  });

  it("omits an unchanged map setting and explicitly clears a saved map list when emptied", async () => {
    let saved: ManagedWorker = { ...worker, configuredMaps: ["Town10HD", "Town10HD_Opt"] };
    const request = vi.fn(async (_path: string, init?: RequestInit) => {
      if (init?.method !== "PATCH") return [saved];
      const { maps, ...update } = JSON.parse(init.body as string);
      saved = { ...saved, ...update, configuredMaps: maps ? null : saved.configuredMaps };
      return saved;
    });
    mount("nodes", request);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Edit configuration" }));
    await user.click(screen.getByRole("button", { name: "Save worker configuration" }));
    expect(await screen.findByText("Worker configuration saved.")).toBeVisible();
    expect(screen.getByText("Configured maps: Town 10, Town 10 (optimized)")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Edit configuration" }));
    await user.clear(screen.getByLabelText("Supported maps (comma separated)"));
    await user.click(screen.getByRole("button", { name: "Save worker configuration" }));
    expect(await screen.findByText("Configured maps: Automatic")).toBeVisible();

    const updates = request.mock.calls.filter(([, init]) => init?.method === "PATCH").map(([, init]) => JSON.parse(init?.body as string));
    expect(updates).toHaveLength(2);
    expect(updates[0]).not.toHaveProperty("maps");
    expect(updates[1].maps).toEqual([]);
  });
});
