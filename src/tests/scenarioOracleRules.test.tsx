import { render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { TeamScenarioOracleRules } from "../components/TeamScenarioOracleRules";
import { LocaleContext } from "../localeContext";
import type { OracleConfig } from "../services/teamOperations";

const oracle: OracleConfig = {
  id: "oracle-7", version: 7, name: "Oracle v7", description: null,
  speedingToleranceKmh: 5, speedingMinDurationS: 2, ttcThresholdS: 5, routeGoalToleranceM: 15,
  freezingMaxStillS: 20, disabledChecks: ["collision", "red_light", "ttc"], createdAt: "",
};

it("shows all six Oracle rules with actual toggle states and distinct threshold units", () => {
  render(<LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}>
    <TeamScenarioOracleRules oracle={oracle} />
  </LocaleContext.Provider>);

  expect(screen.getAllByRole("listitem")).toHaveLength(6);
  expect(screen.getByRole("checkbox", { name: "Collision" })).not.toBeChecked();
  expect(screen.getByRole("checkbox", { name: "Lane invasion" })).toBeChecked();
  expect(screen.getByRole("checkbox", { name: "Traffic-light violation" })).not.toBeChecked();
  expect(screen.getByRole("checkbox", { name: "Collision" })).toBeDisabled();
  expect(screen.getByText("5 s")).toBeInTheDocument();
  expect(screen.getByText("15 m")).toBeInTheDocument();
  expect(screen.getByText("20 s")).toBeInTheDocument();
  expect(screen.getByTitle(/red light .*stopped vehicle or pedestrian .*15 m ahead/)).toHaveTextContent("Vehicle freezing");
  const ttcRow = screen.getAllByRole("listitem").find(row => within(row).queryByText("TTC", { exact: true }));
  expect(ttcRow).toHaveTextContent("Disabled");
});

it("renders time thresholds in Vietnamese while preserving the metre unit", () => {
  render(<LocaleContext.Provider value={{ locale: "vi", setLocale: vi.fn() }}>
    <TeamScenarioOracleRules oracle={oracle} />
  </LocaleContext.Provider>);

  expect(screen.getByText("5 giây")).toBeInTheDocument();
  expect(screen.getByText("20 giây")).toBeInTheDocument();
  expect(screen.getByTitle(/chờ đèn đỏ .*đứng yên .*15 m phía trước/)).toHaveTextContent("Xe đứng yên quá lâu");
  expect(screen.getByText("15 m")).toBeInTheDocument();
});
