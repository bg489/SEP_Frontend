import type { Page } from '@playwright/test';
import { campaigns, created, executionPackage, expect, ids, rank, test } from './flow2.fixtures';

test.use({ devRole: 'TEST_ENGINEER' });

const action = (page: Page, name: string) => page.getByRole('main').getByRole('button', { name, exact: true });
const confirm = (page: Page, name: string) => page.getByRole('alertdialog').getByRole('button', { name, exact: true });

async function selectThree(page: Page) {
  await action(page, 'Create campaign').click();
  const picker = page.getByRole('dialog');
  await picker.getByLabel('Campaign name').fill('City traffic');
  await picker.getByLabel('Description').fill('Morning checks');
  for (const name of ['Rain crossing', 'Highway braking', 'Library scenario 1']) {
    await picker.getByRole('checkbox', { name, exact: true }).check();
  }
  return picker;
}

test('Test Engineer sees only Flow 2 campaigns, never the sample or legacy workspace', async ({ workspace: page, backend }) => {
  const sidebar = page.locator('aside.sidebar');
  await expect(sidebar.locator('.nav-item')).toHaveText(['Campaign Management', 'Run Campaign', 'Test Result', 'Prioritization Effectiveness Report']);
  await expect(sidebar.locator('.project-switch, .nav-group label, .worker-mini')).toHaveCount(0);
  await expect(sidebar.locator('.sidebar-profile')).toContainText('Test Engineer');
  await expect.poll(() => backend.requests.some(req => req.method() === 'GET' && req.url().endsWith(campaigns))).toBe(true);
  await expect(action(page, 'Create campaign')).toBeEnabled();
  await expect(page.getByText(/No campaigns yet/)).toBeVisible();
  await expect(page.getByRole('main')).not.toContainText(/Sample data|Urban traffic|Safety regression|Completed campaign/);
  await expect(page.getByRole('group', { name: 'Analysis steps' })).toHaveCount(0);
  expect(backend.requests.some(req => req.method() !== 'GET')).toBe(false);
});

test('uses the API ranking rounds, saves the order before publish and starts only after worker readiness', async ({ workspace: page, backend }) => {
  const main = page.getByRole('main');
  const steps = main.getByRole('group', { name: 'Analysis steps' });
  const button = (name: string) => action(page, name);
  const calls = (url: string) => backend.requests.filter(req => req.url().endsWith(url) && req.method() !== 'GET');
  const [a, b, c, d] = backend.ready().map(row => row.scenarioVersionId);
  const picker = await selectThree(page);
  await picker.getByRole('button', { name: 'Next page' }).click();
  await picker.getByRole('checkbox', { name: 'Library scenario 2', exact: true }).check();
  await picker.getByRole('button', { name: 'Create (4)' }).click();
  await expect(picker).toHaveCount(0);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  const vectors = main.getByRole('table', { name: 'Scenario vectors' });
  await expect(vectors.locator('tbody tr')).toHaveCount(4);
  await expect(vectors.locator('thead th.cm-oracle-off')).toContainText('Light overrides');
  await expect(vectors.locator('tbody td.cm-oracle-off')).toHaveText(['0', '0', '0', '0']);
  await expect(vectors.locator('.cm-violations td:last-child s')).toHaveText('Freezing');
  await expect(vectors.locator('tbody td:last-child.cm-oracle-off')).toHaveCount(0);
  const oracle = main.getByRole('region', { name: 'Oracle', exact: true });
  await expect(oracle.locator('dd')).toHaveText(['Urban safety', '2']);
  const rules = oracle.getByRole('list', { name: 'Oracle rules' });
  await expect(rules.getByRole('listitem')).toHaveCount(5);
  await expect(rules.getByRole('listitem').filter({ hasText: 'Traffic-light violation' })).toContainText('Disabled');
  await expect(rules).not.toContainText('TTC');
  await main.getByLabel('Campaign status').selectOption('draft');
  await expect(vectors.locator('tbody tr').first().locator('td')).toHaveText(['30', '0', '2', '0', '0']);
  expect(calls(campaigns)[0].postDataJSON()).toMatchObject({
    strategy: 'flow2_v1', name: 'City traffic', description: 'Morning checks', scenarioVersionIds: [a, b, c, d],
  });
  expect(calls(rank)[0].postDataJSON()).toMatchObject({ strategy: 'flow2_v1', scenarioVersionIds: [a, b, c, d], oracleConfigId: 'pinned-2' });
  await expect(main).not.toContainText(/wind|wetness|weather/i);
  for (const name of ['Min–max', 'Diversity & risk', 'Prioritization']) {
    await expect(steps.getByRole('button', { name })).toBeDisabled();
  }
  await main.locator('.cm-body').getByRole('button', { name: 'Min–max' }).click();
  await expect(main.locator('.cm-vectors tbody td.cm-oracle-off')).toHaveText(['—', '—', '—', '—']);
  await expect(main.locator('.cm-vectors tfoot td.cm-oracle-off')).toHaveText('—');
  await expect(main.getByRole('table', { name: 'Normalized values' }).locator('tbody td:nth-child(4)'))
    .toHaveText(['0', '0.5', '1', '1']);
  await expect(steps.getByRole('button', { name: 'Diversity & risk' })).toBeDisabled();
  await main.locator('.cm-body').getByRole('button', { name: 'Diversity & risk' }).click();
  await expect(main.getByRole('table', { name: 'Euclidean distance' }).locator('tbody tr').first()).toContainText('1.414');
  await expect(main.getByRole('table', { name: 'Risk by scenario' }).locator('tr').filter({ hasText: 'Library scenario 1' })).toContainText('0.5 *');
  await expect(main.getByText('Start with Highway braking?')).toBeVisible();
  const before = calls(rank).length;
  await button('Calculate again').click();
  await expect.poll(() => calls(rank).length).toBe(before + 1);
  await expect(main.getByText('Start with Highway braking?')).toBeVisible();
  await button('Yes').click();
  await expect(main.getByText('Add Library scenario 1 to the final list?')).toBeVisible();
  await expect(main.getByRole('table', { name: 'Next scenario' })).toContainText('0.7781');
  await button('Yes').click();
  await expect(main.getByText('Add Library scenario 2 and Rain crossing in this order?')).toBeVisible();
  await button('Yes').click();
  const ranked = main.getByRole('list', { name: 'Final list' }).getByRole('listitem');
  await expect(ranked).toHaveText([/Highway braking.*First scenario/, /Library scenario 1.*0\.7781/,
    /Library scenario 2.*0\.7225/, /Rain crossing.*0\.4307/]);
  await button('Publish').click();
  await confirm(page, 'Cancel').click();
  expect(calls(created + '/publish')).toHaveLength(0);
  await button('Publish').click();
  await confirm(page, 'Publish').click();
  await expect(button('Start')).toBeEnabled();
  const order = [b, c, d, a];
  expect(calls(created)).toHaveLength(1);
  expect(calls(created)[0].method()).toBe('PATCH');
  expect(calls(created)[0].postDataJSON()).toMatchObject({ scenarioVersionIds: order });
  expect(calls(created + '/publish')).toHaveLength(1);
  expect(calls(created + '/publish')[0].postDataJSON()).toEqual({ expectedOrder: order, expectedOracleConfigId: 'pinned-2' });
  expect(backend.campaigns.get(ids.created)).toMatchObject({ status: 'Queued', runCount: 0, scenarioVersionIds: order });
  expect(calls(created + '/start')).toHaveLength(0);

  await page.reload();
  await page.getByRole('button', { name: 'Open development workspace' }).click();
  await expect(ranked).toHaveText([/Highway braking/, /Library scenario 1/, /Library scenario 2/, /Rain crossing/]);
  await expect(oracle.locator('dd')).toHaveText(['Urban safety', '2']);
  await expect(button('Publish')).toHaveCount(0);
  let ready = false;
  await page.route('**/api/v1/flow3/worker**', async route => {
    if (route.request().method() === 'POST') ready = true;
    await route.fulfill({ json: { state: ready ? 'Ready' : 'Closed', campaignId: ids.created } });
  });
  await button('Start').click();
  await expect(button('Start Real Testing')).toHaveCount(0);
  await button('Open Worker').click();
  expect(calls(created + '/start')).toHaveLength(0);
  await button('Start Real Testing').click();
  await expect(main.getByText('Running', { exact: true }).first()).toBeVisible();
  expect(calls(created + '/start')).toHaveLength(1);
  expect(backend.campaigns.get(ids.created)).toMatchObject({ status: 'Running', runCount: 4, scenarioVersionIds: order });
});

test('a ranking conflict reloads the draft and requires a new review without starting', async ({ workspace: page, backend }) => {
  const picker = await selectThree(page);
  await picker.getByRole('button', { name: 'Create (3)' }).click();
  const body = page.locator('.cm-body');
  for (const name of ['Min–max', 'Diversity & risk', 'Yes', 'Yes']) {
    await body.getByRole('button', { name, exact: true }).click();
  }
  await action(page, 'Save').click();
  await expect(page.getByText('Draft saved.', { exact: true })).toBeVisible();
  const [a, b, c] = backend.ready().map(row => row.scenarioVersionId);
  expect(backend.campaigns.get(ids.created)?.scenarioVersionIds).toEqual([b, c, a]);
  let published = 0;
  await page.route('**' + created + '/publish', route => {
    published++;
    return route.fulfill({ status: 409, json: { code: 'CAMPAIGN_RANKING_CHANGED', title: 'Rank again.' } });
  });
  await action(page, 'Publish').click();
  await confirm(page, 'Publish').click();
  await expect(page.getByRole('alert')).toContainText('The order changed');
  await expect(page.getByRole('table', { name: 'Scenario vectors' })).toBeVisible();
  await expect(action(page, 'Prioritization')).toBeDisabled();
  await expect(action(page, 'Publish')).toHaveCount(0);
  expect(backend.requests.filter(req => req.url().endsWith(rank))).toHaveLength(2);
  expect(backend.requests.filter(req => req.method() === 'PATCH')).toHaveLength(1);
  expect(backend.campaigns.get(ids.created)?.status).toBe('Draft');
  expect(published).toBe(1);
});

test('retries a ranking failure on the existing draft without inserting a second campaign', async ({ workspace: page, backend }) => {
  const picker = await selectThree(page);
  await page.route('**' + rank, route => route.fulfill({ status: 422, json: { title: 'Scenario is not READY.' } }), { times: 1 });
  await picker.getByRole('button', { name: 'Create (3)' }).click();
  await expect(page.getByRole('alert')).toContainText('Scenario is not READY.');
  await expect(page.getByText('Sample data')).toHaveCount(0);
  await action(page, 'Retry').click();
  await expect(page.getByRole('table', { name: 'Scenario vectors' })).toBeVisible();
  expect(backend.requests.filter(req => req.method() === 'POST' && req.url().endsWith(campaigns))).toHaveLength(1);
});

test('preserves READY version selections across paging, search and read-only execution package preview', async ({ workspace: page, backend }) => {
  const picker = await selectThree(page);
  const submit = picker.locator('button[type=submit]');
  await picker.getByRole('checkbox', { name: 'Rain crossing' }).uncheck();
  await expect(submit).toBeDisabled();
  await picker.getByLabel('Campaign name').press('Enter');
  await expect(picker).toBeVisible();
  expect(backend.campaigns.has(ids.created)).toBe(false);
  await picker.getByRole('button', { name: 'Next page' }).click();
  await picker.getByRole('checkbox', { name: 'Library scenario 2' }).check();
  await picker.getByRole('button', { name: 'Preview Library scenario 2' }).click();
  await expect(picker.getByText('Read-only')).toBeVisible();
  const clock = picker.getByRole('slider', { name: 'Preview time' });
  await expect(clock).toBeEnabled();
  await expect(clock).toHaveAttribute('max', '25');
  await expect(picker.getByRole('button', { name: /Draw route/ })).toHaveCount(0);
  await picker.getByRole('button', { name: 'Play', exact: true }).click();
  await picker.getByRole('button', { name: 'Pause', exact: true }).click();
  await picker.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(picker.getByRole('checkbox', { name: 'Library scenario 2' })).toBeChecked();
  await expect(picker.getByLabel('Campaign name')).toHaveValue('City traffic');
  await picker.getByLabel('Sort scenarios').selectOption('az');
  await expect(picker.getByRole('checkbox').first()).toHaveAccessibleName('Highway braking');
  await picker.getByLabel('Search scenarios').fill('braking');
  await expect(picker.getByRole('checkbox')).toBeChecked();
  await expect(submit).toHaveText('Create (3)');
  await submit.click();
  await expect(page.getByRole('button', { name: /City traffic/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('table', { name: 'Scenario vectors' }).locator('tbody tr'))
    .toHaveText([/Highway braking/, /Library scenario 1/, /Library scenario 2/]);
  const versions = backend.ready().slice(1, 4).map(v => v.scenarioVersionId);
  expect(backend.campaigns.get(ids.created)?.scenarioVersionIds).toEqual(versions);
  expect(backend.requests.some(req => req.url().endsWith(executionPackage(versions[2])))).toBe(true);
  expect(backend.requests.some(req => req.url().includes(campaigns + '/available-scenarios'))).toBe(true);
  expect(backend.requests.some(req => req.url().endsWith('/draft'))).toBe(false);
});

test('the immutable signal and blocked lane packages pause on their predicted risks', async ({ workspace: page }) => {
  await action(page, 'Create campaign').click();
  const picker = page.getByRole('dialog');
  for (const [name, violation] of [['Library scenario 2', 'Traffic-light violation'], ['Library scenario 3', 'Vehicle freezing · 20.05 s']]) {
    await picker.getByLabel('Search scenarios').fill(name);
    await picker.getByRole('button', { name: 'Preview ' + name }).click();
    const slider = picker.getByRole('slider', { name: 'Preview time' });
    await expect(slider).toBeEnabled();
    await slider.press('End');
    await expect(picker.getByRole('alert')).toContainText(violation);
    await expect(picker.getByRole('button', { name: 'Play', exact: true })).toBeEnabled();
    await picker.getByRole('button', { name: 'Back', exact: true }).click();
  }
});

test('Vietnamese layout keeps real campaign vectors and the selector inside a narrow viewport', async ({ workspace: page }) => {
  const draft = await selectThree(page);
  await draft.getByRole('button', { name: 'Create (3)' }).click();
  await expect(page.getByRole('table', { name: 'Scenario vectors' })).toBeVisible();
  await page.setViewportSize({ width: 320, height: 760 });
  await page.getByRole('button', { name: 'Switch to Vietnamese' }).click();
  await expect(page.getByRole('heading', { name: 'Quản lý chiến dịch' })).toBeVisible();
  await expect(page.locator('.cm-vectors th.cm-oracle-off')).toContainText('Oracle đã tắt');
  await expect(page.getByRole('list', { name: 'Quy tắc Oracle' }).getByRole('listitem')).toHaveCount(5);
  await expect(page.locator('aside.sidebar .nav-item')).toHaveText(['Quản lý chiến dịch', 'Chạy chiến dịch', 'Kết quả kiểm thử', 'Báo cáo hiệu quả ưu tiên']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.getByRole('button', { name: 'Tạo chiến dịch' }).click();
  const picker = page.getByRole('dialog');
  await expect(picker).toBeVisible();
  await expect(picker.getByText('Chọn ít nhất 3 kịch bản')).toBeVisible();
  expect(await picker.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
});
