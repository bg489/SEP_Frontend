import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { CampaignScenarioPreview } from "../components/CampaignScenarioPreview";
import { LocaleContext } from "../localeContext";
import { demoScenarios } from "../services/campaignDemo";
import { createDemoScene } from "../services/campaignScene";

it.each(demoScenarios)("plays $name on the bundled Town $town roads without editing or API calls", async scenario => {
  const onBack = vi.fn();
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const { container } = render(<LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}>
    <CampaignScenarioPreview scenario={scenario} onBack={onBack} />
  </LocaleContext.Provider>);

  const seek = await screen.findByRole("slider", { name: "Preview time" });
  expect(seek).toBeEnabled();
  const map = screen.getByLabelText(`Town ${scenario.town}`);
  expect(map.querySelector("image")?.getAttribute("href")).toContain("/scenario-assets/map/Town");
  expect(map.querySelector("polyline")?.getAttribute("points")?.split(" ").length).toBeGreaterThan(10);
  expect(screen.queryByRole("button", { name: /Draw route/ })).toBeNull();
  const markers = container.querySelectorAll(".rc-marker");
  // Cross traffic and opposing traffic remain visible even when they don't
  // count towards the peak number of NPCs sharing the ego lane.
  expect(markers).toHaveLength(1 + createDemoScene(scenario).actors.length);
  if (scenario.id === "A") expect(screen.getByText(/1\/3 NPC vehicles/)).toBeVisible();
  if (scenario.id === "E") expect(screen.getByText(/0\/2 NPC vehicles/)).toBeVisible();
  markers.forEach(marker => {
    expect(marker).toBeDisabled();
    expect(marker.querySelector(".rc-live-speed")).toHaveTextContent(/\d+ km\/h/);
  });
  fireEvent.click(screen.getByRole("button", { name: "Play" }));
  fireEvent.click(screen.getByRole("button", { name: "Pause" }));
  fireEvent.change(seek, { target: { value: "1" } });
  markers.forEach(marker => expect(marker).toHaveTextContent(Math.round(Number(marker.getAttribute("data-speed"))) + " km/h"));
  expect(Number(markers[0].getAttribute("data-distance"))).toBeGreaterThan(0);
  if (scenario.id === "B") {
    fireEvent.change(seek, { target: { value: seek.getAttribute("max") } });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  }
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(onBack).toHaveBeenCalledOnce();
  expect(fetch).not.toHaveBeenCalled();
});

it("shows the traffic light change in a Vietnamese preview", async () => {
  render(<LocaleContext.Provider value={{ locale: "vi", setLocale: vi.fn() }}>
    <CampaignScenarioPreview scenario={demoScenarios.find(s => s.id === "C")!} onBack={vi.fn()} />
  </LocaleContext.Provider>);
  const seek = await screen.findByRole("slider", { name: "Thời gian xem trước" });
  expect(screen.getByRole("button", { name: "Quay lại" })).toBeVisible();
  const light = screen.getByRole("group", { name: /Đèn giao thông/ });
  expect(light).toHaveAttribute("data-color", "green");
  fireEvent.change(seek, { target: { value: "4" } });
  expect(light).toHaveAttribute("data-color", "red");
  fireEvent.change(seek, { target: { value: "8" } });
  expect(light).toHaveAttribute("data-color", "green");
});

it("stops the read-only preview at a red light violation and resets on rewind", async () => {
  const { container } = render(<LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}>
    <CampaignScenarioPreview scenario={demoScenarios.find(s => s.id === "G")!} onBack={vi.fn()} />
  </LocaleContext.Provider>);
  const seek = await screen.findByRole<HTMLInputElement>("slider", { name: "Preview time" });
  fireEvent.change(seek, { target: { value: "3" } });
  expect(screen.queryByRole("alert")).toBeNull();
  fireEvent.change(seek, { target: { value: seek.max } });
  expect(screen.getByRole("alert")).toHaveTextContent("Traffic-light violation");
  expect(container.querySelector(".route-canvas")).toHaveAttribute("data-risk", "red_light");
  expect(seek.valueAsNumber).toBeGreaterThan(3);
  expect(seek.valueAsNumber).toBeLessThan(4);
  expect(container.querySelector("[data-stop-line]")).toHaveAttribute("data-stop-line", "2403");
  expect(screen.getByRole("group", { name: "Traffic light 2403" })).toHaveAttribute("data-color", "red");
  fireEvent.click(screen.getByRole("button", { name: "Reset preview" }));
  expect(seek.valueAsNumber).toBe(0);
  expect(screen.queryByRole("alert")).toBeNull();
});

it("holds the configured speed while waiting for a long red without a freezing violation", async () => {
  render(<LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}>
    <CampaignScenarioPreview scenario={demoScenarios.find(s => s.id === "H")!} onBack={vi.fn()} />
  </LocaleContext.Provider>);
  const seek = await screen.findByRole<HTMLInputElement>("slider", { name: "Preview time" });
  const ego = screen.getByRole("button", { name: "Speed · Ego · 30 km/h" });
  fireEvent.change(seek, { target: { value: seek.max } });
  expect(ego).toHaveAttribute("data-speed", "0.00");
  expect(ego).toHaveAccessibleName("Speed · Ego · 30 km/h");
  expect(screen.getByRole("group", { name: "Traffic light 2403" })).toHaveAttribute("data-color", "red");
  expect(screen.queryByRole("alert")).toBeNull();
  fireEvent.change(seek, { target: { value: "0" } });
  expect(ego).toHaveAttribute("data-speed", "30.00");
});
