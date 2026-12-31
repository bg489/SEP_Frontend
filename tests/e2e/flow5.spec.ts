import { expect, test } from './fixtures';
import type { AdminOracle } from '../../src/services/teamAdministration';

test.use({ devRole: 'ADMIN' });

const endpoint = '/api/v1/admin/oracle-configs';
const versions: AdminOracle[] = ['Basic', 'Highway', 'Roundabouts', 'Intersections', 'Urban driving'].map((name, index) => ({
  name, version: index + 1, id: 'config-' + index, createdAt: '2026-12-2' + index + 'T08:00:00Z',
  description: null, isActive: index === 4, disabledChecks: index === 3 ? ['lane_invasion', 'speeding'] : [],
  ttcThresholdS: 1.8, routeGoalToleranceM: 8, freezingMaxStillS: 15, speedingToleranceKmh: 4, speedingMinDurationS: 3,
}));

test('Admin sees two tabs and reviews six read-only rules with live version history', async ({ workspace: page }) => {
  await expect(page.locator('.sidebar .nav-item:visible')).toHaveCount(2);
  await expect(page.getByRole('heading', { name: 'User management', exact: true })).toBeVisible();
  await page.route('**' + endpoint, route => route.fulfill({ json: versions }));
  await page.getByRole('button', { name: 'Oracle Management' }).click();
  const rows = page.locator('.f5-versions tbody tr');
  await expect(rows.first()).toContainText('Urban driving');
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(rows.last()).toContainText('Basic');
  await page.getByRole('combobox', { name: 'Sort' }).selectOption('oldest');
  await expect(rows.first()).toContainText('Basic');
  await page.getByRole('searchbox').fill('v4');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('5 / 6');
  await rows.getByRole('button', { name: 'Review' }).click();
  const dialog = page.getByRole('dialog', { name: 'Oracle Review' });
  await expect(dialog.getByRole('heading', { name: 'Intersections' })).toBeVisible();
  await expect(dialog.locator('.f5-rule')).toHaveCount(6);
  await expect(dialog.locator('input,select,textarea,[role="switch"]')).toHaveCount(0);
  await expect(dialog.getByRole('button')).toHaveCount(1);
  await expect(dialog.locator('.f5-rule').filter({ hasText: 'Lane Invasion' })).toContainText('Disabled');
  await expect(dialog).not.toContainText(/speeding|sync_missed|synchronization/i);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test('a failed list request can be retried without substituting example versions', async ({ workspace: page }) => {
  let attempts = 0;
  await page.route('**' + endpoint, route => ++attempts === 1
    ? route.fulfill({ status: 503, json: { title: 'Unavailable' } }) : route.fulfill({ json: [] }));
  await page.getByRole('button', { name: 'Oracle Management' }).click();
  await expect(page.locator('.flow5 [role="alert"]')).toBeVisible();
  await expect(page.locator('.flow5 table')).toHaveCount(0);
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByText('No Oracle versions yet.')).toBeVisible();
});
