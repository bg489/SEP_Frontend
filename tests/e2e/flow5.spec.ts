import { expect, test } from './fixtures';
import type { AdminOracle } from '../../src/services/teamAdministration';

test.use({ devRole: 'ADMIN' });

const endpoint = '/api/v1/admin/oracle-configs';
const versions: AdminOracle[] = ['Basic', 'Highway', 'Roundabouts', 'Intersections', 'Urban driving'].map((name, index) => ({
  name, version: index + 1, id: 'config-' + index, createdAt: '2026-12-2' + index + 'T08:00:00Z',
  description: null, isActive: index === 4, disabledChecks: index === 3 ? ['lane_invasion', 'speeding'] : index === 4 ? ['ttc'] : [],
  ttcThresholdS: 1.8, routeGoalToleranceM: 8, freezingMaxStillS: 15, speedingToleranceKmh: 4, speedingMinDurationS: 3,
}));

test('Admin sees two tabs and reviews five read-only rules with live version history', async ({ workspace: page }) => {
  await expect(page.locator('.sidebar .nav-item:visible')).toHaveCount(2);
  await expect(page.getByRole('heading', { name: 'User management', exact: true })).toBeVisible();
  await page.route('**' + endpoint, route => route.fulfill({ json: versions }));
  await page.getByRole('button', { name: 'Oracle Management' }).click();
  const rows = page.locator('.f5-versions tbody tr');
  await expect(rows.first()).toContainText('Urban driving');
  await expect(rows.first()).toContainText('5 / 5');
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(rows.last()).toContainText('Basic');
  await page.getByRole('combobox', { name: 'Sort' }).selectOption('oldest');
  await expect(rows.first()).toContainText('Basic');
  await page.getByRole('searchbox').fill('v4');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('4 / 5');
  await rows.getByRole('button', { name: 'Review' }).click();
  const dialog = page.getByRole('dialog', { name: 'Oracle Review' });
  await expect(dialog.getByRole('heading', { name: 'Intersections' })).toBeVisible();
  await expect(dialog.locator('.f5-rule')).toHaveCount(5);
  await expect(dialog.locator('input,select,textarea,[role="switch"]')).toHaveCount(0);
  await expect(dialog.getByRole('button')).toHaveCount(1);
  await expect(dialog.locator('.f5-rule').filter({ hasText: 'Lane Invasion' })).toContainText('Disabled');
  await expect(dialog).not.toContainText(/TTC|time to collision|speeding|sync_missed|synchronization/i);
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

test('Activate disables hidden TTC with Collision and retries only activation on failure', async ({ workspace: page }) => {
  let list = versions;
  let creates = 0;
  let activations = 0;
  await page.route('**' + endpoint + '**', async route => {
    const request = route.request();
    if (request.method() === 'GET') return route.fulfill({ json: list });
    expect(request.method()).toBe('POST');
    if (request.url().endsWith(endpoint)) {
      creates++;
      const body = request.postDataJSON();
      expect(body).toEqual({
        name: 'Town 5', description: null, ttcThresholdS: 1.5, freezingMaxStillS: 20, routeGoalToleranceM: 12.5,
        speedingToleranceKmh: 4, speedingMinDurationS: 3, disabledChecks: ['collision', 'lane_invasion', 'ttc', 'speeding', 'sync_missed'],
      });
      const created = { ...body, id: 'new-id', version: 9, isActive: false, createdAt: '2026-12-31T10:00:00Z' };
      list = [...list, created];
      return route.fulfill({ json: created });
    }
    expect(request.url()).toContain(endpoint + '/new-id/activate');
    if (++activations === 1) return route.fulfill({ status: 503, json: { title: 'Unavailable' } });
    list = list.map(v => ({ ...v, isActive: v.id === 'new-id' }));
    return route.fulfill({ json: { activeOracleConfigId: 'new-id' } });
  });
  await page.getByRole('button', { name: 'Oracle Management' }).click();
  await page.getByRole('button', { name: 'New Oracle', exact: true }).click();
  const form = page.getByRole('form', { name: 'Create new Oracle' });
  await expect(form.getByRole('switch')).toHaveCount(5);
  await expect(form).toContainText('5 / 5 enabled');
  await expect(form).not.toContainText(/TTC|time to collision|speeding|sync_missed|synchronization/i);
  await expect(form.getByRole('spinbutton')).toHaveCount(2);
  await expect(form.getByRole('spinbutton', { name: 'Vehicle Freezing (s)' })).toHaveValue('20');
  const goal = form.getByRole('spinbutton', { name: 'Route Incompletion (m)' });
  await expect(goal).toHaveValue('15');
  const submit = form.getByRole('button', { name: 'Activate', exact: true });
  await submit.click();
  await expect(form.getByRole('alert')).toContainText('Enter an Oracle name');
  await form.getByRole('textbox').fill(' Town 5 ');
  await goal.fill('0');
  await submit.click();
  await expect(goal).toBeFocused();
  expect(creates).toBe(0);
  await goal.fill('12.5');
  await form.getByRole('switch', { name: 'Collision', exact: true }).click();
  await form.getByRole('switch', { name: 'Lane Invasion' }).click();
  await expect(form).toContainText('3 / 5 enabled');
  await submit.click();
  await expect(form.getByRole('alert')).toContainText('v9');
  await expect(form.getByRole('textbox')).toBeDisabled();
  await form.getByRole('button', { name: 'Retry activation' }).click();
  const row = page.getByRole('row').filter({ hasText: 'Town 5' });
  await expect(row).toContainText('Active');
  await expect(row).toContainText('3 / 5');
  await expect(page.getByRole('row').filter({ hasText: 'Urban driving' })).toContainText('Inactive');
  await expect(form.getByRole('textbox')).toHaveValue('');
  expect(creates).toBe(1);
  expect(activations).toBe(2);
});

for (const [reason, changes] of [
  ['sync_missed enabled', { disabledChecks: ['speeding'] }],
  ['TTC disabled', { disabledChecks: ['speeding', 'sync_missed', 'ttc'] }],
  ['a changed TTC threshold', { ttcThresholdS: 2 }],
] as const) {
  test('never activates a creation response with ' + reason, async ({ workspace: page }) => {
    await page.route('**' + endpoint, route => {
      if (route.request().method() === 'GET') return route.fulfill({ json: versions });
      return route.fulfill({ json: { ...route.request().postDataJSON(), id: 'mismatch', version: 7,
        isActive: false, ...changes } });
    });
    await page.getByRole('button', { name: 'Oracle Management' }).click();
    const form = page.getByRole('form');
    await form.getByRole('textbox').fill('New rules');
    await form.getByRole('button', { name: 'Activate' }).click();
    await expect(form.getByRole('alert')).toContainText('Activation was skipped');
  });
}

test('Vietnamese controls and review fit a phone screen', async ({ workspace: page }) => {
  await page.setViewportSize({ width: 390, height: 850 });
  await page.route('**' + endpoint, route => route.fulfill({ json: versions }));
  await page.getByRole('button', { name: 'Oracle Management' }).click();
  await page.getByRole('button', { name: 'Switch to Vietnamese' }).click();
  await expect(page.getByRole('heading', { name: 'Quản lý Oracle', exact: true })).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Lấn làn' })).toBeVisible();
  await expect(page.getByRole('switch')).toHaveCount(5);
  await expect(page.getByRole('form')).not.toContainText(/TTC|thời gian đến va chạm/i);
  await expect(page.locator('.sidebar .nav-item:visible')).toHaveCount(2);
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
  await page.getByRole('button', { name: 'Xem lại' }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).not.toContainText(/TTC|thời gian đến va chạm/i);
  expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
});
