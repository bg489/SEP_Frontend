import type { Page } from '@playwright/test';
import { test, expect, ids, openSection, campaignRow, rankPath, resultPanel } from './operations.fixtures';

test.use({ devRole: 'TEST_ENGINEER' });

const campaignPath = `/api/v1/campaigns/${ids.campaign}`;
const rain = '00000000-0000-4000-8000-000000000102';
const highway = '00000000-0000-4000-8000-000000000103';

async function expectRankedRunRows(page: Page) {
  const runSection = page.locator('section.ops-panel').filter({ has: page.getByRole('heading', { name: 'Scenario runs', exact: true }) });
  const runRows = runSection.getByRole('row').filter({ has: page.getByRole('button', { name: 'Inspect', exact: true }) });
  await expect(runRows).toHaveCount(6);
  const headers = await runSection.getByRole('columnheader').allTextContents();
  const iterationColumn = headers.indexOf('Iteration');
  expect(iterationColumn).toBeGreaterThanOrEqual(0);
  for (const [rank, scenario] of ['Highway braking', 'Rain crossing'].entries()) {
    for (const [offset, seed] of [100, 101, 102].entries()) {
      const row = runRows.nth(rank * 3 + offset);
      await expect(row.getByRole('cell').first()).toContainText(scenario);
      await expect(row.getByRole('cell').nth(iterationColumn)).toHaveText(new RegExp(`^${offset + 1}\\b`));
      await expect(row.getByRole('cell', { name: String(seed), exact: true })).toBeVisible();
      await expect(row).toContainText('Queued');
    }
  }
  return runRows;
}

test('create and rank two READY scenarios, then keep all six queued iterations across reloads', async ({ workspace: page, backend }) => {
  const name = 'Ranked queue regression';
  const createdPath = `/api/v1/campaigns/${ids.created}`;
  await openSection(page, 'Campaigns');
  await page.getByRole('button', { name: 'Build campaign', exact: true }).click();
  const form = page.getByRole('form', { name: 'Campaign builder' });
  const saveCampaign = form.getByRole('button', { name: 'Save campaign', exact: true });
  const search = form.getByLabel('Search', { exact: true });
  await form.getByLabel('Campaign name', { exact: true }).fill(name);
  await expect(form.getByRole('checkbox', { name: /Rain crossing/ })).toBeVisible();
  await search.fill('Draft crossing');
  await expect(form.getByText(/^No READY version matches\./)).toBeVisible();
  await expect(form.getByRole('checkbox', { name: /Draft crossing/ })).toHaveCount(0);
  await expect(saveCampaign).toBeDisabled();
  await search.clear();
  await form.getByRole('checkbox', { name: /Rain crossing/ }).check();
  await form.getByRole('checkbox', { name: /Highway braking/ }).check();
  await expect(form.locator('.ops-selection-row')).toHaveText([/Rain crossing/, /Highway braking/]);
  const iterations = form.getByLabel('Iterations per scenario', { exact: false });
  const baseSeed = form.getByLabel('Base seed', { exact: false });
  await expect(iterations).toHaveValue('1');
  await expect(baseSeed).toHaveValue('');
  await iterations.fill('3');
  await baseSeed.fill('100');
  const create = page.waitForRequest(request => request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/campaigns');
  await saveCampaign.click();
  expect((await create).postDataJSON()).toMatchObject({ name, iterations: 3, baseSeed: 100, scenarioVersionIds: [rain, highway] });
  await expect(form).toHaveCount(0);

  await page.getByRole('button', { name: 'Prioritize this suite', exact: true }).click();
  const rankingCampaign = page.getByRole('combobox', { name: 'Campaign', exact: true });
  await expect(rankingCampaign).toHaveValue(ids.created);
  await page.getByRole('combobox', { name: 'Strategy', exact: true }).selectOption('random_baseline');
  await page.getByLabel('Random seed (32-bit integer)', { exact: true }).fill('731');
  const rank = page.waitForRequest(request => request.method() === 'POST' && new URL(request.url()).pathname === rankPath);
  await page.getByRole('button', { name: 'Calculate ranking', exact: true }).click();
  expect((await rank).postDataJSON()).toMatchObject({ strategy: 'random_baseline', scenarioVersionIds: [rain, highway], params: { seed: 731 } });
  await expect(page.locator('.ops-ranking tbody tr')).toHaveText([/Highway braking/, /Rain crossing/]);
  const saveOrder = page.waitForRequest(request => request.method() === 'PATCH' && new URL(request.url()).pathname === createdPath);
  await page.getByRole('button', { name: 'Save order to campaign', exact: true }).click();
  expect((await saveOrder).postDataJSON()).toEqual({ strategy: 'random_baseline', scenarioVersionIds: [highway, rain] });
  await expect(page.getByRole('status').filter({ hasText: 'Ranked execution order saved to the campaign.' })).toBeVisible();
  expect(backend.campaigns.get(ids.created)).toMatchObject({ name, iterations: 3, baseSeed: 100, scenarioVersionIds: [highway, rain] });

  await page.reload();
  await page.getByRole('button', { name: 'Open development workspace', exact: true }).click();
  await openSection(page, 'Campaigns');
  const openCampaign = campaignRow(page, name).getByRole('button', { name, exact: true });
  await openCampaign.click();
  await page.getByRole('button', { name: 'Prioritize this suite', exact: true }).click();
  await expect(rankingCampaign).toHaveValue(ids.created);
  await expect(page.getByRole('heading', { name: 'Saved execution order', exact: true })).toBeVisible();
  await expect(page.locator('.ops-version-chips > span')).toHaveText([/Highway braking/, /Rain crossing/]);

  await openSection(page, 'Campaigns');
  await campaignRow(page, name).getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(iterations).toHaveValue('3');
  await expect(baseSeed).toHaveValue('100');
  await expect(form.getByRole('combobox', { name: 'Strategy', exact: true })).toHaveValue('random_baseline');
  await expect(form.locator('.ops-selection-row')).toHaveText([/Highway braking/, /Rain crossing/]);
  await form.getByRole('button', { name: 'Cancel', exact: true }).click();

  const start = page.waitForRequest(request => request.method() === 'POST' && new URL(request.url()).pathname === `${createdPath}/start`);
  await campaignRow(page, name).getByRole('button', { name: 'Start', exact: true }).click();
  expect((await start).postData()).toBeNull();
  await expectRankedRunRows(page);
  expect(backend.campaigns.get(ids.created)).toMatchObject({ runCount: 6, iterations: 3, baseSeed: 100, scenarioVersionIds: [highway, rain] });

  await page.reload();
  await page.getByRole('button', { name: 'Open development workspace', exact: true }).click();
  await openSection(page, 'Execution queue');
  await openCampaign.click();
  const runRows = await expectRankedRunRows(page);
  const thirdHighwayRun = backend.runs(backend.campaigns.get(ids.created)!).find(run => run.scenarioVersionId === highway && run.iteration === 3)!;
  await runRows.nth(2).getByRole('button', { name: 'Inspect', exact: true }).click();
  await expect(resultPanel(page)).toContainText(thirdHighwayRun.id);
});

test('an older backend dropping iteration settings shows a warning without claiming success', async ({ workspace: page, backend }) => {
  await openSection(page, 'Campaigns');
  await page.getByRole('button', { name: 'Build campaign', exact: true }).click();
  const form = page.getByRole('form', { name: 'Campaign builder' });
  await form.getByLabel('Campaign name', { exact: true }).fill('Unsupported campaign settings');
  await form.getByRole('checkbox', { name: /Rain crossing/ }).check();
  await form.getByLabel('Iterations per scenario', { exact: false }).fill('3');
  await form.getByLabel('Base seed', { exact: false }).fill('100');
  backend.supportsCampaignIterations = false;
  const save = form.getByRole('button', { name: 'Save campaign', exact: true });
  const warning = form.getByRole('alert').filter({ hasText: 'This backend version does not support campaign iterations or base seed.' });
  await save.click();
  await expect(warning).toBeVisible();
  await expect(form.getByLabel('Iterations per scenario', { exact: false })).toHaveValue('3');
  await expect(form.getByLabel('Base seed', { exact: false })).toHaveValue('100');
  const retry = page.waitForRequest(request => request.method() === 'PATCH' && new URL(request.url()).pathname === `/api/v1/campaigns/${ids.created}`);
  await save.click();
  expect((await retry).postDataJSON()).toMatchObject({ iterations: 3, baseSeed: 100 });
  await expect(warning).toBeVisible();
  expect(backend.requests.filter(request => request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/campaigns')).toHaveLength(1);
  await expect(page.getByRole('status').filter({ hasText: 'Campaign saved to the backend.' })).toHaveCount(0);
});

test('backend validation displays iteration and seed errors and preserves the form on retry', async ({ workspace: page, backend }) => {
  await openSection(page, 'Campaigns');
  await campaignRow(page).getByRole('button', { name: 'Edit', exact: true }).click();
  const form = page.getByRole('form', { name: 'Campaign builder' });
  const baseSeed = form.getByLabel('Base seed', { exact: false });
  const save = form.getByRole('button', { name: 'Save campaign', exact: true });
  await form.getByLabel('Iterations per scenario', { exact: false }).fill('3');
  await baseSeed.fill('2147483647');
  await expect(form.getByText('Base seed + iterations − 1 must not exceed 2147483647.', { exact: true })).toBeVisible();
  await expect(save).toBeDisabled();
  await baseSeed.fill('100');
  backend.failNext('PATCH', campaignPath, 400, 'Campaign execution configuration failed validation.', {
    iterations: ['Requested iterations are unavailable.'],
    baseSeed: ['Base seed exceeds the allowed seed budget.'],
  });
  await save.click();
  await expect(form.getByRole('alert')).toContainText('Campaign execution configuration failed validation.');
  await expect(form.getByRole('alert')).toContainText('iterations: Requested iterations are unavailable.');
  await expect(form.getByRole('alert')).toContainText('baseSeed: Base seed exceeds the allowed seed budget.');
  await expect(form.getByLabel('Iterations per scenario', { exact: false })).toHaveValue('3');
  await expect(baseSeed).toHaveValue('100');
  await expect(page.getByRole('status').filter({ hasText: 'Campaign saved to the backend.' })).toHaveCount(0);
  await save.click();
  await expect(form).toHaveCount(0);
  expect(backend.campaigns.get(ids.campaign)).toMatchObject({ iterations: 3, baseSeed: 100 });
});
