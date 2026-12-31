import { test, expect } from './fixtures';

test.use({ devRole: 'ADMIN', legacyAdmin: true });

test('BA04 saves and reads back an independent Oracle rule version', async ({ workspace: page }) => {
  const originalId = '00000000-0000-4000-8000-000000000421';
  const newId = '00000000-0000-4000-8000-000000000422';
  const original = {
    id: originalId, version: 1, name: 'Original Oracle', description: null, speedingToleranceKmh: 5,
    speedingMinDurationS: 2, freezingMaxStillS: 10, ttcThresholdS: 2, routeGoalToleranceM: 5,
    createdAt: '2026-12-05T00:00:00Z', isActive: true, disabledChecks: [],
  };
  const versions = [original];
  await page.route('**/api/v1/admin/oracle-configs', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: versions });
    expect(route.request().method()).toBe('POST');
    const body = route.request().postDataJSON();
    expect(body.disabledChecks).toEqual(['speeding']);
    expect(body).not.toHaveProperty('enabledChecks');
    const saved = { ...original, ...body, id: newId, version: 2, isActive: false };
    versions.unshift(saved);
    return route.fulfill({ json: saved });
  });

  await page.locator('aside').getByRole('button', { name: 'Test oracles', exact: true }).click();
  const oldRow = page.getByRole('row', { name: /Original Oracle/ });
  const newRow = page.getByRole('row', { name: /City driving profile/ });
  await expect(oldRow).toBeVisible();
  const form = page.getByRole('form', { name: 'Create a new version' });
  await form.getByRole('textbox', { name: 'Configuration name' }).fill('City driving profile');
  await form.getByRole('checkbox', { name: 'Speeding', exact: true }).uncheck();
  await form.getByRole('button', { name: 'Create version', exact: true }).click();
  await expect(newRow).toBeVisible();
  expect(original.disabledChecks).toEqual([]);
  expect(versions).toHaveLength(2);

  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(newRow).toBeVisible();
  const ruleDetails = newRow.getByText('6 rules enabled', { exact: true });
  await expect(ruleDetails).toBeVisible();
  await ruleDetails.click();
  await expect(newRow.getByText('Collision', { exact: true })).toBeVisible();
  await expect(newRow.getByText('Speeding', { exact: true })).toHaveCount(0);
  await expect(oldRow.getByText('Active', { exact: true })).toBeVisible();
});
