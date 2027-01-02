import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { Flow3Campaigns } from "../components/Flow3Campaigns";
import type { TeamApiClient } from "../services/teamContracts";
import { LanguageProvider } from "../i18n";

it("does not substitute another campaign when the report's result is no longer available", async () => {
  const request = vi.fn(async (path: string) => path === "/api/v1/campaigns" ? [
    { id: "other", name: "A different campaign", status: "Completed" },
    { id: "selected", name: "Selected campaign", status: "Running" },
  ] : []);
  const back = vi.fn();
  render(<Flow3Campaigns account="engineer" results client={{ request: request as TeamApiClient["request"], download: vi.fn() }}
    reportPreview={{ campaignId: "selected", back }} />, { wrapper: LanguageProvider });
  expect(await screen.findByRole("alert")).toHaveTextContent("no longer available");
  expect(request.mock.calls.some(([url]) => url.endsWith("/runs"))).toBe(false);
  await userEvent.click(screen.getByRole("button", { name: "Back to Choose Test Result" }));
  expect(back).toHaveBeenCalledOnce();
});
