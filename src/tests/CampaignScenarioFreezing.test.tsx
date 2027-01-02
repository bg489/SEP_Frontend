import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ReadyScenarioPreview } from "../components/CampaignScenarioPreview";
import { Flow3Preview } from "../components/Flow3Preview";
import { LocaleContext } from "../localeContext";
import { previewSummary } from "../services/flow3Preview";
import type { TeamApiClient, TeamObject } from "../services/teamContracts";
import type { OracleConfig } from "../services/teamOperations";
import { fastQueueApproach, slowQueueApproach, townFiveSpawnPoints } from "./townFiveQueue";

const oracle: OracleConfig = {
  id: "road", name: "Oracle v2", version: 2, description: null, createdAt: "",
  speedingToleranceKmh: 5, speedingMinDurationS: 2, disabledChecks: [],
  ttcThresholdS: 1.5, freezingMaxStillS: 20, routeGoalToleranceM: 15,
};

function townFive(savedBrake: boolean): TeamApiClient {
  return campaignClient(savedBrake ? {
    ...slowQueueApproach, extensions: { canvasPlayback: { speeds: [{ id: "ego", at: 1, speed: 0 }] } },
  } : slowQueueApproach);
}

function campaignClient(resolvedContent: TeamObject): TeamApiClient {
  const request = async (path: string) => {
    if (path === "/api/v1/scenario-versions/published/execution-package")
      return { scenarioVersionId: "published", runnable: true, resolvedContent };
    if (path === "/api/v1/oracle-configs") return [oracle];
    if (path === "/api/v1/reference/maps/Town05") return { mapName: "Town05", spawnPoints: townFiveSpawnPoints };
    throw new Error(path);
  };
  return { request: request as TeamApiClient["request"], download: vi.fn() };
}

it("Campaign Management warns about TTC and then hits the stopped queue at 95 km/h", async () => {
  const client = campaignClient(fastQueueApproach);
  render(<LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}>
    <ReadyScenarioPreview client={client} versionId="published" name="Fast approach" map="Town 5" onBack={vi.fn()} />
  </LocaleContext.Provider>);
  const slider = await screen.findByRole<HTMLInputElement>("slider", { name: "Preview time" });
  await waitFor(() => expect(slider).toBeEnabled());
  fireEvent.change(slider, { target: { value: "5" } });
  expect(screen.getByRole("alert")).toHaveTextContent("Press Play to see the predicted collision");
  fireEvent.click(screen.getByRole("button", { name: "Play" }));
  fireEvent.change(slider, { target: { value: "6" } });
  expect(screen.getByRole("alert")).toHaveTextContent("Possible collision");
  // The recorded Town 5 run hit the first NPC at 2.15 s.
  expect(Math.abs(slider.valueAsNumber - 2.15)).toBeLessThan(0.25);
});

it("Run Campaign keeps a high-speed collision distinct from freezing in estimates and synced playback", async () => {
  const client = campaignClient(fastQueueApproach);
  const checks = { ...oracle, freezingMaxStillS: 3 };
  const summary = await previewSummary(client, "published", checks);
  expect(summary.risks).toEqual(["ttc", "collision"]);
  const onDuration = vi.fn();
  const viewAt = (time: number) => <LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}>
    <Flow3Preview client={client} versionId="published" oracle={checks} comparison={{ time, onDuration }} />
  </LocaleContext.Provider>;
  const { container, rerender } = render(viewAt(5));
  const row = (key: string) => container.querySelector(`.f3p-rules [data-check="${key}"]`);
  await waitFor(() => expect(row("collision")).toHaveTextContent("Risk"));
  expect(row("freezing")).toHaveTextContent("Clear");
  rerender(viewAt(1));
  expect(row("collision")).toHaveTextContent("Clear");
  const noTtc = await previewSummary(client, "published", { ...checks, disabledChecks: ["ttc"] });
  expect(noTtc.risks).toEqual(["collision"]);
  const disabled = await previewSummary(client, "published", { ...oracle, disabledChecks: ["collision", "ttc"] });
  expect(disabled.risks).toEqual([]);
});

it.each([true, false])("Campaign Management stops at freezing in Town 5 (saved brake %s)", async savedBrake => {
  const client = townFive(savedBrake);
  render(<LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}>
    <ReadyScenarioPreview client={client} versionId="published" name="Demo-Vehicle Freezing" map="Town 5" onBack={vi.fn()} />
  </LocaleContext.Provider>);

  const slider = await screen.findByRole<HTMLInputElement>("slider", { name: "Preview time" });
  await waitFor(() => expect(slider).toBeEnabled());
  const ego = screen.getByRole("button", { name: /^Speed · Ego/ });
  const seek = (value: number) => fireEvent.change(slider, { target: { value: String(value) } });
  seek(4.47);
  if (savedBrake) {
    expect(ego).toHaveAttribute("data-speed", "0.00");
    expect(Number(ego.getAttribute("data-distance"))).toBeCloseTo(18.25, 1);
  }
  expect(screen.queryByRole("alert")).toBeNull();
  seek(23.4);
  expect(ego).toHaveAttribute("data-speed", "0.00");
  expect(screen.queryByRole("alert")).toBeNull();
  seek(30);
  if (savedBrake) expect(slider.valueAsNumber).toBe(23.45);
  else expect(slider.valueAsNumber).toBeCloseTo(26.5, 0);
  expect(screen.getByRole("alert")).toHaveTextContent("Vehicle freezing · 20.05 s");
  seek(0.5);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(ego).toHaveAttribute("data-speed", "30.00");
});

it.each([true, false])("Run Campaign predictions and synced playback agree in Town 5 (saved brake %s)", async savedBrake => {
  const client = townFive(savedBrake);
  const summary = await previewSummary(client, "published", oracle);
  expect(summary.risks).toContain("freezing");
  expect(summary.risks).not.toContain("collision");
  const onDuration = vi.fn();
  const viewAt = (time: number) => <LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}>
    <Flow3Preview client={client} versionId="published" oracle={oracle} comparison={{ time, onDuration }} />
  </LocaleContext.Provider>;
  const { container, rerender } = render(viewAt(5.97));
  const row = (key: string) => container.querySelector(`.f3p-rules [data-check="${key}"]`);
  await waitFor(() => expect(row("collision")).toHaveTextContent("Clear"));
  rerender(viewAt(10));
  expect(row("freezing")).toHaveTextContent("Counting");
  expect(container.querySelector(".f3p-readings")).toHaveTextContent("0.0 km/h");
  rerender(viewAt(30));
  expect(row("freezing")).toHaveTextContent("Risk");
  expect(row("collision")).toHaveTextContent("Clear");
  rerender(viewAt(0));
  expect(row("freezing")).toHaveTextContent("Clear");
  const disabled = await previewSummary(client, "published", { ...oracle, disabledChecks: ["freezing", "ttc"] });
  // A saved early brake stops far from the queue. At timeout it still
  // misses the goal. Waiting right behind a scripted NPC is only a warning.
  expect(disabled.risks).toEqual(savedBrake ? ["route_incomplete"] : []);
  const bothOff = await previewSummary(client, "published", {
    ...oracle, disabledChecks: ["freezing", "ttc", "route_incomplete"],
  });
  expect(bothOff.risks).toEqual([]);
});

it("keeps the package metadata without scoring anything while the pinned Oracle is missing", async () => {
  const client = campaignClient(fastQueueApproach);
  expect(await previewSummary(client, "published")).toMatchObject({ objects: 4, timeoutSeconds: 16 });
  expect((await previewSummary(client, "published")).risks).toBeUndefined();
  const pinned = await previewSummary(client, "published", { ...oracle, isActive: false });
  expect(pinned.risks).toContain("collision");
});
