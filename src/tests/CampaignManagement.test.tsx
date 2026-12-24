import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CampaignManagement } from "../components/CampaignManagement";
import { CampaignAnalysis } from "../components/CampaignAnalysis";
import { LocaleContext } from "../localeContext";
import { analyzeCampaign, demoScenarios, initialCampaigns } from "../services/campaignDemo";

function openCampaigns(onNotify = vi.fn(), locale: "en" | "vi" = "en") {
  return render(<LocaleContext.Provider value={{ locale, setLocale: vi.fn() }}>
    <CampaignManagement account="test" onNotify={onNotify} />
  </LocaleContext.Provider>);
}

const step = (name: string) => within(screen.getByRole("group", { name: "Analysis steps" }))
  .getByRole("button", { name });
const action = (group: string, name: string) => within(screen.getByRole("group", { name: group }))
  .getByRole("button", { name });
const finish = () => act(() => { vi.advanceTimersByTime(1000); });

afterEach(() => { vi.useRealTimers(); });

it.each([
  ["en", "Speed limit", "Collision · Lane invasion"],
  ["vi", "Giới hạn tốc độ", "Va chạm · Lấn làn"],
] as const)("lists both potential violations above the speed limit in %s", (locale, label, risks) => {
  openCampaigns(vi.fn(), locale);
  const header = screen.getByRole<HTMLTableCellElement>("columnheader", { name: new RegExp(label) });
  const row = header.closest("thead")!.rows[0];
  expect(row.cells[header.cellIndex]).toHaveTextContent(risks);
});

it("explains a missing speed limit without inventing a value or hiding a genuine zero", () => {
  const samples = demoScenarios.slice(0, 3);
  const scenarios = samples.map((s, i) => ({
    ...s, versionId: s.id, warnings: [], isDefault: true, values: [i ? s.values[0] : null, ...s.values.slice(1)],
  }));
  render(<LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}>
    <CampaignAnalysis campaign={initialCampaigns[0]} unlockedStep={0} scenarios={scenarios}
      analysis={{ ...analyzeCampaign(samples), active: [false, true, false, true, false], accepted: [] }}
      onChange={vi.fn()} onPublish={vi.fn()} onRecalculate={vi.fn()} onSave={vi.fn()} />
  </LocaleContext.Provider>);
  expect(screen.getByText("Missing")).toBeVisible();
  expect(screen.getByText(/missing speed limit excludes this column/)).toBeVisible();
  expect(screen.getAllByRole("cell", { name: "0" }).length).toBeGreaterThan(0);
});

it("unlocks each step only after processing and retains progress when revisiting or reloading", () => {
  vi.useFakeTimers();
  const view = openCampaigns();
  expect(step("Min–max")).toBeDisabled();
  expect(step("Diversity & risk")).toBeDisabled();
  expect(step("Prioritization")).toBeDisabled();
  fireEvent.click(action("Vector", "Min–max"));
  act(() => { vi.advanceTimersByTime(300); });
  expect(screen.getByRole("status")).toHaveTextContent("Processing");
  expect(screen.getByRole("group", { name: "Vector" })).toHaveAttribute("aria-busy", "true");
  expect(action("Vector", "Min–max")).toBeDisabled();
  expect(step("Min–max")).toBeDisabled();
  finish();
  expect(step("Min–max")).toHaveAttribute("aria-current", "step");
  expect(step("Diversity & risk")).toBeDisabled();
  fireEvent.click(action("Min–max", "Diversity & risk"));
  finish();
  expect(step("Prioritization")).toBeDisabled();
  fireEvent.click(step("Vector"));
  finish();
  view.unmount();
  openCampaigns();
  expect(step("Vector")).toHaveAttribute("aria-current", "step");
  expect(step("Min–max")).toBeEnabled();
  expect(step("Diversity & risk")).toBeEnabled();
  expect(step("Prioritization")).toBeDisabled();
  fireEvent.click(step("Diversity & risk"));
  finish();
  const yes = action("Diversity & risk", "Yes");
  fireEvent.click(yes);
  expect(yes).toBeDisabled();
  fireEvent.click(yes);
  finish();
  expect(step("Prioritization")).toHaveAttribute("aria-current", "step");
  expect(screen.getAllByRole("listitem")).toHaveLength(1);
});

it("cancels pending work when selecting another campaign", () => {
  vi.useFakeTimers();
  openCampaigns();
  fireEvent.click(action("Vector", "Min–max"));
  fireEvent.click(screen.getByRole("button", { name: /Junctions/ }));
  finish();
  expect(screen.getByRole("region", { name: "Junctions" })).toBeVisible();
  expect(screen.queryByRole("status")).toBeNull();
  expect(step("Min–max")).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: /Urban traffic/ }));
  expect(step("Min–max")).toBeDisabled();
});

it("keeps v1 as a backup and requests fresh confirmation only once when the vectors change", () => {
  const saved = { ...initialCampaigns[0], id: "custom", name: "Morning", scenarioIds: ["B", "C", "E"],
    step: 3, confirmed: 3, published: true };
  const legacy = JSON.stringify({ campaigns: [initialCampaigns[1], saved], selected: saved.id });
  localStorage.setItem("asx.flow2.demo.v1.test", legacy);
  const notify = vi.fn();
  const view = openCampaigns(notify);
  expect(screen.getByRole("region", { name: "Morning" })).toBeVisible();
  expect(step("Prioritization")).toBeDisabled();
  expect(JSON.parse(localStorage.getItem("asx.flow2.demo.v2.test")!).campaigns[1])
    .toMatchObject({ ...saved, published: false, step: 0, confirmed: 0 });
  expect(localStorage.getItem("asx.flow2.demo.v1.test")).toBe(legacy);
  view.unmount();
  openCampaigns(notify);
  expect(notify).toHaveBeenCalledTimes(1);
  expect(notify).toHaveBeenCalledWith(expect.stringContaining("Sample data changed"));
});

it("combines search and status across pages, with no stale campaign when the list is empty", () => {
  const [urban, junctions] = initialCampaigns;
  const published = { ...urban, id: "morning", name: "Morning", published: true, confirmed: urban.scenarioIds.length };
  localStorage.setItem("asx.flow2.demo.v2.test", JSON.stringify({
    campaigns: [urban, junctions, published], selected: urban.id,
  }));
  openCampaigns();
  const search = screen.getByRole("searchbox", { name: "Search campaigns" });
  const status = screen.getByRole("combobox", { name: "Campaign status" });
  expect(screen.getByRole("navigation")).toBeVisible();
  fireEvent.change(search, { target: { value: "  BRAKING " } });
  expect(screen.queryByRole("navigation")).toBeNull();
  expect(screen.queryByRole("button", { name: /Junctions/ })).toBeNull();
  fireEvent.change(status, { target: { value: "published" } });
  expect(screen.getByRole("region", { name: "Morning" })).toBeVisible();
  expect(step("Prioritization")).toBeEnabled();
  fireEvent.change(status, { target: { value: "draft" } });
  expect(screen.getByRole("region", { name: "Urban traffic" })).toBeVisible();
  fireEvent.change(search, { target: { value: "Morning" } });
  expect(screen.getByRole("status")).toHaveTextContent("No campaigns found");
  expect(screen.queryByRole("region")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
  expect(search).toHaveValue("");
  expect(status).toHaveValue("all");
  expect(screen.getByRole("navigation")).toBeVisible();
});
