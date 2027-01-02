import { render as mount, screen, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { LanguageProvider } from "../i18n";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { Flow4Order } from "../components/Flow4Order";
import { Flow4Curve } from "../components/Flow4Curve";
import type { OrderScore } from "../services/flow4Reports";

const render = (element: ReactElement) => mount(element, { wrapper: LanguageProvider });

function score(positions: number[], curve: number[], apfd: number | null): OrderScore {
  const types = ["collision", "lane_invasion", "freezing", "red_light", "speeding", "route_incomplete"];
  return {
    rows: curve.map((_, i) => ({ id: String(i), name: `Run ${i + 1}`, objects: 1, map: "Town 5",
      violation: types[positions.indexOf(i + 1)] ?? null })),
    first: positions.map((position, i) => ({ position, violation: types[i] })),
    curve, apfd,
  };
}

describe("Flow 4 order and curve views", () => {
  it("keeps the score and first detections for all scenarios while paging", async () => {
    const proposed = score([1, 2, 5, 6, 9, 11], [1, 2, 2, 2, 3, 4, 4, 4, 5, 5, 6], 0.5303);
    render(<Flow4Order kind="proposed" score={proposed} />);
    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("row")).toHaveLength(6);
    expect(screen.getByText("#11")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(within(table).getByRole("cell", { name: "6" })).toBeInTheDocument();
    expect(screen.getByText("#11")).toBeInTheDocument();
    expect(screen.getByText(/1 \+ 2 \+ 5 \+ 6 \+ 9 \+ 11/)).toBeInTheDocument();
  });

  it("matches both curves to the same five-run example", () => {
    render(<Flow4Curve proposed={score([1, 3, 5], [1, 1, 2, 2, 3], 0.5)}
      random={score([1, 2, 3], [1, 2, 3, 3, 3], 0.7)} />);
    const row = screen.getAllByRole("row")[3];
    expect(row).toHaveTextContent("60%");
    expect(row).toHaveTextContent("2/3 = 66.67%");
    expect(row).toHaveTextContent("3/3 = 100%");
    expect(screen.getByRole("img").querySelectorAll("polyline")).toHaveLength(2);
  });

  it("does not plot a misleading zero curve when all scenarios pass", () => {
    const allPass = score([], [0, 0, 0], null);
    render(<Flow4Curve proposed={allPass} random={allPass} />);
    expect(screen.getByText(/All valid runs passed/)).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });
});
