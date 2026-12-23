import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { CampaignScenarioPreview } from "../components/CampaignScenarioPreview";
import { LocaleContext } from "../localeContext";
import { demoScenarios } from "../services/campaignDemo";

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
  expect(markers).toHaveLength(1 + scenario.values[1]);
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
