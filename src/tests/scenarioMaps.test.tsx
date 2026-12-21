import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ScenarioPickers } from "../components/ScenarioPickers";
import { LocaleContext } from "../localeContext";
import { initialTown, newScenarioContent } from "../services/scenarioComposer";

const maps = ["Town01_Opt", "Town01", "Town02_Opt", "Town10HD_Opt", "Town10HD"].map(mapName => ({
  mapName, carlaVersion: "0.9.16", spawnPointCount: 300, previewImagePath: null,
}));

function picker(town: string, catalogue = maps) {
  const onChange = vi.fn();
  render(<LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}>
    <ScenarioPickers content={newScenarioContent("Test", town)} maps={catalogue} activeActor="ego"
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
      map: { name: "Town10HD" }, route: { start: { spawn_point_index: 121 }, goal: { spawn_point_index: 48 } },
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
});
