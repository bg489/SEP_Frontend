import { test, expect } from "./fixtures";

test.use({ devRole: "ADMIN", legacyAdmin: true });

test("BA10 shows persisted dashboard metrics and recovers from a failed refresh", async ({ workspace: page }) => {
  const summary = {
    from: "2026-11-09T00:00:00Z",
    asOf: "2026-12-09T00:00:00Z",
    verdicts: { pass: 3, fail: 1, error: 0, total: 4 },
    violationsByRule: [{ rule: "collision", count: 2 }],
    workers: [{
      id: "worker-dashboard", name: "Fixture dashboard worker", health: "Healthy", activeRuns: 1,
      capacity: 2, availableCapacity: 1, lastHeartbeatAt: "2026-12-09T00:00:00Z",
    }],
    recentActivity: [{
      id: 1, action: "CREATE_ORACLE_CONFIG", entityType: "ORACLE_CONFIG",
      entityId: "oracle-dashboard", actorId: "admin-fixture", createdAt: "2026-12-09T00:00:00Z",
    }],
  };
  let fail = false;
  await page.route("**/api/v1/admin/settings", route => route.fulfill({
    json: { similarityWarningPercent: 85, similarityBlockPercent: 98, retentionDays: 30, retentionEnabled: false },
  }));
  await page.route("**/api/v1/admin/dashboard", route => fail
    ? route.fulfill({ status: 503, json: { title: "Dashboard is temporarily unavailable" } })
    : route.fulfill({ json: summary }));

  await page.locator("aside").getByRole("button", { name: "Admin dashboard", exact: true }).click();
  const verdicts = page.getByRole("region", { name: "Run verdicts" });
  await expect(verdicts).toContainText("75%");
  await expect(verdicts).toContainText("25%");
  await expect(page.getByRole("region", { name: "Violations by rule" }).getByRole("row").filter({ hasText: "collision" }))
    .toContainText("2");
  await expect(page.getByRole("region", { name: "Worker status" })).toContainText("Fixture dashboard worker");
  await expect(page.getByRole("region", { name: "Recent activity" })).toContainText("CREATE_ORACLE_CONFIG");

  fail = true;
  const refresh = page.getByRole("button", { name: "Refresh", exact: true });
  await refresh.click();
  await expect(page.getByRole("alert")).toContainText("Dashboard is temporarily unavailable");
  await expect(verdicts).toHaveCount(0);
  await expect(page.getByLabel("Retention days")).toHaveValue("30");

  fail = false;
  await refresh.click();
  await expect(verdicts).toContainText("75%");
  await expect(page.getByRole("alert")).toHaveCount(0);
});
