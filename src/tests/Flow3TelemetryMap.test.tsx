import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TelemetryMap } from "../components/Flow3TelemetryMap";
import { LocaleContext } from "../localeContext";
import { signalForEgo } from "../services/flow3Signals";
import type { Frame } from "../services/flow3Telemetry";
import { scenarioSignals } from "../services/scenarioSignals";

// Town05, SCN-00554. The closest pole (#2402) controls another approach.
const ego = { x: -54.55, y: -13.137, z: 0.13, yaw: 89.6 };
const red: Frame = { t: 3.2, ego, speed: 48, light: "red" };
function scene(live: boolean, frame = red) {
  return <LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}>
    <TelemetryMap name="Town05_Opt" data={{ frames: [frame], events: [] }} index={0}
      live={live} phase="ready" retry={vi.fn()} />
  </LocaleContext.Provider>;
}
function drag(svg: HTMLElement) {
  fireEvent.pointerDown(svg, { button: 0, pointerId: 1, clientX: 88, clientY: 152 });
  fireEvent.pointerMove(svg, { pointerId: 1, clientX: 128, clientY: 132 });
  fireEvent.pointerUp(svg, { pointerId: 1 });
}

describe("CARLA 2D map", () => {
  it("associates legacy light observations only with the controlled approach", () => {
    const signals = scenarioSignals("Town05");
    expect(signalForEgo(ego, signals)?.id).toBe("2403");
    for (const change of [{ yaw: -90 }, { z: 5 }, { y: -45 }, { yaw: undefined }])
      expect(signalForEgo({ ...ego, ...change }, signals)).toBeUndefined();
    const { container, rerender } = render(scene(false));
    const pole = () => container.querySelector('[data-light="2403"]');
    expect(pole()).toHaveAttribute("data-color", "red");
    expect(pole()?.querySelectorAll("line")).toHaveLength(2);
    expect(container.querySelector('[data-light="2402"]')).toHaveAttribute("data-color", "unknown");
    rerender(scene(false, { ...red, t: 3.25, light: "none" }));
    expect(pole()).toHaveAttribute("data-color", "unknown");
    expect(pole()?.querySelector("line")).toBeNull();
  });

  it("uses each recorded signal's OpenDRIVE ID and state for both live and replay", () => {
    const frame: Frame = { ...red, signalId: "2403", light: "none",
      signals: { "2403": "yellow", "2402": "off", "2401": "red", "2404": "green" } };
    const { container, rerender } = render(scene(true, frame));
    for (const [id, color] of Object.entries(frame.signals!))
      expect(container.querySelector(`[data-light="${id}"]`)).toHaveAttribute("data-color", color);
    expect(container.querySelector('[data-light="2403"] line')).not.toBeNull();
    rerender(scene(false, { ...frame, signals: { "2403": "green" } }));
    expect(container.querySelector('[data-light="2403"]')).toHaveAttribute("data-color", "green");
    expect(container.querySelector('[data-light="2404"]')).toHaveAttribute("data-color", "unknown");
  });

  it("keeps the live view locked and lets the page scroll", () => {
    const { container } = render(scene(true));
    const svg = screen.getByRole("img");
    const image = container.querySelector("image")!;
    const initial = image.outerHTML;
    expect(screen.queryByRole("button")).toBeNull();
    expect(fireEvent.wheel(svg, { deltaY: -80, cancelable: true })).toBe(true);
    fireEvent.wheel(svg, { deltaY: 80, ctrlKey: true });
    drag(svg);
    expect(image.outerHTML).toBe(initial);
  });

  it("enables plain wheel zoom anchored under the cursor, drag and recenter after the run", () => {
    const { container, rerender } = render(scene(true));
    rerender(scene(false));
    const svg = screen.getByRole("img");
    vi.spyOn(svg.parentElement!, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 20, 520, 320));
    const image = container.querySelector("image")!;
    const initial = image.outerHTML;
    const n = (key: string) => Number(image.getAttribute(key));
    const width = n("width");
    const fraction = (360 - n("x")) / width;
    expect(fireEvent.wheel(svg, { clientX: 370, clientY: 100, deltaY: -80, cancelable: true })).toBe(false);
    expect(n("width")).toBeGreaterThan(width);
    expect((360 - n("x")) / n("width")).toBeCloseTo(fraction, 8);
    const x = n("x"), y = n("y");
    drag(svg);
    expect(n("x")).toBeCloseTo(x + 40);
    expect(n("y")).toBeCloseTo(y - 20);
    fireEvent.click(screen.getByRole("button", { name: "Follow Ego" }));
    expect(image.outerHTML).toBe(initial);
  });
});
