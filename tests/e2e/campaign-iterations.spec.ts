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
  await form.getByLabel('Campaign name', { exact: true }).fill(name);
  await form.getByRole('checkbox', { name: /Rain crossing/ }).check();
  await form.getByRole('checkbox', { name: /Highway braking/ }).check();
  await expect(form.locator('.ops-selection-row')).toHaveText([/Rain crossing/, /Highway braking/]);
  const iterations = form.getByLabel('Repetitions', { exact: true });
  const baseSeed = form.getByLabel('Seed (optional)', { exact: true });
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
  await expect(page.locator('.ops-version-chips > span')).toHaveText([/Highway braking/, /Rain crossing/]);

  await campaignRow(page, name).getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(iterations).toHaveValue('3');
  await expect(baseSeed).toHaveValue('100');
  await expect(form.getByRole('combobox', { name: 'Strategy', exact: true })).toHaveCount(0);
  await expect(form.locator('.ops-selection-row')).toHaveText([/Highway braking/, /Rain crossing/]);
  await form.getByLabel('Description', { exact: true }).fill('Retain the saved ranking');
  const edit = page.waitForRequest(request => request.method() === 'PATCH' && new URL(request.url()).pathname === createdPath);
  await saveCampaign.click();
  expect((await edit).postDataJSON()).not.toHaveProperty('strategy');
  await expect(form).toHaveCount(0);
  expect(backend.campaigns.get(ids.created)?.strategy).toBe('random_baseline');

  const start = page.waitForRequest(request => request.method() === 'POST' && new URL(request.url()).pathname === `${createdPath}/start`);
  await campaignRow(page, name).getByRole('button', { name: 'Start', exact: true }).click();
  expect((await start).postData()).toBeNull();
  await expectRankedRunRows(page);
  expect(backend.campaigns.get(ids.created)).toMatchObject({ runCount: 6, iterations: 3, baseSeed: 100, scenarioVersionIds: [highway, rain] });

  await page.reload();
  await page.getByRole('button', { name: 'Open development workspace', exact: true }).click();
  await openSection(page, 'Campaigns');
  await campaignRow(page, name).getByRole('button', { name: 'Runs', exact: true }).click();
  const runRows = await expectRankedRunRows(page);
  const thirdHighwayRun = backend.runs(backend.campaigns.get(ids.created)!).find(run => run.scenarioVersionId === highway && run.iteration === 3)!;
  await runRows.nth(2).getByRole('button', { name: 'Inspect', exact: true }).click();
  await expect(resultPanel(page)).toContainText(thirdHighwayRun.id);
});

test('saving a seed, omitting it, and explicitly clearing it persist across campaign edits', async ({ workspace: page, backend }) => {
  await openSection(page, 'Campaigns');
  const edit = campaignRow(page).getByRole('button', { name: 'Edit', exact: true });
  const form = page.getByRole('form', { name: 'Campaign builder' });
  const seed = form.getByLabel('Seed (optional)', { exact: true });
  const save = async () => {
    const request = page.waitForRequest(value => value.method() === 'PATCH' && new URL(value.url()).pathname === campaignPath);
    await form.getByRole('button', { name: 'Save campaign', exact: true }).click();
    const input = (await request).postDataJSON();
    await expect(form).toHaveCount(0);
    return input;
  };

  await edit.click();
  await seed.fill('42');
  expect(await save()).toMatchObject({ baseSeed: 42 });
  expect(backend.campaigns.get(ids.campaign)?.baseSeed).toBe(42);

  await edit.click();
  await expect(seed).toHaveValue('42');
  await form.getByLabel('Description', { exact: true }).fill('Keep the saved seed');
  expect(await save()).not.toHaveProperty('baseSeed');
  expect(backend.campaigns.get(ids.campaign)?.baseSeed).toBe(42);

  await edit.click();
  await expect(seed).toHaveValue('42');
  await seed.clear();
  expect(await save()).toMatchObject({ baseSeed: null });
  expect(backend.campaigns.get(ids.campaign)?.baseSeed).toBeNull();

  await page.reload();
  await page.getByRole('button', { name: 'Open development workspace', exact: true }).click();
  await openSection(page, 'Campaigns');
  await edit.click();
  await expect(seed).toHaveValue('');
  await form.getByRole('button', { name: 'Cancel', exact: true }).click();
  await campaignRow(page).getByRole('button', { name: 'Start', exact: true }).click();
  const queue = page.locator('section.ops-panel').filter({ has: page.getByRole('heading', { name: 'Scenario runs', exact: true }) });
  await expect(queue.getByRole('cell', { name: 'Scenario seed', exact: true })).toHaveCount(2);
  expect(backend.runs(backend.campaigns.get(ids.campaign)!).map(run => run.seed)).toEqual([null, null]);
});

test('backend validation displays iteration and seed errors and preserves the form on retry', async ({ workspace: page, backend }) => {
  await openSection(page, 'Campaigns');
  await campaignRow(page).getByRole('button', { name: 'Edit', exact: true }).click();
  const form = page.getByRole('form', { name: 'Campaign builder' });
  const iterations = form.getByLabel('Repetitions', { exact: true });
  const baseSeed = form.getByLabel('Seed (optional)', { exact: true });
  const save = form.getByRole('button', { name: 'Save campaign', exact: true });
  await iterations.fill('3');
  await baseSeed.fill('100');
  backend.failNext('PATCH', campaignPath, 400, 'Campaign execution configuration failed validation.', {
    iterations: ['Requested iterations are unavailable.'],
    baseSeed: ['Base seed exceeds the allowed seed budget.'],
  });
  await save.click();
  await expect(form.getByRole('alert')).toContainText('Campaign execution configuration failed validation.');
  await expect(form.getByRole('alert')).toContainText('iterations: Requested iterations are unavailable.');
  await expect(form.getByRole('alert')).toContainText('baseSeed: Base seed exceeds the allowed seed budget.');
  await expect(iterations).toHaveValue('3');
  await expect(baseSeed).toHaveValue('100');
  await expect(page.getByRole('status').filter({ hasText: 'Campaign saved to the backend.' })).toHaveCount(0);
  await save.click();
  await expect(form).toHaveCount(0);
  expect(backend.campaigns.get(ids.campaign)).toMatchObject({ iterations: 3, baseSeed: 100 });
});
