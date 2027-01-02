import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { CampaignPicker } from "../components/CampaignPicker";
import { LocaleContext } from "../localeContext";
import type { TeamApiClient } from "../services/teamContracts";

const item = (name: string, day: number) => ({
  scenarioId: "scenario-" + day, scenarioVersionId: "version-" + day, scenarioName: name,
  scenarioCode: "S0" + day, category: "free_driving", mapName: "Town10HD", versionNumber: 2,
  publishedAt: `2026-11-0${day}T08:00:00Z`,
});
const first = { items: [item("Zebra", 4), item("Turn", 3)], totalPages: 2 };
const second = { items: [item("Bridge", 2), item("Alley", 1)], totalPages: 2 };

function open(request: TeamApiClient["request"], onCreate = vi.fn(), locale: "en" | "vi" = "en") {
  return render(<LocaleContext.Provider value={{ locale, setLocale: vi.fn() }}>
    <CampaignPicker client={{ request, download: vi.fn() }} onClose={vi.fn()} onCreate={onCreate} />
  </LocaleContext.Provider>);
}

it("sorts and searches across API pages, submits version IDs and keeps the selection on a failed save", async () => {
  const request = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second);
  let reject!: (error: Error) => void;
  const create = vi.fn().mockImplementationOnce(() => new Promise<void>((_, fail) => { reject = fail; }));
  open(request, create);
  expect(screen.getByRole("status")).toHaveTextContent("Loading scenarios");
  await screen.findByRole("checkbox", { name: "Zebra" });
  expect(request.mock.calls.map(call => call[0])).toEqual([
    "/api/v1/campaigns/available-scenarios?page=1&pageSize=100",
    "/api/v1/campaigns/available-scenarios?page=2&pageSize=100",
  ]);
  fireEvent.change(screen.getByLabelText("Campaign name"), { target: { value: "  Downtown  " } });
  fireEvent.change(screen.getByLabelText("Description"), { target: { value: "  Night route  " } });
  fireEvent.click(screen.getByRole("checkbox", { name: "Zebra" }));
  fireEvent.change(screen.getByLabelText("Sort scenarios"), { target: { value: "az" } });
  expect(screen.getAllByRole("checkbox")[0]).toHaveAccessibleName("Alley");
  fireEvent.click(screen.getByRole("checkbox", { name: "Alley" }));
  expect(screen.getByRole("button", { name: "Create (2)" })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Search scenarios"), { target: { value: "S02" } });
  fireEvent.click(screen.getByRole("checkbox", { name: "Bridge" }));
  const submit = screen.getByRole("button", { name: "Create (3)" });
  fireEvent.click(submit);
  expect(submit).toBeDisabled();
  fireEvent.click(submit);
  expect(create).toHaveBeenCalledOnce();
  expect(create).toHaveBeenCalledWith("Downtown", ["version-4", "version-1", "version-2"], "Night route");
  reject(new Error("Pick current versions."));
  expect(await screen.findByRole("alert")).toHaveTextContent("Pick current versions.");
  expect(screen.getByRole("checkbox")).toBeChecked();
  expect(submit).toBeEnabled();
});

it("never offers samples when the live catalog fails, and retries in Vietnamese", async () => {
  const request = vi.fn().mockRejectedValueOnce(new Error("Offline")).mockResolvedValueOnce({ ...first, totalPages: 1 });
  open(request, vi.fn(), "vi");
  expect(await screen.findByRole("alert")).toHaveTextContent("Không tải được danh sách kịch bản");
  expect(screen.queryByRole("checkbox")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
  expect(await screen.findByRole("checkbox", { name: "Turn" })).toBeVisible();
});

it("previews the selected execution package read-only using server map points and preserves form state", async () => {
  let loaded = false;
  const request = vi.fn(async (path: string): Promise<unknown> => {
    if (path.startsWith("/api/v1/campaigns/available-scenarios?")) return { ...first, totalPages: 1 };
    if (path === "/api/v1/oracle-configs") return loaded ? [
      { id: "active", isActive: true, disabledChecks: [], ttcThresholdS: 1.5, freezingMaxStillS: 20, routeGoalToleranceM: 15 },
    ] : [];
    if (path === "/api/v1/scenario-versions/version-4/execution-package") return {
      scenarioVersionId: "version-4", runnable: true, resolvedContent: {
        map: { name: "Town10HD" }, execution: { timeout_s: 37 }, ego_vehicle: { target_speed_kmh: 41 },
        route: { start: { spawn_point_index: 11 }, goal: { spawn_point_index: 22 } },
      },
    };
    if (path === "/api/v1/reference/maps/Town10HD") return { mapName: "Town10HD", spawnPoints: [
      // Real Town10 anchors with server-specific IDs.
      { index: 11, x: 65.235, y: 13.415, z: 0.6, yaw: 0 },
      { index: 22, x: -87.623, y: 12.967, z: 0.6, yaw: 0 },
    ] };
    throw new Error(path);
  });
  const view = open(request as TeamApiClient["request"]);
  fireEvent.click(await screen.findByRole("checkbox", { name: "Zebra" }));
  fireEvent.change(screen.getByLabelText("Campaign name"), { target: { value: "Road test" } });
  fireEvent.click(screen.getByRole("button", { name: "Preview Zebra" }));
  const slider = await screen.findByRole("slider", { name: "Preview time" });
  expect(slider).toHaveAttribute("max", "37");
  expect(slider).toBeDisabled();
  expect(screen.getByRole("alert")).toHaveTextContent("A valid Oracle is required");
  loaded = true;
  fireEvent.click(screen.getByRole("button", { name: "Retry Oracle" }));
  await waitFor(() => expect(slider).toBeEnabled());
  expect(view.container.querySelector(".rc-marker")).toBeDisabled();
  expect(view.container.querySelector(".rc-marker")).toHaveTextContent("41 km/h");
  expect(screen.queryByRole("button", { name: /Draw route/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(screen.getByRole("checkbox", { name: "Zebra" })).toBeChecked();
  expect(screen.getByLabelText("Campaign name")).toHaveValue("Road test");
});

it("explains a non-runnable package and retries without opening a substitute route", async () => {
  const request = vi.fn().mockImplementation(async (path: string) => {
    if (path.includes("available-scenarios")) return { ...first, totalPages: 1 };
    if (path.includes("oracle-configs")) return [];
    return { scenarioVersionId: "version-3", runnable: false, issues: ["Missing map metadata."] };
  });
  open(request);
  fireEvent.click(await screen.findByRole("button", { name: "Preview Turn" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Missing map metadata.");
  expect(screen.queryByRole("slider")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await screen.findByRole("alert");
  expect(request.mock.calls.filter(([url]) => url.endsWith("/execution-package"))).toHaveLength(2);
});
