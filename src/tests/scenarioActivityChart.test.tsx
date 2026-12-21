import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ScenarioActivityChart } from "../components/ScenarioActivityChart";

const time = (date: string) => new Date(date).getTime();
const day = { from: "2025-01-01", to: "2025-01-01" };

describe("Scenario activity chart", () => {
  it("uses local hour boundaries, stops at the current minute and exposes both counts by keyboard", () => {
    vi.spyOn(Date, "now").mockReturnValue(time("2025-01-01T02:35:00"));
    render(<ScenarioActivityChart range={day} published={[time("2025-01-01T01:00:00"), time("2025-01-01T00:00:00")]}
      drafts={[time("2025-01-01T02:35:00")]} vi={false} />);
    const slider = screen.getByRole("slider");
    expect(slider).toHaveAttribute("aria-valuetext", "02:35, Published 2, Draft 1");
    fireEvent.keyDown(slider, { key: "Home" });
    expect(slider).toHaveAttribute("aria-valuetext", "00:00, Published 0, Draft 0");
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(slider).toHaveAttribute("aria-valuetext", "01:00, Published 1, Draft 0");
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(slider).toHaveAttribute("aria-valuetext", "02:00, Published 2, Draft 0");
    fireEvent.keyDown(slider, { key: "End" });
    expect(slider).toHaveAttribute("aria-valuetext", "02:35, Published 2, Draft 1");
  });

  it("includes leap day and keeps counts at local midnight in the next month", () => {
    const range = { from: "2024-01-01", to: "2024-12-31" };
    render(<ScenarioActivityChart range={range} published={[time("2024-02-29T23:59:59.999")]}
      drafts={[time("2024-03-01T00:00:00")]} vi={false} />);
    const slider = screen.getByRole("slider");
    expect(slider).toHaveAttribute("aria-valuemax", "12");
    fireEvent.keyDown(slider, { key: "Home" });
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(slider).toHaveAttribute("aria-valuetext", "Feb, Published 1, Draft 0");
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(slider).toHaveAttribute("aria-valuetext", "Mar, Published 1, Draft 1");
  });

  it("supports an empty week in Vietnamese without drawing fake points", () => {
    render(<ScenarioActivityChart range={{ from: "2025-01-01", to: "2025-01-07" }} published={[]} drafts={[]} vi />);
    const slider = screen.getByRole("slider");
    expect(slider).toHaveAttribute("aria-valuemax", "7");
    expect(slider.getAttribute("aria-valuetext")).toContain("Đã xuất bản 0, Bản nháp 0");
    expect(slider.querySelector("path")).toBeNull();
    fireEvent.pointerMove(slider, { clientX: 0 });
    expect(slider).toHaveAttribute("aria-valuenow", "0");
    fireEvent.pointerLeave(slider);
    expect(slider).toHaveAttribute("aria-valuenow", "7");
  });
});
