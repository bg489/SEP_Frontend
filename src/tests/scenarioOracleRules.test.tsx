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
  expect(screen.getByTitle(/even behind another vehicle.*red light.*resets the timer/)).toHaveTextContent("Vehicle freezing");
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

it("promotes the active freezing timer above older hits and hides it when disabled", () => {
  function panel(disabledChecks: string[]) {
    return <LocaleContext.Provider value={{ locale: "vi", setLocale: vi.fn() }}>
      <TeamScenarioOracleRules oracle={{ ...oracle, disabledChecks }}
        violations={[{ kind: "collision", at: 2, actorId: "npc" }]} freezing={{ since: 3.4, seconds: 1.05 }} />
    </LocaleContext.Provider>;
  }
  const { rerender } = render(panel([]));
  const first = screen.getAllByRole("listitem")[0];
  expect(first).toHaveTextContent("Xe đứng yên quá lâuĐang đếm · 1,05 giây");
  expect(first).toHaveAttribute("data-violation", "false");
  expect(screen.getByRole("timer")).toHaveAttribute("aria-live", "off");
  rerender(panel(["freezing"]));
  expect(screen.queryByRole("timer")).toBeNull();
  expect(screen.getAllByRole("listitem")[0]).toHaveTextContent("Va chạmVi phạm · 2,00 giây");
  expect(screen.getByText("Xe đứng yên quá lâu").closest("li")).toHaveTextContent("Tắt");
});

it("renders time thresholds in Vietnamese while preserving the metre unit", () => {
  render(<LocaleContext.Provider value={{ locale: "vi", setLocale: vi.fn() }}>
    <TeamScenarioOracleRules oracle={oracle} />
  </LocaleContext.Provider>);

  expect(screen.queryByText("5 giây")).toBeNull();
  expect(screen.getByText("20 giây")).toBeInTheDocument();
  expect(screen.getByTitle(/kể cả khi bị xe khác chắn đường.*chờ đèn đỏ/)).toHaveTextContent("Xe đứng yên quá lâu");
  expect(screen.getByText("15 m")).toBeInTheDocument();
});
