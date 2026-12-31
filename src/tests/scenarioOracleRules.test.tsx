import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { TeamScenarioOracleRules } from "../components/TeamScenarioOracleRules";
import { LocaleContext } from "../localeContext";
import type { OracleConfig } from "../services/teamOperations";

const oracle: OracleConfig = {
  id: "oracle-7", version: 7, name: "Oracle v7", description: null,
  speedingToleranceKmh: 5, speedingMinDurationS: 2, ttcThresholdS: 5, routeGoalToleranceM: 15,
  freezingMaxStillS: 20, disabledChecks: ["collision", "red_light", "ttc"], createdAt: "",
};

it("shows five Oracle rules with badges and thresholds, without TTC or checkboxes", () => {
  render(<LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}>
    <TeamScenarioOracleRules oracle={oracle} />
  </LocaleContext.Provider>);

  expect(screen.getAllByRole("listitem")).toHaveLength(5);
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(screen.getByText("Collision").closest("li")).toHaveTextContent("Disabled");
  expect(screen.getByText("Lane invasion").closest("li")).toHaveTextContent("Enabled");
  expect(screen.getByText("Traffic-light violation").closest("li")).toHaveTextContent("Disabled");
  expect(screen.queryByText("5 s")).toBeNull();
  expect(screen.queryByText("TTC")).toBeNull();
  expect(screen.getByText("15 m")).toBeInTheDocument();
  expect(screen.getByText("20 s")).toBeInTheDocument();
  expect(screen.getByTitle(/red light .*stopped vehicle or pedestrian .*15 m ahead/)).toHaveTextContent("Vehicle freezing");
});

it("promotes the most recent violation while retaining earlier hits and ignoring disabled rules", () => {
  render(<LocaleContext.Provider value={{ locale: "vi", setLocale: vi.fn() }}>
    <TeamScenarioOracleRules oracle={oracle} violations={[
      { kind: "collision", at: 0, actorId: "npc" },
      { kind: "freezing", at: 23.15, actorId: "ego", stillFor: 20.05 },
      { kind: "route_incomplete", at: 30, actorId: "ego" },
    ]} />
  </LocaleContext.Provider>);
  const rows = screen.getAllByRole("listitem");
  expect(rows[0]).toHaveTextContent("Chưa hoàn thành tuyếnVi phạm · 30,00 giây");
  expect(rows[1]).toHaveTextContent("Xe đứng yên quá lâuVi phạm · 23,15 giây");
  expect(rows[2]).toHaveTextContent("Va chạmTắt");
  expect(rows[2]).toHaveAttribute("data-violation", "false");
});

it("renders time thresholds in Vietnamese while preserving the metre unit", () => {
  render(<LocaleContext.Provider value={{ locale: "vi", setLocale: vi.fn() }}>
    <TeamScenarioOracleRules oracle={oracle} />
  </LocaleContext.Provider>);

  expect(screen.queryByText("5 giây")).toBeNull();
  expect(screen.getByText("20 giây")).toBeInTheDocument();
  expect(screen.getByTitle(/chờ đèn đỏ .*đứng yên .*15 m phía trước/)).toHaveTextContent("Xe đứng yên quá lâu");
  expect(screen.getByText("15 m")).toBeInTheDocument();
});
