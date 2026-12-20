import { readFile } from 'node:fs/promises';
import { test, expect, content, ids } from './fixtures';

test.beforeEach(async ({ workspace: page }) => {
  await page.locator('aside').getByRole('button', { name: 'Scenario Management', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Scenario Management', exact: true })).toBeVisible();
  await expect(page.locator('.team-scenario-cards')).toHaveAttribute('aria-busy', 'false');
});

test('search and filters reset pagination and show matching scenarios', async ({ workspace: page, backend }) => {
  const repository = page.locator('.team-repository');
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(repository.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();

  const response = page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.pathname === '/api/v1/scenarios' && url.searchParams.get('q') === 'Rain';
  });
  await repository.getByLabel('Search', { exact: true }).fill('Rain');
  expect(new URL((await response).url()).searchParams.get('page')).toBe('1');
  await repository.getByText('More filters', { exact: true }).click();
  await repository.getByRole('combobox', { name: 'Map', exact: true }).selectOption('Town01');
  await repository.getByRole('combobox', { name: 'Weather', exact: true }).selectOption('HardRainNoon');
  await repository.getByRole('checkbox', { name: /^rain/ }).check();
  await expect.poll(() => backend.requests.some(request => {
    const url = new URL(request.url());
    return url.pathname === '/api/v1/scenarios' && url.searchParams.get('q') === 'Rain'
      && url.searchParams.get('map') === 'Town01' && url.searchParams.get('weather') === 'HardRainNoon'
      && url.searchParams.getAll('tag').includes('rain') && url.searchParams.get('page') === '1';
  })).toBe(true);
  await expect(page.locator('.team-scenario-cards')).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('.team-scenario-card')).toHaveCount(1);
  await expect(page.locator('.team-scenario-card')).toContainText('Rain crossing');
  await expect(page.getByRole('button', { name: 'Previous', exact: true })).toBeDisabled();
  await repository.getByLabel('Search', { exact: true }).fill('does not exist');
  await expect(repository.getByText('No scenarios match these filters.')).toBeVisible();
});

test('status, descriptions and search are consistent when choosing a page', async ({ workspace: page, backend }) => {
  for (const item of backend.scenarios.values()) item.name = 'Searchable ' + item.name;
  const rain = backend.scenarios.get(ids.rain)!;
  const editingId = '00000000-0000-4000-8000-000000000099';
  backend.scenarios.set(editingId, { ...rain, id: editingId, name: 'Searchable revised crossing', hasDraft: true });

  const repository = page.locator('.team-repository');
  const search = repository.getByRole('searchbox', { name: 'Search', exact: true });
  const status = repository.getByRole('combobox', { name: 'Status', exact: true });
  const cards = repository.locator('.team-scenario-card');
  await search.fill('Searchable');
  await status.selectOption('READY');
  await expect(cards).toHaveCount(12);
  const crossing = cards.filter({ hasText: 'Searchable Rain crossing' });
  await expect(crossing).toContainText('Browser test scenario');
  await expect(crossing.getByText(/^ready$/i)).toBeVisible();
  await expect(cards.filter({ hasText: 'Searchable revised crossing' })).toHaveCount(0);

  const secondPage = page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.pathname === '/api/v1/scenarios' && url.searchParams.get('page') === '2'
      && url.searchParams.get('latestVersionStatus') === 'READY';
  });
  const pager = repository.locator('.team-pagination');
  await pager.getByRole('button', { name: 'Go to page 2', exact: true }).click();
  const filters = new URL((await secondPage).url()).searchParams;
  expect(filters.get('q')).toBe('Searchable');
  expect(filters.get('hasDraft')).toBe('false');
  await expect(search).toHaveValue('Searchable');
  await expect(status).toHaveValue('READY');
  await expect(cards).toHaveCount(1);
  await expect(pager.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
  await pager.getByRole('button', { name: 'Previous', exact: true }).click();
  await expect(cards).toHaveCount(12);

  await status.selectOption('DRAFT');
  await expect(cards).toHaveCount(2);
  await expect(cards.filter({ hasText: 'Searchable revised crossing' }).getByText(/^draft$/i)).toBeVisible();
  await expect(search).toHaveValue('Searchable');
});

test('create a scenario from a situation template', async ({ workspace: page }) => {
  await page.getByRole('button', { name: 'Create Scenario', exact: true }).click();
  const form = page.locator('form').filter({ has: page.getByRole('heading', { name: 'Create scenario draft' }) });
  const templateSearch = form.getByRole('searchbox', { name: 'Search templates' });
  await templateSearch.fill('template that does not exist');
  await expect(form.getByText('No templates match your search.')).toBeVisible();
  await templateSearch.fill('Lead vehicle');
  await form.getByRole('radio', { name: /Lead vehicle braking/ }).check();
  await expect(form.getByLabel('Name', { exact: true })).toHaveValue('Lead vehicle braking');
  await expect(form.getByRole('combobox', { name: 'Category', exact: true })).toHaveValue('following');
  await form.getByLabel('Name', { exact: true }).fill('  Browser braking scenario  ');
  await form.getByLabel('Description', { exact: true }).fill('Created in a browser test');
  const request = page.waitForRequest(request => request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/scenarios');
  await form.getByRole('button', { name: 'Create draft', exact: true }).click();
  expect((await request).postDataJSON()).toEqual({ name: 'Browser braking scenario', description: 'Created in a browser test', category: 'following', template: 'lead_vehicle_brake' });
  await expect(page.getByRole('heading', { name: 'Browser braking scenario', exact: true })).toBeVisible();
  await expect(page.getByLabel('Full canonical scenario JSON')).toBeEditable();
  await expect(form).toHaveCount(0);
});

test('create a draft with the selected vehicle and map, then draw its route', async ({ workspace: page }) => {
  await page.getByRole('button', { name: 'Create Scenario', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Create scenario draft', exact: true });
  await dialog.getByRole('combobox', { name: 'Map', exact: true }).selectOption('Town02');
  await dialog.getByRole('combobox', { name: 'Ego vehicle', exact: true }).selectOption('vehicle.audi.tt');
  await dialog.getByLabel('Name', { exact: true }).fill('Town02 test route');
  const creation = page.waitForRequest(request => request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/scenarios');
  await dialog.getByRole('button', { name: 'Create draft', exact: true }).click();
  expect((await creation).postDataJSON()).toMatchObject({ mapName: 'Town02', egoBlueprint: 'vehicle.audi.tt' });
  await expect(page.getByRole('heading', { name: 'Town02 test route', exact: true })).toBeVisible();

  const editor = page.getByLabel('Full canonical scenario JSON');
  const spawn = page.getByRole('combobox', { name: 'Spawn index to place', exact: true });
  await spawn.selectOption('1');
  await spawn.selectOption('0');
  expect(JSON.parse(await editor.inputValue())).toMatchObject({
    map: { name: 'Town02' },
    ego_vehicle: { blueprint: 'vehicle.audi.tt' },
    route: { start: { spawn_point_index: 1 }, goal: { spawn_point_index: 0 } },
  });
});

test('save and validate a draft with its revision, then publish an immutable READY version', async ({ workspace: page }) => {
  await page.getByRole('button', { name: /SCN-00001.*Draft crossing/ }).click();
  const editor = page.getByLabel('Full canonical scenario JSON');
  const publish = page.getByRole('button', { name: 'Publish', exact: true });
  await expect(publish).toBeDisabled();
  const edited = { ...content, metadata: { name: 'Updated draft', description: 'Edited through the browser' } };
  await editor.fill(JSON.stringify(edited, null, 2));
  await page.getByLabel('Publication change note').fill('Reviewed crossing route');
  const save = page.waitForRequest(request => request.method() === 'PUT' && request.url().endsWith(`/scenarios/${ids.draft}/draft`));
  await page.getByRole('button', { name: 'Save & Validate', exact: true }).click();
  const saved = await save;
  expect(saved.headers()['if-match']).toBe('"1"');
  expect(saved.postDataJSON()).toEqual({ content: edited });
  await expect(page.getByRole('heading', { name: 'Ready to publish' })).toBeVisible();
  await expect(page.locator('.team-definition-heading')).toContainText('revision 2');
  const card = page.locator('.team-scenario-card').filter({ hasText: 'SCN-00001' });
  await expect(card.locator('.team-scenario-state')).toHaveText('Draft');
  const publication = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith(`/scenarios/${ids.draft}/versions`));
  await publish.click();
  expect((await publication).postDataJSON()).toEqual({ changeNote: 'Reviewed crossing route', validationReportId: '00000000-0000-4000-8000-000000000301' });
  await expect(page.locator('.team-success')).toHaveText('Immutable READY version published.');
  await expect(card.locator('.team-scenario-state')).toHaveText('Ready');
  await expect(editor).toHaveAttribute('readonly', '');
  expect(JSON.parse(await editor.inputValue())).toEqual(edited);
  await expect(page.getByRole('button', { name: 'Create draft', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Versions and handoff', exact: true }).click();
  await expect(page.getByRole('row').filter({ hasText: 'v1' }).filter({ hasText: 'READY' })).toHaveCount(1);
});

test('weather preset populates the form and custom weather blocks invalid saves', async ({ workspace: page }) => {
  await page.getByRole('button', { name: /SCN-00001.*Draft crossing/ }).click();
  const panel = page.getByRole('region', { name: 'Weather and Oracle' });
  const preset = panel.getByRole('combobox', { name: 'Weather preset' });
  const rain = panel.getByRole('textbox', { name: 'Rain', exact: true });
  const azimuth = panel.getByRole('textbox', { name: 'Sun azimuth', exact: true });
  const save = page.getByRole('button', { name: 'Save draft', exact: true });
  await preset.selectOption('HardRainNoon');
  await expect(rain).toHaveValue('100');
  await preset.selectOption('ClearNoon');
  await expect(rain).toHaveValue('0');
  await expect(panel.getByRole('textbox', { name: 'Cloudiness', exact: true })).toHaveValue('5');
  await expect(panel.getByRole('textbox', { name: 'Fog start distance', exact: true })).toHaveValue('0.75');
  await expect(azimuth).toHaveAttribute('placeholder', 'Auto (−1°)');
  await azimuth.fill('-1');
  await expect(azimuth).toHaveAttribute('aria-invalid', 'true');
  await expect(save).toBeDisabled();
  await azimuth.fill('');
  await rain.fill('101');
  await expect(rain).toHaveAttribute('aria-invalid', 'true');
  await expect(save).toBeDisabled();
  await rain.fill('25');
  await expect(preset).toHaveValue('Custom');
  await expect(panel.getByRole('textbox', { name: 'Fog start distance', exact: true })).toHaveValue('0.75');
  await expect(save).toBeEnabled();
  const request = page.waitForRequest(req => req.method() === 'PUT' && req.url().endsWith(`/scenarios/${ids.draft}/draft`));
  await save.click();
  expect((await request).postDataJSON().content.weather).toEqual({ preset: 'ClearNoon', precipitation: 25 });
  await panel.getByRole('button', { name: 'Oracle', exact: true }).click();
  await expect(panel.getByText('No Oracle configurations available.')).toBeVisible();
});

test('saves Time and a versioned Test Oracle while showing seconds and metres', async ({ workspace: page }) => {
  const oracleId = '00000000-0000-4000-8000-000000000007';
  await page.route('**/api/v1/oracle-configs', route => route.fulfill({ json: [{
    id: oracleId, version: 7, name: 'Oracle', description: null, speedingToleranceKmh: 5,
    speedingMinDurationS: 2, ttcThresholdS: 5, routeGoalToleranceM: 15,
    freezingMaxStillS: 8, disabledChecks: ['collision'], createdAt: '2026-12-20T00:00:00Z',
  }] }));
  await page.getByRole('button', { name: /SCN-00001.*Draft crossing/ }).click();
  const panel = page.getByRole('region', { name: 'Weather and Oracle' });
  const time = panel.getByRole('textbox', { name: 'Time', exact: true });
  const save = page.getByRole('button', { name: 'Save draft', exact: true });
  await time.fill('5');
  await expect(time).toHaveAttribute('aria-invalid', 'true');
  await expect(save).toBeDisabled();
  await time.fill('15');
  await panel.getByRole('combobox', { name: 'Time unit' }).selectOption('minutes');
  await expect(time).toHaveValue('0.25');
  await panel.getByRole('button', { name: 'Oracle', exact: true }).click();
  const version = panel.getByRole('combobox', { name: 'Test Oracle version' });
  await version.selectOption(oracleId);
  await expect(panel.getByText('5 s', { exact: true })).toBeVisible();
  await expect(panel.getByText('15 m', { exact: true })).toBeVisible();
  await expect(panel.getByText('8 s', { exact: true })).toBeVisible();
  const request = page.waitForRequest(req => req.method() === 'PUT' && req.url().endsWith(`/scenarios/${ids.draft}/draft`));
  await save.click();
  expect((await request).postDataJSON().content.execution).toMatchObject({ timeout_s: 15, oracle_config_id: oracleId });
  await expect(version).toHaveValue(oracleId);
});

test('invalid JSON cannot be saved or validated and remains in the editor', async ({ workspace: page, backend }) => {
  await page.getByRole('button', { name: /SCN-00001.*Draft crossing/ }).click();
  await page.getByLabel('Full canonical scenario JSON').fill('{ invalid JSON');
  await expect(page.getByText('JSON is incomplete or invalid. Fix its syntax before saving; your text is preserved.')).toBeVisible();
  for (const name of ['Save draft', 'Save & Validate', 'Publish']) {
    await expect(page.getByRole('button', { name, exact: true })).toBeDisabled();
  }
  await expect(page.getByLabel('Full canonical scenario JSON')).toHaveValue('{ invalid JSON');
  expect(backend.requests.filter(request => ['PUT', 'POST'].includes(request.method()))).toHaveLength(0);
});

test('validation errors block publishing and warnings require acknowledgement', async ({ workspace: page, backend }) => {
  await page.getByRole('button', { name: /SCN-00001.*Draft crossing/ }).click();
  backend.validation = { ...backend.validation, isValid: false, errors: [{ tier: 'BUSINESS', path: '/route/goal', message: 'Route goal must differ from start.' }] };
  await page.getByRole('button', { name: 'Save & Validate', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Configuration needs changes' })).toBeVisible();
  await expect(page.locator('.team-validation')).toContainText('Route goal must differ from start.');
  const publish = page.getByRole('button', { name: 'Publish', exact: true });
  await expect(publish).toBeDisabled();

  backend.validation = { ...backend.validation, isValid: true, errors: [], warnings: [{ tier: 'CARLA', path: '/map', message: 'Review runtime map availability.' }] };
  await page.getByRole('button', { name: 'Save & Validate', exact: true }).click();
  await expect(page.locator('.team-validation')).toContainText('Review runtime map availability.');
  await expect(publish).toBeDisabled();
  await page.getByRole('checkbox', { name: /^I reviewed these warnings/ }).check();
  await expect(publish).toBeEnabled();
  await page.getByLabel('Full canonical scenario JSON').fill(JSON.stringify({ ...content, execution: { timeout_s: 90 } }));
  await expect(publish).toBeDisabled();
  await expect(page.locator('.team-validation')).toHaveCount(0);
  await expect(page.getByText('Save & Validate your changes before publishing.')).toBeVisible();
  backend.validation = { ...backend.validation, warnings: [] };
  await page.getByRole('button', { name: 'Save & Validate', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Ready to publish', exact: true })).toBeVisible();
  await expect(publish).toBeEnabled();
});

test('revision conflict preserves unsaved JSON and shows the backend error', async ({ workspace: page, backend }) => {
  await page.getByRole('button', { name: /SCN-00001.*Draft crossing/ }).click();
  const edited = JSON.stringify({ ...content, execution: { timeout_s: 120 } }, null, 2);
  await page.getByLabel('Full canonical scenario JSON').fill(edited);
  backend.failNext('PUT', `/api/v1/scenarios/${ids.draft}/draft`, 409, 'CONCURRENCY_CONFLICT: reload the latest draft.');
  await page.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('CONCURRENCY_CONFLICT');
  await expect(page.getByLabel('Full canonical scenario JSON')).toHaveValue(edited);
  await expect(page.locator('.team-definition-heading')).toContainText('revision 1 *');
  await expect(page.getByRole('button', { name: 'Publish', exact: true })).toBeDisabled();
  await expect(page.locator('.team-success')).toHaveCount(0);
});

test('archive and restore a scenario from the repository', async ({ workspace: page }) => {
  await page.getByRole('button', { name: /SCN-00002.*Rain crossing/ }).click();
  await page.getByRole('button', { name: 'Archive scenario', exact: true }).click();
  await expect(page.locator('.team-definition-heading')).toContainText('ARCHIVED');
  await expect(page.getByLabel('Scenario name', { exact: true })).toBeDisabled();
  await page.locator('.team-repository').getByRole('combobox', { name: 'Status', exact: true }).selectOption('ARCHIVED');
  await expect(page.locator('.team-scenario-card')).toHaveCount(1);
  await page.getByRole('button', { name: 'Restore scenario', exact: true }).click();
  await expect(page.locator('.team-definition-heading')).toContainText('ACTIVE');
  await page.locator('.team-repository').getByRole('combobox', { name: 'Status', exact: true }).selectOption('');
  await expect(page.getByRole('button', { name: /SCN-00002.*Rain crossing/ })).toBeVisible();
});

test('export the saved draft as a JSON download', async ({ workspace: page }) => {
  await page.getByRole('button', { name: /SCN-00001.*Draft crossing/ }).click();
  const downloadEvent = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export JSON', exact: true }).click();
  const download = await downloadEvent;
  expect(download.suggestedFilename()).toBe(`${ids.draft}-draft.json`);
  expect(JSON.parse(await readFile((await download.path())!, 'utf8'))).toEqual(content);
});
