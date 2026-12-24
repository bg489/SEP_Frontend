import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ScenarioPickers } from "../components/ScenarioPickers";
import { TeamSchemaEditor } from "../components/TeamSchemaEditor";
import { LocaleContext } from "../localeContext";
import { initialTown, newScenarioContent } from "../services/scenarioComposer";
import type { TeamObject } from "../services/teamContracts";

const maps = ["Town01_Opt", "Town01", "Town02_Opt", "Town10HD_Opt", "Town10HD"].map(mapName => ({
  mapName, carlaVersion: "0.9.16", spawnPointCount: 300, previewImagePath: null,
}));

function picker(town: string, catalogue = maps, edits: TeamObject = {}) {
  const onChange = vi.fn();
  render(<LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}>
    <ScenarioPickers content={{ ...newScenarioContent("Test", town), ...edits }} maps={catalogue} activeActor="ego"
      onSelectActor={vi.fn()} onChange={onChange} readOnly={false} />
  </LocaleContext.Provider>);
  fireEvent.click(screen.getByRole("button", { name: /^Map · / }));
  return { onChange, dialog: within(screen.getByRole("dialog")) };
}

describe("Scenario map choices", () => {
  it("skips optimized maps and sends the exact CARLA ID and spawn indices for Town 10", () => {
    expect(initialTown(maps)).toBe("Town01");
    const { dialog, onChange } = picker("Town01");
    expect(dialog.getAllByRole("button", { name: /^Town/ }).map(button => button.textContent))
      .toEqual(["Town 1", "Town 10"]);
    fireEvent.click(dialog.getByRole("button", { name: "Town 10" }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({
      map: { name: "Town10HD" }, route: { start: { spawn_point_index: 121 }, goal: { spawn_point_index: 48 }, speed_limit_kmh: 60 },
    }));
  });

  it("keeps a saved optimized route when its displayed town is reselected", () => {
    const { dialog, onChange } = picker("Town10HD_Opt");
    const selection = screen.getByRole("button", { name: "Map · Town 10" });
    expect(selection.querySelector("img")).toHaveAttribute("src", "/scenario-assets/map/Town10HD.jpg");
    const town = dialog.getByRole("button", { name: "Town 10" });
    expect(town).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(town);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("formats the fallback catalogue consistently when the reference list is unavailable", () => {
    const { dialog } = picker("Town01", []);
    expect(dialog.getByRole("button", { name: "Town 10" })).toBeVisible();
    expect(dialog.queryByText(/_Opt|HD/)).toBeNull();
  });

  it("keeps the map picker open after explaining why a fixed obstacle blocks a change", () => {
    const { dialog, onChange } = picker("Town01", maps, { actors: [{ id: "barrier", type: "static_obstacle" }] });
    fireEvent.click(dialog.getByRole("button", { name: "Town 10" }));
    const notice = screen.getByRole("alertdialog", { name: "Cannot change map" });
    expect(notice).toHaveAccessibleDescription(/fixed position/);
    fireEvent.click(within(notice).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(dialog.getByRole("button", { name: "Town 1" })).toHaveAttribute("aria-pressed", "true");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("waits for confirmation before updating a schema select and preserves the original positions", () => {
    const onChange = vi.fn();
    const content = newScenarioContent("Test", "Town01");
    const schema = { properties: { map: { type: "object", properties: { name: { type: "string" } } } } };
    render(<LocaleContext.Provider value={{ locale: "vi", setLocale: vi.fn() }}>
      <TeamSchemaEditor content={content} schema={schema} maps={maps} disabled={false} report={null} onChange={onChange} />
    </LocaleContext.Provider>);
    fireEvent.click(screen.getByRole("button", { name: "Bản đồ CARLA" }));
    const select = screen.getByRole("combobox");
    fireEvent.change(select, { target: { value: "Town10HD" } });
    expect(screen.getByRole("alertdialog", { name: "Đổi bản đồ?" })).toHaveAccessibleDescription(/giữ nguyên/);
    fireEvent.click(screen.getByRole("button", { name: "Hủy" }));
    expect(select).toHaveValue("Town01");
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.change(select, { target: { value: "Town10HD" } });
    fireEvent.click(screen.getByRole("button", { name: "Đổi bản đồ" }));
    expect(onChange).toHaveBeenCalledWith({ ...content, map: { name: "Town10HD" } });
  });
});
