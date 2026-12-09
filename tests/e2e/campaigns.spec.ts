import { test, expect, ids, campaignActionPath } from './operations.fixtures';

test.use({ devRole: 'TEST_ENGINEER' });
test.beforeEach(async ({ workspace: page }) => {
  await page.locator('aside').getByRole('button', { name: 'Campaigns', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Campaign library', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Safety regression', exact: true })).toBeVisible();
});

test('search campaigns by name or status and show an empty search result', async ({ workspace: page }) => {
  const search = page.getByPlaceholder('Search name, code or status…');
  await search.fill('Safety');
  await expect(page.getByRole('button', { name: 'Safety regression', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Completed campaign', exact: true })).toHaveCount(0);
  await search.fill('Completed');
  await expect(page.getByRole('button', { name: 'Completed campaign', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Safety regression', exact: true })).toHaveCount(0);
  await search.fill('missing campaign');
  await expect(page.getByText('No campaign matches your search.')).toBeVisible();
});

test('TU09 hides stale READY results after a 503 and clears the error after a successful filter', async ({ workspace: page, backend }) => {
  await page.getByRole('button', { name: 'Build campaign', exact: true }).click();
  const form = page.getByRole('form', { name: 'Campaign builder' });
  const picker = form.getByRole('group', { name: 'Ready for testing', exact: true });
  const search = picker.getByRole('textbox', { name: 'Search', exact: true });
  const rain = picker.getByRole('checkbox', { name: /Rain crossing/ });
  const highway = picker.getByRole('checkbox', { name: /Highway braking/ });
  const error = 'READY service temporarily unavailable.';

  await search.fill('Rain');
  await expect(rain).toBeVisible();
  await expect(highway).toHaveCount(0);
  await rain.check();

  backend.failNext('GET', '/api/v1/campaigns/available-scenarios', 503, error);
  await search.fill('Highway');
  await expect(form.getByRole('alert')).toContainText(error);
  await expect(rain).toHaveCount(0);
  await expect(highway).toHaveCount(0);
  await expect(picker.getByText(/No READY version matches/)).toHaveCount(0);
  await expect(form.locator('.ops-selection-row')).toContainText('Rain crossing');

  await search.fill('Highway braking');
  await expect(highway).toBeVisible();
  await expect(rain).toHaveCount(0);
  await expect(form.getByRole('alert')).toHaveCount(0);
  await expect(form.locator('.ops-selection-row')).toContainText('Rain crossing');
});

test('build a campaign with ordered READY versions, SUT settings, repetitions and a zero seed', async ({ workspace: page }) => {
  await page.getByRole('button', { name: 'Build campaign', exact: true }).click();
  const form = page.getByRole('form', { name: 'Campaign builder' });
  const save = form.getByRole('button', { name: 'Save campaign', exact: true });
  const repetitions = form.getByLabel('Repetitions', { exact: true });
  const seed = form.getByLabel('Seed (optional)', { exact: true });
  const estimatedRuns = form.getByLabel('Estimated runs', { exact: true });
  await expect(save).toBeDisabled();
  await expect(repetitions).toHaveValue('1');
  await expect(seed).toHaveValue('');
  await expect(estimatedRuns).toHaveText('0');
  await expect(form.getByRole('checkbox', { name: /Draft crossing/ })).toHaveCount(0);
  await form.getByLabel('Campaign name', { exact: true }).fill('  Browser campaign  ');
  await form.getByLabel('Description', { exact: true }).fill('Selected and ordered through the browser');
  await form.getByRole('combobox', { name: 'Strategy', exact: true }).selectOption('random_baseline');
  await form.getByRole('combobox', { name: 'Driving behavior', exact: true }).selectOption('cautious');
  await form.getByLabel('SUT CARLA version', { exact: false }).fill('0.9.16');
  await repetitions.fill('3');
  await seed.fill('0');
  await form.getByRole('checkbox', { name: /Rain crossing/ }).check();
  await expect(estimatedRuns).toHaveText('3');
  await form.getByLabel('Search', { exact: true }).fill('Highway');
  await form.getByRole('checkbox', { name: /Highway braking/ }).check();
  await expect(estimatedRuns).toHaveText('6');
  await expect(form.locator('.ops-selection-row')).toHaveCount(2);
  await form.locator('.ops-selection-row').filter({ hasText: 'Highway braking' }).getByRole('button', { name: 'Move up', exact: true }).click();
  await expect(form.locator('.ops-selection-row').first()).toContainText('Highway braking');
  await form.locator('.ops-selection-row').filter({ hasText: 'Rain crossing' }).getByRole('button', { name: 'Remove scenario', exact: true }).click();
  await expect(estimatedRuns).toHaveText('3');
  await form.getByLabel('Search', { exact: true }).fill('Rain');
  await form.getByRole('checkbox', { name: /Rain crossing/ }).check();
  await expect(estimatedRuns).toHaveText('6');

  const creation = page.waitForRequest(request => request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/campaigns');
  await save.click();
  expect((await creation).postDataJSON()).toEqual({
    name: 'Browser campaign', description: 'Selected and ordered through the browser', strategy: 'random_baseline',
    scenarioVersionIds: ['00000000-0000-4000-8000-000000000103', '00000000-0000-4000-8000-000000000102'],
    sutType: 'behavior_agent', sutBehavior: 'cautious', sutCarlaVersion: '0.9.16',
    iterations: 3, baseSeed: 0,
  });
  await expect(form).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Browser campaign', exact: true })).toBeVisible();
  await expect(page.locator('.ops-version-chips > span').first()).toContainText('Highway braking');
  await expect(page.getByRole('status').filter({ hasText: 'Campaign saved to the backend.' })).toBeVisible();
});

test('edit a legacy draft, reload its saved execution settings and clear the seed', async ({ workspace: page, backend }) => {
  const row = page.getByRole('row').filter({ has: page.getByRole('button', { name: 'Safety regression', exact: true }) });
  await row.getByRole('button', { name: 'Edit', exact: true }).click();
  const form = page.getByRole('form', { name: 'Campaign builder' });
  const repetitions = form.getByLabel('Repetitions', { exact: true });
  const seed = form.getByLabel('Seed (optional)', { exact: true });
  const estimatedRuns = form.getByLabel('Estimated runs', { exact: true });
  const save = form.getByRole('button', { name: 'Save campaign', exact: true });
  await expect(form.getByLabel('Campaign name', { exact: true })).toHaveValue('Safety regression');
  await expect(repetitions).toHaveValue('1');
  await expect(seed).toHaveValue('');
  await expect(estimatedRuns).toHaveText('2');
  await form.getByLabel('Campaign name', { exact: true }).fill('Updated regression');
  await form.getByRole('combobox', { name: 'SUT agent', exact: true }).selectOption('autopilot');
  await expect(form.getByRole('combobox', { name: 'Driving behavior', exact: true })).toBeDisabled();
  await repetitions.fill('5');
  await seed.fill('431');
  await expect(estimatedRuns).toHaveText('10');
  const update = page.waitForRequest(request => request.method() === 'PATCH' && request.url().endsWith(`/campaigns/${ids.campaign}`));
  await save.click();
  expect((await update).postDataJSON()).toMatchObject({
    name: 'Updated regression', sutType: 'autopilot', iterations: 5, baseSeed: 431,
    scenarioVersionIds: ['00000000-0000-4000-8000-000000000102', '00000000-0000-4000-8000-000000000103'],
  });
  await expect(form).toHaveCount(0);

  await page.reload();
  await page.getByRole('button', { name: 'Open development workspace', exact: true }).click();
  await page.locator('aside').getByRole('button', { name: 'Campaigns', exact: true }).click();
  const updatedRow = page.getByRole('row').filter({ hasText: 'Updated regression' });
  await expect(updatedRow).toContainText('autopilot');
  await updatedRow.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(repetitions).toHaveValue('5');
  await expect(seed).toHaveValue('431');
  await expect(estimatedRuns).toHaveText('10');

  await seed.fill('');
  const clear = page.waitForRequest(request => request.method() === 'PATCH' && request.url().endsWith(`/campaigns/${ids.campaign}`));
  await save.click();
  const clearedSettings = (await clear).postDataJSON();
  expect(clearedSettings).toMatchObject({ baseSeed: null });
  expect(clearedSettings).not.toHaveProperty('iterations');
  await expect(form).toHaveCount(0);
  expect(backend.campaigns.get(ids.campaign)).toMatchObject({ iterations: 5, baseSeed: null });
});

test('TU03: manually reorder a draft and save the new order', async ({ workspace: page, backend }) => {
  const campaign = backend.campaigns.get(ids.campaign)!;
  const reversed = [...campaign.scenarioVersionIds].reverse();
  const campaignRow = page.getByRole('row').filter({ hasText: campaign.name });
  await expect(campaignRow).toContainText('Draft');
  await campaignRow.getByRole('button', { name: 'Edit', exact: true }).click();
  const form = page.getByRole('form', { name: 'Campaign builder' });
  await form.locator('.ops-selection-row').filter({ hasText: 'Highway braking' })
    .getByRole('button', { name: 'Move up', exact: true }).click();

  await form.getByRole('button', { name: 'Save campaign', exact: true }).click();
  await expect(form).toHaveCount(0);
  await expect(page.locator('.ops-version-chips > span').first()).toContainText('Highway braking');
  expect(backend.campaigns.get(campaign.id)!.scenarioVersionIds).toEqual(reversed);
});

test('block invalid repetitions or seed values before submitting the campaign', async ({ workspace: page, backend }) => {
  await page.getByRole('button', { name: 'Build campaign', exact: true }).click();
  const form = page.getByRole('form', { name: 'Campaign builder' });
  const repetitions = form.getByLabel('Repetitions', { exact: true });
  const seed = form.getByLabel('Seed (optional)', { exact: true });
  const estimatedRuns = form.getByLabel('Estimated runs', { exact: true });
  const save = form.getByRole('button', { name: 'Save campaign', exact: true });
  await form.getByLabel('Campaign name', { exact: true }).fill('Validate execution settings');
  await form.getByRole('checkbox', { name: /Rain crossing/ }).check();
  await expect(save).toBeEnabled();

  for (const value of ['', '0', '21', '1.5']) {
    await repetitions.fill(value);
    await expect(save).toBeDisabled();
    await expect(estimatedRuns).toHaveText('—');
  }
  await repetitions.press('Enter');
  await repetitions.fill('20');
  await expect(estimatedRuns).toHaveText('20');
  await expect(save).toBeEnabled();
  for (const value of ['-1', '1.5', '2147483648', '2147483629']) {
    await seed.fill(value);
    await expect(save).toBeDisabled();
  }
  await seed.press('Enter');
  await seed.fill('2147483628');
  await expect(save).toBeEnabled();
  await repetitions.fill('1');
  await seed.fill('2147483647');
  await expect(save).toBeEnabled();
  await repetitions.fill('2');
  await expect(save).toBeDisabled();
  expect(backend.requests.filter(request => request.method() === 'POST' && request.url().endsWith('/api/v1/campaigns'))).toHaveLength(0);
});

test('warn if a legacy backend saves the campaign without the requested run settings', async ({ workspace: page, backend }) => {
  backend.acceptCampaignRunSettings = false;
  await page.getByRole('button', { name: 'Build campaign', exact: true }).click();
  const form = page.getByRole('form', { name: 'Campaign builder' });
  await form.getByLabel('Campaign name', { exact: true }).fill('Campaign with unsupported settings');
  await form.getByLabel('Repetitions', { exact: true }).fill('3');
  await form.getByLabel('Seed (optional)', { exact: true }).fill('10');
  await form.getByRole('checkbox', { name: /Rain crossing/ }).check();
  await form.getByRole('button', { name: 'Save campaign', exact: true }).click();

  await expect(page.getByRole('alert')).toContainText('backend did not confirm the requested repetitions or seed');
  await expect(page.getByRole('status').filter({ hasText: 'Campaign saved to the backend.' })).toHaveCount(0);
  const row = page.getByRole('row').filter({ hasText: 'Campaign with unsupported settings' });
  await row.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(form.getByLabel('Repetitions', { exact: true })).toHaveValue('1');
  await expect(form.getByLabel('Seed (optional)', { exact: true })).toHaveValue('');
  expect(backend.requests.filter(request => request.method() === 'POST' && request.url().endsWith('/api/v1/campaigns'))).toHaveLength(1);
});

test('failed campaign creation keeps the builder values for a retry', async ({ workspace: page, backend }) => {
  await page.getByRole('button', { name: 'Build campaign', exact: true }).click();
  const form = page.getByRole('form', { name: 'Campaign builder' });
  await form.getByLabel('Campaign name', { exact: true }).fill('Retry campaign');
  await form.getByRole('checkbox', { name: /Rain crossing/ }).check();
  backend.failNext('POST', '/api/v1/campaigns', 503, 'Campaign service is unavailable.');
  await form.getByRole('button', { name: 'Save campaign', exact: true }).click();
  await expect(form.getByRole('alert')).toContainText('Campaign service is unavailable.');
  await expect(form.getByLabel('Campaign name', { exact: true })).toHaveValue('Retry campaign');
  await expect(form.getByRole('checkbox', { name: /Rain crossing/ })).toBeChecked();
  await expect(page.getByRole('status').filter({ hasText: 'Campaign saved to the backend.' })).toHaveCount(0);
  const retry = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/api/v1/campaigns'));
  await form.getByRole('button', { name: 'Save campaign', exact: true }).click();
  expect((await retry).postDataJSON()).toMatchObject({ iterations: 1, baseSeed: null });
  await expect(form).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Retry campaign', exact: true })).toBeVisible();
});

test('warn when a PATCH response does not confirm a cleared seed', async ({ workspace: page, backend }) => {
  const savedCampaign = backend.campaigns.get(ids.campaign)!;
  savedCampaign.baseSeed = 431;
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  const row = page.getByRole('row').filter({ hasText: 'Safety regression' });
  await row.getByRole('button', { name: 'Edit', exact: true }).click();
  const form = page.getByRole('form', { name: 'Campaign builder' });
  const seed = form.getByLabel('Seed (optional)', { exact: true });
  await expect(seed).toHaveValue('431');

  await page.route(`**/api/v1/campaigns/${ids.campaign}`, route => {
    if (route.request().method() !== 'PATCH') return route.fallback();
    expect(route.request().postDataJSON()).toMatchObject({ baseSeed: null });
    return route.fulfill({ json: { ...savedCampaign, baseSeed: undefined } });
  });
  await seed.fill('');
  await form.getByRole('button', { name: 'Save campaign', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('backend did not confirm the requested repetitions or seed');
});

test('start a campaign and inspect queued runs without an invented verdict', async ({ workspace: page }) => {
  const row = page.getByRole('row').filter({ has: page.getByRole('button', { name: 'Safety regression', exact: true }) });
  const start = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith(`/campaigns/${ids.campaign}/start`));
  await row.getByRole('button', { name: 'Start', exact: true }).click();
  await start;
  await expect(page.getByRole('heading', { name: 'Execution & evidence', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Scenario runs', exact: true })).toBeVisible();
  const run = page.getByRole('row').filter({ hasText: 'Rain crossing' }).filter({ hasText: 'Pending' });
  await expect(run).toContainText('Queued');
  await expect(page.getByText('Awaiting oracle', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Watch camera video', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Download camera video', exact: true })).toBeDisabled();
  await expect(page.locator('.ops-evaluation')).toHaveCount(0);
});

test('rerun requires acknowledgement and closing confirmation sends no request', async ({ workspace: page, operations }) => {
  const row = page.getByRole('row').filter({ has: page.getByRole('button', { name: 'Completed campaign', exact: true }) });
  await expect(row.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);
  await row.getByRole('button', { name: 'Rerun…', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Rerun campaign?' });
  const rerun = dialog.getByRole('button', { name: 'Queue a new attempt', exact: true });
  await expect(rerun).toBeDisabled();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(operations.matching('POST', campaignActionPath(ids.completed, 'rerun'))).toHaveLength(0);

  await row.getByRole('button', { name: 'Rerun…', exact: true }).click();
  await expect(rerun).toBeDisabled();
  await dialog.getByRole('checkbox', { name: 'I want to create another attempt and keep the existing evidence.' }).check();
  const request = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith(`/campaigns/${ids.completed}/rerun`));
  await rerun.click();
  await request;
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Execution & evidence', exact: true })).toBeVisible();
});
