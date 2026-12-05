import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { TeamSimilarityWorkspace } from "../components/TeamSimilarityWorkspace";
import { LocaleContext } from "../localeContext";
import type { TeamApiClient, TeamReadyVersion } from "../services/teamContracts";
import type { SimilarityResult } from "../services/teamSimilarity";

const uuid = (number: number) => `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
const versions: TeamReadyVersion[] = ["A", "B", "C"].map((name, index) => ({
  scenarioVersionId: uuid(index + 1),
  scenarioId: uuid(index + 10),
  scenarioCode: `SCN-${name}`,
  scenarioName: `Scenario ${name}`,
  category: "following",
  versionNumber: 1,
  isLatestReady: true,
  contentHash: `hash-${name}`,
  mapName: "Town01",
  weatherPreset: "ClearNoon",
  eventTypes: [],
  eventCount: 0,
  actorCount: 1,
  npcVehicleCount: 0,
  pedestrianCount: 0,
  speedLimitKmh: 30,
  egoBlueprint: "vehicle.tesla.model3",
  publishedAt: "2026-11-19T00:00:00Z",
}));

function comparison(id: number, other: TeamReadyVersion, similarity: number): SimilarityResult {
  return {
    id: uuid(id),
    method: "gower",
    createdAt: "2026-11-20T00:00:00Z",
    featureNames: [],
    note: "Comparison fixture",
    clusters: [],
    pairs: [{
      leftVersionId: versions[0].scenarioVersionId,
      rightVersionId: other.scenarioVersionId,
      distance: 1 - similarity,
      similarity,
    }],
  };
}

const resultAB = comparison(100, versions[1], 0.8);
const resultAC = comparison(101, versions[2], 0.4);

function mount(lookup?: (id: string) => SimilarityResult | Promise<SimilarityResult>) {
  const request = vi.fn(async (path: string, init?: RequestInit): Promise<unknown> => {
    if (path.startsWith("/api/v1/scenario-versions/ready?")) {
      return { items: versions, page: 1, pageSize: 100, totalCount: versions.length, totalPages: 1 };
    }
    if (path === "/api/v1/prioritization/compare" && init?.method === "POST") {
      const { scenarioVersionIds } = JSON.parse(String(init.body)) as { scenarioVersionIds: string[] };
      return scenarioVersionIds.includes(versions[2].scenarioVersionId) ? resultAC : resultAB;
    }
    if (path.startsWith("/api/v1/prioritization/compare/") && lookup) {
      return lookup(path.split("/").at(-1)!);
    }
    throw new Error(`Unexpected request: ${path}`);
  });
  const client: TeamApiClient = { request: request as TeamApiClient["request"], download: vi.fn() };
  render(<LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}>
    <TeamSimilarityWorkspace client={client} />
  </LocaleContext.Provider>);
  return request;
}

const checkbox = (name: string) => screen.getByRole("checkbox", { name: `SCN-${name} Scenario ${name} v1` });
const compare = () => screen.getByRole("button", { name: "Compare and save" });
const load = () => screen.getByRole("button", { name: "Load saved result" });

async function selectABAndCompare(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("checkbox", { name: "SCN-A Scenario A v1" }));
  await user.click(checkbox("B"));
  await user.click(compare());
  expect(await screen.findByText("80.0%")).toBeVisible();
}

describe("Scenario similarity results", () => {
  it("hides 80% for A–B when switching to A–C and shows 40% after comparing again", async () => {
    const user = userEvent.setup();
    const request = mount();
    await selectABAndCompare(user);

    await user.click(checkbox("B"));
    await user.click(checkbox("C"));
    expect(screen.queryByText("80.0%")).not.toBeInTheDocument();
    expect(screen.queryByText("40.0%")).not.toBeInTheDocument();

    await user.click(compare());
    expect(await screen.findByText("40.0%")).toBeVisible();
    expect(screen.queryByText("80.0%")).not.toBeInTheDocument();
    const requestedPairs = request.mock.calls
      .filter(([path, init]) => path === "/api/v1/prioritization/compare" && init?.method === "POST")
      .map(([, init]) => JSON.parse(String(init?.body)).scenarioVersionIds);
    expect(requestedPairs).toEqual([
      [versions[0].scenarioVersionId, versions[1].scenarioVersionId],
      [versions[0].scenarioVersionId, versions[2].scenarioVersionId],
    ]);
  });

  it.each([
    ["Method", "dtw"],
    ["Grouping distance threshold", "0.5"],
  ])("hides the result when %s changes", async (label, value) => {
    const user = userEvent.setup();
    mount();
    await selectABAndCompare(user);
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
    expect(screen.queryByText("80.0%")).not.toBeInTheDocument();
  });

  it("ignores a delayed saved result after editing its ID and still loads the replacement", async () => {
    let resolveOld!: (result: SimilarityResult) => void;
    const oldLookup = new Promise<SimilarityResult>(resolve => { resolveOld = resolve; });
    const user = userEvent.setup();
    const request = mount(id => id === resultAB.id ? oldLookup : resultAC);
    await screen.findByRole("checkbox", { name: "SCN-A Scenario A v1" });

    const idInput = screen.getByLabelText("Saved comparison ID");
    fireEvent.change(idInput, { target: { value: resultAB.id } });
    await user.click(load());
    expect(request.mock.calls.some(([path]) => path.endsWith(resultAB.id))).toBe(true);

    fireEvent.change(idInput, { target: { value: resultAC.id } });
    await act(async () => { resolveOld(resultAB); await oldLookup; });
    expect(idInput).toHaveValue(resultAC.id);
    expect(screen.queryByText("80.0%")).not.toBeInTheDocument();

    await waitFor(() => expect(load()).toBeEnabled());
    await user.click(load());
    expect(await screen.findByText("40.0%")).toBeVisible();
    expect(screen.queryByText("80.0%")).not.toBeInTheDocument();
  });
});
