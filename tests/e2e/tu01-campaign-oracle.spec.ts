import { test, expect } from './fixtures';

test.use({ devRole: 'ADMIN', legacyAdmin: true });

const oracle = {
  id: '00000000-0000-4000-8000-000000000501', version: 2, name: 'City driving',
  description: null, speedingToleranceKmh: 3, speedingMinDurationS: 2,
  freezingMaxStillS: 5, ttcThresholdS: 1.5, routeGoalToleranceM: 3,
  createdAt: '2026-12-05T00:00:00Z',
};

test('TU01 preserves the existing Oracle selection when creating and reopening a campaign', async ({ workspace: page }) => {
  await page.route('**/api/v1/oracle-configs', route => route.fulfill({ json: [oracle] }));
  await page.locator('aside').getByRole('button', { name: 'Campaigns', exact: true }).click();
  await page.getByRole('button', { name: 'Build campaign', exact: true }).click();

  const form = page.getByRole('form', { name: 'Campaign builder' });
  const oracleSelect = form.getByRole('combobox', { name: 'Oracle configuration' });
  await form.getByRole('textbox', { name: 'Campaign name' }).fill('City Oracle campaign');
  await form.getByRole('checkbox', { name: /Rain crossing/ }).check();
  await oracleSelect.selectOption(oracle.id);

  const create = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/api/v1/campaigns'));
  await form.getByRole('button', { name: 'Save campaign', exact: true }).click();
  expect((await create).postDataJSON()).toMatchObject({ oracleConfigId: oracle.id });
  await expect(form).toHaveCount(0);

  const campaign = page.getByRole('row').filter({ hasText: 'City Oracle campaign' });
  await campaign.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(oracleSelect).toHaveValue(oracle.id);
});
