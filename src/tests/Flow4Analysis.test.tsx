import { render as mount, screen, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { LanguageProvider } from "../i18n";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { Flow4Order } from "../components/Flow4Order";
import { Flow4Curve } from "../components/Flow4Curve";
import { demoResults } from "../data/flow4Demo";
import { compareOrders, scoreOrder } from "../services/flow4Reports";

const render = (element: ReactElement) => mount(element, { wrapper: LanguageProvider });

describe("Flow 4 order and curve views", () => {
  it("keeps the score and first detections for all scenarios while paging", async () => {
    const score = scoreOrder(demoResults[1].rows);
    render(<Flow4Order kind="proposed" score={score} />);
    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("row")).toHaveLength(6);
    expect(screen.getByText("#11")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(within(table).getByRole("cell", { name: "6" })).toBeInTheDocument();
    expect(screen.getByText("#11")).toBeInTheDocument();
    expect(screen.getByText(/1 \+ 2 \+ 5 \+ 6 \+ 9 \+ 11/)).toBeInTheDocument();
  });

  it("matches both curves to the same five-run example", () => {
    const item = demoResults[0];
    render(<Flow4Curve {...compareOrders(item, [0, 2, 4, 1, 3].map(i => item.rows[i].id))} />);
    const row = screen.getAllByRole("row")[3];
    expect(row).toHaveTextContent("60%");
    expect(row).toHaveTextContent("2/3 = 66.67%");
    expect(row).toHaveTextContent("3/3 = 100%");
    expect(screen.getByRole("img").querySelectorAll("polyline")).toHaveLength(2);
  });

  it("does not plot a misleading zero curve when all scenarios pass", () => {
    const score = scoreOrder(demoResults[2].rows);
    render(<Flow4Curve proposed={score} random={score} />);
    expect(screen.getByText(/All scenarios passed/)).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });
});
