import { expect, ids, test } from './fixtures';

test.use({ timezoneId: 'Asia/Ho_Chi_Minh', viewport: { width: 1400, height: 860 } });

test.beforeEach(async ({ page, backend }) => {
  await page.clock.setFixedTime(new Date('2026-10-28T14:35:00Z'));
  const rows = [...backend.scenarios.values()];
  const saved = backend.drafts.get(ids.draft)!;
  const names = [
    ['Pedestrian crossing', 'A pedestrian crosses the road in heavy rain.'],
    ['Lead vehicle braking', 'The lead vehicle brakes near the intersection.'],
    ['Open road speed limit', 'Follow the posted speed limit on Town04.'],
  ];
  rows.forEach((row, i) => {
    if (row.latestVersion) row.latestVersion.publishedAt = new Date(Date.UTC(2026, 9, 27, 17 + i)).toISOString();
    if (i >= 6) return;
    row.hasDraft = true;
    if (names[i]) [row.name, row.description] = names[i];
    backend.drafts.set(row.id, { ...saved, scenarioId: row.id,
      lastValidationReportId: i < names.length ? backend.validation.id : null,
      updatedAt: new Date(Date.UTC(2026, 9, 28, 10 - i * 3)).toISOString() });
  });
});

test('only two engineer destinations, real counts, local date filtering without writes and publish', async ({ workspace: page, backend }) => {
  await expect(page.locator('aside button')).toHaveText(['Dashboard', 'Scenario Management']);
  await expect(page.locator('aside label, .project-pill, .sidebar-profile, .top-search')).toHaveCount(0);
  await expect(page.locator('.sd-published strong')).toHaveText('13');
  await expect(page.locator('.sd-draft strong')).toHaveText('06');
  await expect(page.locator('.sd-ready li')).toHaveCount(3);
  await expect(page.locator('.sd-ready li').first()).toContainText('A pedestrian crosses');
  const before = backend.requests.length;
  await page.getByRole('button', { name: 'Today', exact: true }).click();
  await page.getByRole('menuitemradio', { name: 'Last month' }).click();
  await expect(page.locator('.sd-published strong')).toHaveText('00');
  await expect(page.locator('.sd-draft strong')).toHaveText('00');
  await expect(page.locator('.sd-ready li')).toHaveCount(0);
  await page.getByRole('button', { name: 'Choose date range' }).click();
  const calendar = page.getByRole('dialog');
  await calendar.getByRole('button', { name: 'Next month' }).click();
  await calendar.getByRole('button', { name: /October 25, 2026/ }).click();
  await calendar.getByRole('button', { name: /October 28, 2026/ }).hover();
  await calendar.getByRole('button', { name: /October 28, 2026/ }).click();
  await expect(page.locator('.sd-draft strong')).toHaveText('06');
  expect(backend.requests.length).toBe(before);
  expect(backend.requests.filter(r => /\/draft\/validate|\/campaigns|\/failures/.test(r.url()))).toHaveLength(0);
  await page.locator('.sd-ready li').first().getByRole('button', { name: 'Publish' }).click();
  await expect(page.locator('.sd-ready li')).toHaveCount(2);
  await expect(page.locator('.sd-published strong')).toHaveText('14');
  await expect(page.locator('.sd-draft strong')).toHaveText('05');
  expect(backend.requests.filter(r => r.method() === 'POST' && r.url().endsWith('/versions'))).toHaveLength(1);
  await page.getByRole('button', { name: 'Scenario Management', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Scenario Management', exact: true })).toBeVisible();
  await page.locator('aside').getByRole('button', { name: 'Dashboard' }).click();
  await expect(page.locator('.sd-draft strong')).toHaveText('05');
});

test('a warning requires confirmation and an edit after validation blocks publication', async ({ workspace: page, backend }) => {
  backend.validation.warnings = [{ tier: 'warning', path: 'route', message: 'Check route length' }];
  await page.locator('.sd-ready li').first().getByRole('button', { name: 'Publish' }).click();
  await expect(page.getByRole('alert')).toContainText('Check route length');
  expect(backend.requests.some(r => r.method() === 'POST' && r.url().endsWith('/versions'))).toBe(false);
  backend.drafts.get(ids.draft)!.rowVersion++;
  await page.getByRole('button', { name: 'Publish anyway' }).click();
  await expect(page.locator('.sd-ready li')).toHaveCount(2);
  expect(backend.requests.some(r => r.method() === 'POST' && r.url().endsWith('/versions'))).toBe(false);
});

test('a load error is recoverable and switching to Test Engineer opens Campaign Management', async ({ workspace: page, backend }) => {
  backend.failNext('GET', '/api/v1/scenarios', 503, 'Temporary failure');
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Could not load');
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.locator('.sd-ready li')).toHaveCount(3);
  await page.getByLabel('Dev role', { exact: true }).selectOption('TEST_ENGINEER');
  await expect(page.locator('.scenario-dashboard')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Campaign Management', exact: true })).toBeVisible();
  await expect(page.locator('aside.sidebar .nav-item')).toHaveText(['Campaign Management', 'Run Campaign', 'Test Result', 'Prioritization Effectiveness Report']);
});

test('Vietnamese mobile dashboard fits the screen and calendar remains accessible', async ({ workspace: page }) => {
  await page.setViewportSize({width: 320, height: 780});
  await page.getByRole('button', { name: 'Switch to Vietnamese', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Sẵn sàng xuất bản' })).toBeVisible();
  await expect(page.locator('aside button')).toHaveText(['Bảng điều khiển', 'Quản lý kịch bản']);
  await page.getByRole('button', { name: 'Chọn khoảng ngày' }).click();
  const bounds = await page.getByRole('dialog').boundingBox();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(320);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
