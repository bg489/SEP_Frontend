import { useState } from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { presetRange } from "../services/scenarioDates";
import { ScenarioDateRange } from "../components/ScenarioDateRange";

describe("presetRange", () => {
  it("uses the local calendar day at both ends of the day", () => {
    for (const hour of [0, 23]) {
      expect(presetRange("today", new Date(2024, 0, 1, hour, 30))).toEqual({
        preset: "today", from: "2024-01-01", to: "2024-01-01",
      });
    }
  });

  it("returns the previous complete Monday to Sunday week, even on a Sunday", () => {
    for (const day of [1, 7]) {
      expect(presetRange("week", new Date(2024, 0, day))).toEqual({
        preset: "week", from: "2023-12-25", to: "2023-12-31",
      });
    }
  });

  it("handles leap days and year boundaries for completed months and years", () => {
    expect(presetRange("month", new Date(2024, 2, 15))).toEqual({
      preset: "month", from: "2024-02-01", to: "2024-02-29",
    });
    expect(presetRange("month", new Date(2025, 0, 15))).toEqual({
      preset: "month", from: "2024-12-01", to: "2024-12-31",
    });
    expect(presetRange("year", new Date(2025, 3, 10))).toEqual({
      preset: "year", from: "2024-01-01", to: "2024-12-31",
    });
  });
});

describe("ScenarioDateRange", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2024, 2, 15, 10));
  });
  afterEach(() => { vi.useRealTimers(); });

  function setup(vietnamese = false) {
    const onChange = vi.fn();
    function Picker() {
      const [value, setValue] = useState(() => presetRange("today"));
      return <ScenarioDateRange vi={vietnamese} value={value} onChange={next => {
        onChange(next);
        setValue(next);
      }} />;
    }
    render(<Picker />);
    return { user: userEvent.setup(), onChange };
  }

  const button = (name: RegExp | string) => screen.getByRole("button", { name });

  it("lets keyboard users switch presets and restores focus to the trigger", async () => {
    const { user, onChange } = setup();
    await user.click(button("Today"));
    const options = screen.getAllByRole("menuitemradio");
    expect(options.map(item => item.textContent)).toEqual(["Today", "Last week", "Last month", "Last year"]);
    expect(options[0]).toHaveFocus();
    await user.keyboard("{ArrowDown}{Enter}");
    expect(onChange).toHaveBeenCalledWith({ preset: "week", from: "2024-03-04", to: "2024-03-10" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(button("Last week")).toHaveFocus();
  });

  it("selects an inclusive range across months in either order and blocks future dates", async () => {
    const { user, onChange } = setup();
    await user.click(button("Choose date range"));
    expect(button("Next month")).toBeDisabled();
    expect(button(/March 16, 2024/)).toBeDisabled();
    await user.click(button(/March 3, 2024/));
    expect(screen.getByRole("status")).toHaveTextContent("Choose an end date");
    expect(onChange).not.toHaveBeenCalled();
    await user.click(button("Previous month"));
    await user.click(button(/February 29, 2024/));
    expect(onChange).toHaveBeenCalledWith({ preset: "custom", from: "2024-02-29", to: "2024-03-03" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(button("Choose date range")).toHaveFocus();
    await user.click(button("Choose date range"));
    expect(button(/March 2, 2024/)).toHaveAttribute("aria-pressed", "true");
    expect(button(/March 4, 2024/)).toHaveAttribute("aria-pressed", "false");
  });

  it("moves focus across month boundaries and commits the second endpoint by keyboard", async () => {
    const { user, onChange } = setup();
    await user.click(button("Choose date range"));
    expect(button(/March 15, 2024/)).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    expect(button(/March 15, 2024/)).toHaveFocus();
    await user.keyboard("{ArrowUp}{ArrowUp}{ArrowLeft}{Enter}");
    expect(button(/February 29, 2024/)).toHaveFocus();
    await user.keyboard("{ArrowRight}{Enter}");
    expect(onChange).toHaveBeenCalledWith({ preset: "custom", from: "2024-02-29", to: "2024-03-01" });
  });

  it("discards partial selections on Escape and outside clicks", async () => {
    const { user, onChange } = setup();
    const calendar = button("Choose date range");
    await user.click(calendar);
    await user.click(button(/March 1, 2024/));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(calendar).toHaveFocus();
    await user.click(calendar);
    expect(screen.getByRole("status")).toHaveTextContent("Choose a start date");
    await user.click(document.body);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("tabs from the preset menu to the calendar without applying a value", async () => {
    const { user, onChange } = setup();
    await user.click(button("Today"));
    await user.keyboard("{ArrowDown}{Tab}");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(button("Choose date range")).toHaveFocus();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("supports Vietnamese labels and one-day custom ranges", async () => {
    const { user, onChange } = setup(true);
    await user.click(button("Hôm nay"));
    expect(screen.getByRole("menuitemradio", { name: "Năm trước" })).toBeInTheDocument();
    await user.click(button("Chọn khoảng ngày"));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    const calendar = within(screen.getByRole("dialog"));
    expect(calendar.getByText("Từ")).toBeInTheDocument();
    expect(calendar.getByText("Đến")).toBeInTheDocument();
    await user.click(calendar.getByText("9"));
    await user.click(calendar.getByText("9"));
    expect(onChange).toHaveBeenCalledWith({ preset: "custom", from: "2024-03-09", to: "2024-03-09" });
  });
});
