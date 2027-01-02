import { readFile } from 'node:fs/promises';
import type { Page, Request } from '@playwright/test';
import { campaignPath, expect, listPath, openPath, publish, reviewPath, saveDraft, test } from './flow4.fixtures';

test.use({ devRole: 'TEST_ENGINEER' });

const title = 'Prioritization Effectiveness Report';
const curve = 'Cumulative Detection Curve';
const writes = (requests: Request[]) => requests.filter(r => r.method() !== 'GET').map(r => ({
  method: r.method(), path: new URL(r.url()).pathname, body: r.postDataJSON(),
}));

async function reports(page: Page) {
  const nav = page.locator('.sidebar');
  const main = page.getByRole('main');
  const picker = page.getByRole('dialog');
  const action = (name: string) => main.getByRole('button', { name, exact: true });
  const pick = async (name: string) => {
    await action('Choose Test Result').click();
    await picker.getByRole('button', { name, exact: true }).click();
  };
  await nav.getByRole('button', { name: title }).click();
  await expect(main.getByRole('heading', { name: title })).toBeVisible();
  return { nav, main, picker, action, pick };
}

test('pages, sorts and searches published reports on the server', async ({ workspace: page }) => {
  const archive = Array.from({ length: 8 }, (_, i) => ({
    reportId: '00000000-0000-4000-8000-00000000061' + i, campaignId: '00000000-0000-4000-8000-00000000021' + i,
    campaignCode: 'CMP-0001' + i, campaignName: 'Archive ' + (8 - i), proposedApfd: null, randomApfd: null,
    publishedAt: '2026-10-2' + (8 - i) + 'T08:00:00Z',
  }));
  const queries: URLSearchParams[] = [];
  await page.route(url => url.pathname === listPath, route => {
    const query = new URL(route.request().url()).searchParams;
    queries.push(query);
    const page = Number(query.get('page')), pageSize = Number(query.get('pageSize'));
    const rows = archive.filter(r => r.campaignCode.includes(query.get('search') ?? ''));
    if (query.get('sort') === 'name') rows.reverse();
    return route.fulfill({ json: {
      items: rows.slice((page - 1) * pageSize, page * pageSize), page, pageSize,
      totalCount: rows.length, totalPages: Math.ceil(rows.length / pageSize),
    } });
  });
  const { main, action } = await reports(page);
  const rows = main.locator('tbody tr');
  await expect(rows).toHaveCount(6);
  await expect(rows.first()).toContainText('Archive 8');
  await action('Next page').click();
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('Archive 2');
  await main.getByRole('combobox').selectOption('az');
  await expect(rows).toHaveCount(6);
  await expect(rows.first()).toContainText('Archive 1');
  await main.getByRole('searchbox').fill(' CMP-00010 ');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('Archive 8');
  await expect(rows.getByText('N/A')).toHaveCount(2);
  expect(Object.fromEntries(queries.at(-1)!)).toEqual({ search: 'CMP-00010', sort: 'name', page: '1', pageSize: '6' });
});

test('fits the report picker and the Vietnamese review on a phone', async ({ workspace: page, snapshot }) => {
  publish(snapshot);
  await page.setViewportSize({ width: 320, height: 760 });
  const { nav, main, picker, action } = await reports(page);
  await page.getByRole('button', { name: 'Switch to Vietnamese' }).click();
  await expect(main.getByRole('heading', { name: 'Báo cáo hiệu quả ưu tiên' })).toBeVisible();
  expect(await nav.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  await action('Chọn kết quả kiểm thử').click();
  await expect(picker.getByText(snapshot.campaignName)).toBeVisible();
  await expect(picker.getByRole('button', { name: 'Xem báo cáo' })).toBeVisible();
  expect(await picker.locator('.f3-table').evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 390, height: 844 });
  await action('Xem lại').click();
  await expect(action('Xuất PDF')).toBeVisible();
  await expect(main.getByRole('table')).toHaveCount(3);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test('previews the selected Flow 3 result without writing a report', async ({ workspace: page, backend, snapshot }) => {
  const { nav, main, picker, action } = await reports(page);
  await expect(main.getByText('No published reports yet.')).toBeVisible();
  await action('Choose Test Result').click();
  await expect(picker.getByText(snapshot.campaignName)).toBeVisible();
  await expect(picker.getByText('Safety regression')).toHaveCount(0);
  await picker.getByRole('combobox').selectOption('az');
  await picker.getByRole('searchbox').fill('Urban');
  const preview = picker.getByRole('button', { name: 'Preview' });
  await preview.click();
  await expect(nav.getByRole('button', { name: 'Test Result', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(main.getByRole('heading', { name: snapshot.campaignName })).toBeVisible();
  await main.getByRole('searchbox').fill('Rain');
  await expect(main.locator('tbody tr')).toHaveCount(1);
  await expect(main.locator('tbody tr')).toContainText('Lane invasion');
  await expect(main.getByRole('slider', { name: 'Comparison time' })).toBeEnabled();
  await expect(main.locator('.f3t-map image')).toBeVisible();
  await action('Back to Choose Test Result').click();
  await expect(picker.getByRole('button', { name: 'Create Report' })).toBeEnabled();
  expect(backend.requests.some(r => r.method() === 'GET' && r.url().endsWith(campaignPath + '/runs'))).toBe(true);
  expect(writes(backend.requests)).toEqual([]);
});

test('saves and resumes the server order, publishes it, then reviews and exports the published report',
  async ({ workspace: page, backend, snapshot }) => {
  await page.setViewportSize({ width: 1512, height: 970 });
  const { nav, main, action, pick } = await reports(page);
  const { sourceVersion, seed, random } = snapshot.report;
  const viewed = { sourceVersion, seed, randomRunIds: random.runIds };
  await pick('Create Report');
  await expect(main.getByText('75%', { exact: true })).toBeVisible();
  await expect(main.locator('tbody tr').first()).toContainText('Rain crossing');
  await action('Random Order').click();
  await expect(main.getByText('25%', { exact: true })).toBeVisible();
  await expect(main.locator('tbody tr').first()).toContainText('Highway braking');
  const order = await main.getByRole('table').innerText();
  await action('Save').click();
  await expect(main.getByRole('status')).toContainText('Step saved.');
  await action(curve).click();
  await expect(main.getByRole('img', { name: curve })).toBeVisible();
  await action('Close').click();
  await nav.getByRole('button', { name: 'Campaign Management' }).click();
  await reports(page);
  await pick('Continue');
  await expect(main.getByRole('heading', { name: 'APFD Random Order' })).toBeVisible();
  expect(await main.getByRole('table').innerText()).toBe(order);
  await action('Back').click();
  await action('Random Order').click();
  await action(curve).click();
  await action('Publish Report').click();
  await expect(page.getByText('Report published.', { exact: true })).toBeVisible();
  const row = main.getByRole('row').filter({ hasText: snapshot.campaignName });
  await expect(row).toContainText('75%');
  await expect(row).toContainText('25%');
  await row.getByRole('button', { name: 'Review' }).click();
  await expect(main.getByRole('table')).toHaveCount(3);
  expect(backend.requests.some(r => r.method() === 'GET' && r.url().endsWith(reviewPath))).toBe(true);
  expect(await main.getByRole('table', { name: 'Random Order' }).innerText()).toBe(order);
  await expect(action('Save')).toHaveCount(0);
  await expect(action('Publish Report')).toHaveCount(0);
  const [download] = await Promise.all([page.waitForEvent('download'), action('Export to PDF').click()]);
  expect(download.suggestedFilename()).toBe('APFD-' + snapshot.campaignCode + '.pdf');
  const file = await readFile(await download.path());
  expect(file.subarray(0, 5).toString()).toBe('%PDF-');
  expect(file.toString('latin1').match(/\/Type\s*\/Page\b/g)).toHaveLength(2);
  expect(writes(backend.requests)).toEqual([
    { method: 'PUT', path: openPath + '/draft', body: { ...viewed, revision: null, step: 'random' } },
    { method: 'POST', path: openPath + '/publish', body: { ...viewed, revision: 1 } },
  ]);
});

test('reloads the latest saved step and revision after a 409', async ({ workspace: page, backend, snapshot }) => {
  saveDraft(snapshot, 'random');
  const { main, action, pick } = await reports(page);
  await pick('Continue');
  await expect(main.getByRole('heading', { name: 'APFD Random Order' })).toBeVisible();
  saveDraft(snapshot, 'curve'); // A second session saved this report.
  await action('Save').click();
  await expect(main.getByRole('alert')).toContainText('Reload before continuing.');
  await expect(action('Save')).toBeDisabled();
  await action('Reload report').click();
  await expect(main.getByRole('img', { name: curve })).toBeVisible();
  await action('Save').click();
  await expect(main.getByRole('status')).toContainText('Step saved.');
  expect(writes(backend.requests).map(({ body }) => [body.revision, body.step])).toEqual([[1, 'random'], [2, 'curve']]);
});

test('lets another engineer inspect a draft without saving or publishing', async ({ workspace: page, backend, snapshot }) => {
  saveDraft(snapshot, 'random');
  snapshot.createdBy = '00000000-0000-4000-8000-000000000901';
  const { main, action, pick } = await reports(page);
  await pick('Continue');
  await expect(main.getByText(/Read-only draft/)).toBeVisible();
  await expect(action('Save')).toBeDisabled();
  await action(curve).click();
  await expect(action('Publish Report')).toBeDisabled();
  expect(writes(backend.requests)).toEqual([]);
});

test('leaves unsaved steps untouched and handles an all-PASS report', async ({ workspace: page, backend, snapshot }) => {
  const report = snapshot.report;
  Object.assign(report.rows[0], { verdict: 'PASS', realViolation: null, detectedAtS: null });
  for (const score of [report.proposed, report.random]) {
    score.apfd = null;
    score.firstDetections = [];
    score.curve = score.curve.map(point => ({ ...point, faultsFound: 0, fraction: 0 }));
  }
  const { main, action, pick } = await reports(page);
  await pick('Create Report');
  await action('Random Order').click();
  await action('Close').click();
  await pick('Create Report');
  await expect(main.getByRole('heading', { name: 'APFD Proposed Order' })).toBeVisible();
  await expect(main.getByText('N/A', { exact: true })).toBeVisible();
  await action('Random Order').click();
  await action(curve).click();
  await expect(main.getByText(/All valid runs passed/)).toBeVisible();
  await expect(main).not.toContainText('NaN');
  expect(writes(backend.requests)).toEqual([]);
});

test('prevents creating a blocked report and still allows preview', async ({ workspace: page, snapshot }) => {
  const report = snapshot.report;
  report.blockedReason = 'Campaign has no run with a PASS or FAIL result from its pinned Oracle config.';
  report.errorRunIds = [report.rows[0].runId];
  report.missingRunIds = [report.rows[1].runId];
  report.rows = [];
  for (const score of [report.proposed, report.random]) {
    Object.assign(score, { runIds: [], firstDetections: [], apfd: null, curve: [] });
  }
  const { picker, action } = await reports(page);
  await action('Choose Test Result').click();
  await expect(picker).toContainText(report.blockedReason);
  await expect(picker.getByRole('button', { name: 'Create Report' })).toBeDisabled();
  await expect(picker.getByRole('button', { name: 'Preview' })).toBeEnabled();
});
