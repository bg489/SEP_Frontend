import { test, expect } from './fixtures';

for (const role of ['SCENARIO_ENGINEER', 'TEST_ENGINEER', 'TEST_REVIEWER', 'ADMIN'] as const) {
  test.describe(`FE-UI-003 ${role}`, () => {
    test.use({ devRole: role });
    test('role navigation exposes administration only to Admin and signs out', async ({ workspace: page }) => {
      const accounts = page.locator('aside').getByRole('button', { name: 'User management', exact: true });
      const oracle = page.locator('aside').getByRole('button', { name: 'Oracle Management', exact: true });
      if (role === 'ADMIN') await expect(oracle).toBeVisible(); else await expect(oracle).toHaveCount(0);
      if (role === 'ADMIN') await expect(accounts).toBeVisible(); else await expect(accounts).toHaveCount(0);
      await page.getByRole('button', { name: 'Sign out', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Open development workspace', exact: true })).toBeVisible();
      await expect(page.locator('aside')).toHaveCount(0);
    });
  });
}

test.describe('FE-UI-029 persistent account administration', () => {
  test.use({ devRole: 'ADMIN' });
  test('Admin changes a role and blocks an account, then reloads server data', async ({ workspace: page }) => {
    const account = { id: '00000000-0000-4000-8000-000000000999', displayName: 'Browser account', email: 'browser@example.invalid', role: 'SCENARIO_ENGINEER', isActive: true };
    const mutations: unknown[] = [];
    await page.route('**/api/v1/admin/users**', async route => {
      if (route.request().method() === 'PATCH') { const patch = route.request().postDataJSON(); mutations.push(patch); Object.assign(account, patch); return route.fulfill({ json: account }); }
      return route.fulfill({ json: { items: [account], page: 1, pageSize: 25, totalCount: 1, totalPages: 1 } });
    });
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    const selector = page.getByRole('combobox', { name: 'Role for browser@example.invalid' }); await selector.selectOption('TEST_REVIEWER');
    await expect(page.getByRole('status').filter({ hasText: 'Role saved.' })).toBeVisible();
    await page.getByRole('button', { name: 'Block account', exact: true }).click();
    await expect(page.getByText('Blocked', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Refresh', exact: true }).click(); await expect(selector).toHaveValue('TEST_REVIEWER');
    await expect(page.getByRole('button', { name: 'Unblock account', exact: true })).toBeVisible();
    expect(mutations).toEqual([{ role: 'TEST_REVIEWER' }, { isActive: false }]);
  });
  test('a failed Admin API shows its error without fake accounts', async ({ workspace: page }) => {
    await page.route('**/api/v1/admin/users**', route => route.fulfill({ status: 503, json: { title: 'Account service unavailable' } }));
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('Account service unavailable');
    await expect(page.getByRole('button', { name: 'Block account', exact: true })).toHaveCount(0);
  });
});

test.describe('BA06 worker connection tests', () => {
  test.use({ devRole: 'ADMIN', legacyAdmin: true });
  test('an Admin sees the test timeout and run ID without changing the worker heartbeat', async ({ workspace: page }) => {
    const workerId = '00000000-0000-4000-8000-000000000994';
    const runId = '00000000-0000-4000-8000-000000000995';
    const worker = { id: workerId, name: 'Fixture worker', host: '127.0.0.1', rpcPort: 2000, activeRuns: 1,
      capacity: 1, availableCapacity: 0, health: 'Healthy', quality: 'Low', maps: ['Town01'],
      carlaVersion: '0.9.16', enabled: true, lastHeartbeatAt: '2026-12-07T11:50:00Z', lastError: null };
    const pending = { id: '00000000-0000-4000-8000-000000000996', workerId, status: 'pending', currentRunId: runId,
      timeoutSeconds: 10, requestedAt: '2026-12-07T12:00:00Z', finishedAt: null, reason: null, version: null, map: null };
    let requested = false;
    let pendingReads = 0;
    await page.route('**/api/v1/workers', route => route.fulfill({ json: [worker] }));
    await page.route(`**/api/v1/workers/${workerId}/connection-tests`, route => {
      expect(route.request().method()).toBe('POST');
      expect(route.request().postDataJSON()).toEqual({});
      requested = true;
      return route.fulfill({ json: pending });
    });
    await page.route(`**/api/v1/workers/${workerId}/connection-tests/latest`, route => {
      if (!requested) return route.fulfill({ status: 404, json: { detail: 'No connection test has been requested.' } });
      if (pendingReads++ === 0) return route.fulfill({ json: pending });
      return route.fulfill({ json: { ...pending, status: 'timed_out', finishedAt: '2026-12-07T12:00:10Z',
        reason: 'Worker did not report a result before the timeout.' } });
    });

    await page.locator('aside').getByRole('button', { name: 'Simulation nodes', exact: true }).click();
    const panel = page.getByRole('region', { name: 'Worker connection test' });
    await panel.getByRole('combobox', { name: 'Worker to test' }).selectOption(workerId);
    await panel.getByRole('button', { name: 'Test connection', exact: true }).click();
    await expect(panel.getByRole('status')).toHaveText('Waiting for worker');
    await expect(panel.getByText(runId, { exact: true })).toBeVisible();
    await expect(panel.getByRole('status')).toHaveText('Test timed out');
    await expect(panel.getByText('Worker did not report a result before the timeout.')).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Heartbeat' })).toBeVisible();
    await expect(page.getByText('Healthy', { exact: true })).toBeVisible();
    expect(requested).toBe(true);
  });
});
