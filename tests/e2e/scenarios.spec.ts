import { readFileSync } from 'node:fs';
import { test, expect, ids } from './fixtures';

const samplesEnabled = process.env.VITE_SCENARIO_TEMPLATES === 'true';

test.beforeEach(async ({ workspace: page }) => {
  await page.locator('aside').getByRole('button', { name: 'Scenario Management', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Scenario Management', exact: true })).toBeVisible();
  await expect(page.locator('.team-scenario-cards')).toHaveAttribute('aria-busy', 'false');
});

test('scenario header and model galleries show only available actions and models', async ({ workspace: page }) => {
  await expect(page.getByRole('button', { name: /^(Samples|Import|Compare)$/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Create Scenario', exact: true }).click();
  const gallery = page.getByRole('dialog');
  const search = gallery.getByRole('searchbox');
  for (const role of ['ego', 'npc']) {
    await page.locator('.sc-' + role + ' .sc-pick-value').click();
    await expect(gallery.getByText('Ford Mustang')).toBeVisible();
    await expect(gallery.getByText(/Harley Davidson|Preview only/)).toHaveCount(0);
    await search.fill('harley');
    await expect(gallery.getByText('No matches')).toBeVisible();
    if (role === 'npc') {
      await gallery.getByRole('button', { name: 'Pedestrians' }).click();
      await expect(gallery.getByText('Adult 1 · Variant 1', { exact: true })).toBeVisible();
      await expect(gallery.getByText(/Wheelchair users|Preview only/)).toHaveCount(0);
      await search.fill('wheelchair');
      await expect(gallery.getByText('No matches')).toBeVisible();
    }
    await gallery.getByRole('button', { name: 'Close' }).click();
  }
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
  await expect(repository.getByText('More filters')).toHaveCount(0);
  await repository.getByRole('combobox', { name: 'Status', exact: true }).selectOption('READY');
  await expect.poll(() => backend.requests.some(request => {
    const url = new URL(request.url());
    return url.pathname === '/api/v1/scenarios' && url.searchParams.get('q') === 'Rain'
      && url.searchParams.get('hasDraft') === 'false' && url.searchParams.get('page') === '1';
  })).toBe(true);
  await expect(page.locator('.team-scenario-cards')).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('.team-scenario-card')).toHaveCount(1);
  await expect(page.locator('.team-scenario-card')).toContainText('Rain crossing');
  await expect(page.getByRole('button', { name: 'Previous', exact: true })).toHaveCount(0);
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
      && url.searchParams.get('hasDraft') === 'false';
  });
  const pager = repository.locator('.team-scenario-pagination');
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

test('preview routes and NPC counts before creating a sample, including same-town changes', async ({ workspace: page, backend }) => {
  test.skip(!samplesEnabled, 'Requires VITE_SCENARIO_TEMPLATES=true');
  await page.route('**/api/v1/reference/scenario-templates', route => route.fulfill({ json: [
    { key: 'lead_vehicle_brake', title: 'Lead vehicle brakes', summary: '', category: 'braking',
      mapName: 'Town04', eventTypes: ['lead_vehicle_brake'], reference: null },
    { key: 'open_road', title: 'Open road speed limit', summary: '', category: 'free_driving',
      mapName: 'Town04', eventTypes: [], reference: null },
  ] }));
  const roads = JSON.parse(readFileSync(new URL('../../src/data/roads/Town04.json', import.meta.url), 'utf8'));
  const spawnPoints = roads.spawns.map(([x, y, z]: number[], index: number) => ({ x, y, z, index, yaw: 0 }));
  await page.route('**/api/v1/reference/maps/Town04', route => route.fulfill({ json: {
    mapName: 'Town04', spawnPointCount: spawnPoints.length, carlaVersion: '0.9.16', spawnPoints,
  } }));
  await page.getByRole('button', { name: 'Create Scenario', exact: true }).click();
  const template = page.getByRole('combobox', { name: 'Scenario template' });
  const preview = page.getByRole('region', { name: 'Template preview' });
  await template.selectOption('lead_vehicle_brake');
  await expect(preview.locator('[data-background=vehicle]')).toHaveCount(0);
  await expect(page.getByLabel('Scenario name')).toHaveCount(0);
  await expect(page.getByLabel('Description')).toHaveCount(0);
  await expect(preview.getByText('1 NPC', { exact: true })).toBeVisible();
  await expect(preview.getByText(/Background traffic/)).toHaveCount(0);
  await expect(preview.locator('svg[aria-label="Town 4"] polyline').first()).toBeVisible();
  await expect(preview.getByRole('button', { name: /Speed · lead_car/ })).toBeDisabled();
  await expect(preview.getByRole('button', { name: 'Play', exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: /Draw route|Save & Validate|Add NPC/ })).toHaveCount(0);
  await template.selectOption('open_road');
  await expect(preview.locator('[data-background=vehicle]')).toHaveCount(20);
  await expect(preview.getByText('20 NPCs')).toBeVisible();
  await expect(preview.getByText(/20 vehicles/)).toBeVisible();
  await expect(preview.getByRole('button', { name: /Speed · lead_car/ })).toHaveCount(0);
  await expect(preview.getByRole('button', { name: 'Play', exact: true })).toBeEnabled();
  await expect(preview.getByRole('button', { name: 'Create from sample' })).toBeEnabled();
  expect(backend.requests.filter(req => req.method() === 'POST')).toHaveLength(0);
});

test('the Town 5 sample shows the walker, 10 background cars and 5 sidewalk pedestrians before creation', async ({ workspace: page }) => {
  test.skip(!samplesEnabled, 'Requires VITE_SCENARIO_TEMPLATES=true');
  await page.route('**/api/v1/reference/scenario-templates', route => route.fulfill({ json: [
    { key: 'pedestrian_crossing', title: 'Pedestrian crossing', summary: '', category: 'pedestrian',
      mapName: 'Town05', eventTypes: ['pedestrian_crossing'], reference: null },
  ] }));
  const roads = JSON.parse(readFileSync(new URL('../../src/data/roads/Town05.json', import.meta.url), 'utf8'));
  const spawnPoints = roads.spawns.map(([x, y, z]: number[], index: number) => ({ x, y, z, index, yaw: 0 }));
  await page.route('**/api/v1/reference/maps/Town05', route => route.fulfill({ json: {
    mapName: 'Town05', spawnPointCount: spawnPoints.length, carlaVersion: '0.9.16', spawnPoints,
  } }));
  await page.getByRole('button', { name: 'Create Scenario', exact: true }).click();
  await page.getByRole('combobox', { name: 'Scenario template' }).selectOption('pedestrian_crossing');
  const preview = page.getByRole('region', { name: 'Template preview' });
  await expect(preview.getByText('16 NPCs')).toBeVisible();
  await expect(preview.locator('[data-background=vehicle]')).toHaveCount(10);
  await expect(preview.locator('[data-background=pedestrian]')).toHaveCount(5);
  await expect(preview.getByRole('button', { name: /Speed · ped_01/ })).toBeDisabled();
  await expect(preview.getByRole('button', { name: 'Play', exact: true })).toBeEnabled();
  await preview.getByRole('button', { name: 'Whole map' }).click();
  await preview.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(preview.getByRole('button', { name: 'Create from sample' })).toBeEnabled();
});

test('create and validate a sample without using the blank scenario fields', async ({ workspace: page, backend }) => {
  test.skip(!samplesEnabled, 'Requires VITE_SCENARIO_TEMPLATES=true');
  await page.getByRole('button', { name: 'Create Scenario', exact: true }).click();
  const template = page.getByRole('combobox', { name: 'Scenario template', exact: true });
  const name = page.getByLabel('Scenario name', { exact: true });
  const description = page.getByLabel('Description', { exact: true });
  await expect(template).toHaveValue('');
  await expect(template.locator('option')).toHaveText(['Blank scenario', 'Lead vehicle braking']);
  await name.fill('  Browser braking scenario  ');
  await description.fill('Created in a browser test');
  await template.selectOption('lead_vehicle_brake');
  await expect(name).toHaveCount(0);
  await expect(description).toHaveCount(0);
  // This deployment uses a different town for the same key, so only the map is reliable.
  await expect(page.getByRole('region', { name: 'Template preview' }).getByLabel('Town 1')).toBeVisible();
  await expect(page.getByText('Create the sample to see routes and NPCs.')).toBeVisible();
  await expect(page.getByText('A lead vehicle brakes ahead.')).toHaveCount(0);
  await template.selectOption('');
  await expect(name).toHaveValue('  Browser braking scenario  ');
  await expect(description).toHaveValue('Created in a browser test');
  await expect(page.getByRole('button', { name: 'Save & Validate' })).toBeVisible();
  await name.fill('a');
  await template.selectOption('lead_vehicle_brake');
  expect(backend.requests.filter(req => req.method() === 'POST')).toHaveLength(0);
  const request = page.waitForRequest(request => request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/scenarios');
  await page.getByRole('button', { name: 'Create from sample', exact: true }).click();
  expect((await request).postDataJSON()).toEqual({ name: 'Lead vehicle braking', description: '', category: 'following', template: 'lead_vehicle_brake' });
  await expect(page.getByRole('heading', { name: 'Lead vehicle braking', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Scenario editor' })).toBeVisible();
  await expect(template).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Scenario NPCs' })).toContainText('lead_car');
  await page.getByRole('textbox', { name: 'Time', exact: true }).fill('90');
  await page.getByRole('button', { name: 'Save & Validate' }).click();
  await expect(page.getByText('Ready to publish')).toBeVisible();
  const created = [...backend.scenarios.values()].find(item => item.name === 'Lead vehicle braking')!;
  expect(backend.drafts.get(created.id)?.content).toMatchObject({
    metadata: { name: created.name, category: 'following' },
    actors: [{ id: 'lead_car' }], events: [{ type: 'lead_vehicle_brake', actor_ref: 'lead_car' }],
    execution: { timeout_s: 90 },
  });
});

test('custom map and vehicle are applied to the server draft together with hidden defaults', async ({ workspace: page, backend }) => {
  await expect(page.getByText(/Data source by feature|Team backend · Live API/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Create Scenario', exact: true }).click();
  await expect(page.getByLabel('Full canonical scenario JSON')).toHaveCount(0);
  await expect(page.getByLabel('Category', { exact: true })).toHaveCount(0);
  if (!samplesEnabled) {
    await expect(page.getByLabel('Scenario template')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Create from sample' })).toHaveCount(0);
    const profile = page.locator('.sc-profile');
    await expect(profile.locator('label')).toHaveCount(2);
    expect(await profile.evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length)).toBe(2);
    expect(backend.requests.some(req => req.url().includes('/reference/scenario-templates'))).toBe(false);
  }
  await page.getByLabel('Scenario name').fill('Town02 test route');
  await page.getByRole('button', { name: /^Map.*Town/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Town 2' }).click();
  await page.getByRole('button', { name: /^Main Vehicle/ }).click();
  const gallery = page.getByRole('dialog');
  await gallery.getByRole('searchbox').fill('Audi TT');
  await gallery.getByRole('button', { name: 'Audi TT' }).click();
  expect(backend.requests.filter(req => req.method() === 'POST')).toHaveLength(0);
  await page.getByRole('button', { name: 'Save & Validate' }).click();
  await expect(page.getByText('Ready to publish')).toBeVisible();
  const created = [...backend.scenarios.values()].find(item => item.name === 'Town02 test route')!;
  expect(backend.drafts.get(created.id)?.content).toMatchObject({
    metadata: { name: created.name, category: 'free_driving' }, source: { type: 'manual' },
    map: { name: 'Town02' }, weather: { preset: 'ClearNoon' },
    ego_vehicle: { blueprint: 'vehicle.audi.tt', target_speed_kmh: 60 },
    execution: { seed: 42, timeout_s: 15 }, extensions: { future: { retained: true } },
    route: { start: { spawn_point_index: 0 }, goal: { spawn_point_index: 1 } },
  });
});

test('back from an unsaved READY edit preserves the published scenario and its filter', async ({ workspace: page, backend }) => {
  const card = page.locator('.team-scenario-card').filter({ hasText: 'Rain crossing' });
  const edit = page.getByRole('button', { name: 'Edit', exact: true });
  const back = page.getByRole('button', { name: 'Back to scenarios' });
  const time = page.getByRole('textbox', { name: 'Time', exact: true });
  const status = page.getByRole('combobox', { name: 'Status', exact: true });
  await status.selectOption('READY');
  await card.click();
  await edit.click();
  await time.fill('45');
  await expect(page.locator('.sc-title .team-scenario-state')).toHaveText('Ready');
  await back.click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(time).toHaveValue('45');
  await back.click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Discard changes' }).click();
  await expect(status).toHaveValue('READY');
  await expect(card.locator('.team-scenario-state')).toHaveText('Ready');
  await card.click();
  await expect(time).toBeDisabled();
  await expect(time).toHaveValue('60');
  await edit.click();
  await back.click();
  await expect(card.locator('.team-scenario-state')).toHaveText('Ready');
  expect(backend.drafts.has(ids.rain)).toBe(false);
  expect(backend.requests.filter(req => req.url().includes('/scenarios/' + ids.rain + '/draft'))).toHaveLength(0);
});

test('Save & Validate creates one draft from READY and Back preserves the saved changes', async ({ workspace: page, backend }) => {
  const card = page.locator('.team-scenario-card').filter({ hasText: 'Rain crossing' });
  const time = page.getByRole('textbox', { name: 'Time', exact: true });
  const back = page.getByRole('button', { name: 'Back to scenarios' });
  const path = '/api/v1/scenarios/' + ids.rain + '/draft';
  await card.click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await time.fill('45');
  expect(backend.drafts.has(ids.rain)).toBe(false);
  await page.getByRole('button', { name: 'Save & Validate' }).click();
  await expect(page.getByText('Ready to publish')).toBeVisible();
  await expect(page.locator('.sc-title .team-scenario-state')).toHaveText('Draft');
  const writes = backend.requests.filter(req => new URL(req.url()).pathname === path && req.method() !== 'GET');
  expect(writes.map(req => req.method())).toEqual(['POST', 'PUT']);
  expect(new URL(writes[0].url()).searchParams.get('fromVersion')).toBe('1');
  expect(writes[1].headers()['if-match']).toBe('"1"');
  await back.click();
  await expect(card.locator('.team-scenario-state')).toHaveText('Draft');
  await card.click();
  await expect(time).toHaveValue('45');
  await time.fill('30');
  await back.click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Discard changes' }).click();
  await expect(card.locator('.team-scenario-state')).toHaveText('Draft');
  await card.click();
  await expect(time).toHaveValue('45');
  expect(backend.scenarios.get(ids.rain)?.latestContent?.execution).toMatchObject({ timeout_s: 60 });
});

test('save and validate a draft with its revision, then publish an immutable READY version', async ({ workspace: page, backend }) => {
  await page.getByRole('button', { name: /Draft crossing/ }).click();
  const publish = page.getByRole('button', { name: 'Publish', exact: true });
  await expect(publish).toBeDisabled();
  await page.getByRole('textbox', { name: 'Time', exact: true }).fill('90');
  const save = page.waitForRequest(req => req.method() === 'PUT' && req.url().endsWith('/scenarios/' + ids.draft + '/draft'));
  await page.getByRole('button', { name: 'Save & Validate', exact: true }).click();
  const saved = await save;
  expect(saved.headers()['if-match']).toBe('"1"');
  expect(saved.postDataJSON().content).toMatchObject({ execution: { timeout_s: 90 }, extensions: { future: { retained: true } } });
  await expect(page.getByText('Ready to publish')).toBeVisible();
  const publication = page.waitForRequest(req => req.method() === 'POST' && req.url().endsWith('/scenarios/' + ids.draft + '/versions'));
  await publish.click();
  expect((await publication).postDataJSON()).toMatchObject({ validationReportId: backend.validation.id });
  const card = page.locator('.team-scenario-card').filter({ hasText: 'Draft crossing' });
  await expect(card.locator('.team-scenario-state')).toHaveText('Ready');
  expect(backend.scenarios.get(ids.draft)?.latestContent).toEqual(saved.postDataJSON().content);
  await card.click();
  await expect(page.getByRole('textbox', { name: 'Time', exact: true })).toHaveValue('90');
  await expect(page.getByRole('textbox', { name: 'Time', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeVisible();
  await expect(publish).toHaveCount(0);
});

test('a new scenario uses only ClearNoon and shows time and Oracle directly', async ({ workspace: page, backend }) => {
  // The mock server clones this draft for a new profile. The editor must replace
  // inherited weather with its own default rather than retaining old overrides.
  const skeleton = backend.drafts.get(ids.draft)!;
  skeleton.content = { ...skeleton.content, weather: { preset: 'HardRainNoon', wetness: 80 } };
  await page.getByRole('button', { name: 'Create Scenario', exact: true }).click();
  await page.getByLabel('Scenario name', { exact: true }).fill('Clear road');
  const editor = page.getByRole('region', { name: 'Scenario editor' });
  const panel = editor.getByRole('region', { name: 'Oracle and time' });
  await expect(panel.getByRole('textbox', { name: 'Time', exact: true })).toBeVisible();
  await expect(panel.getByRole('combobox', { name: 'Time unit' })).toBeVisible();
  await expect(panel).toContainText('No Oracle versions are available.');
  await expect(panel).toContainText('estimated threshold');
  await expect(panel).not.toContainText('TTC');
  await expect(editor.getByRole('button', { name: /^(Weather|Oracle)$/ })).toHaveCount(0);
  await expect(editor.getByRole('combobox', { name: 'Weather preset' })).toHaveCount(0);
  await expect(editor.getByLabel(/^(Cloudiness|Rain|Puddles|Wind|Sun azimuth|Sun altitude|Fog density|Fog start distance|Road wetness)$/)).toHaveCount(0);
  await expect(editor.getByRole('img', { name: /Weather preview/ })).toHaveCount(0);
  await expect(editor.locator('.team-weather-panel, .team-weather-preview, [data-weather-effect]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Save & Validate', exact: true }).click();
  await expect(page.getByText('Ready to publish')).toBeVisible();
  const created = [...backend.scenarios.values()].find(item => item.name === 'Clear road')!;
  expect(backend.drafts.get(created.id)?.content?.weather).toEqual({ preset: 'ClearNoon' });
});

test('editing time preserves the hidden preset and overrides of an existing draft', async ({ workspace: page, backend }) => {
  const draft = backend.drafts.get(ids.draft)!;
  const weather = { preset: 'HardRainNoon', precipitation: 63, wind_intensity: 0, wetness: 55 };
  draft.content = { ...draft.content, weather };
  await page.getByRole('button', { name: /Draft crossing/ }).click();
  const panel = page.getByRole('region', { name: 'Oracle and time' });
  await panel.getByRole('textbox', { name: 'Time', exact: true }).fill('90');
  await expect(page.getByRole('combobox', { name: 'Weather preset' })).toHaveCount(0);
  await expect(page.locator('.team-weather-panel, .team-weather-preview, [data-weather-effect]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Save & Validate', exact: true }).click();
  await expect(page.getByText('Ready to publish')).toBeVisible();
  const saved = backend.drafts.get(ids.draft)?.content;
  expect(saved?.weather).toEqual(weather);
  expect(saved?.execution).toMatchObject({ timeout_s: 90 });
});

const oracleV7 = {
  id: '00000000-0000-4000-8000-000000000007', version: 7, name: 'Oracle', description: null, speedingToleranceKmh: 5,
  speedingMinDurationS: 2, ttcThresholdS: 5, routeGoalToleranceM: 15,
  freezingMaxStillS: 8, disabledChecks: ['collision'], createdAt: '2026-12-20T00:00:00Z',
};
const oracleV8 = {
  ...oracleV7, id: '00000000-0000-4000-8000-000000000008', version: 8, ttcThresholdS: 9,
  disabledChecks: [], createdAt: '2026-12-21T00:00:00Z',
};

test('saves time and the latest Oracle even when an older version is active and saved', async ({ workspace: page, backend }) => {
  const draft = backend.drafts.get(ids.draft)!;
  draft.content = {
    ...draft.content,
    execution: { timeout_s: 60, oracle_config_id: oracleV7.id },
    extensions: { oracle_config_id: oracleV7.id, future: { retained: true } },
  };
  await page.route('**/api/v1/oracle-configs', route => route.fulfill({ json: [
    { ...oracleV8, isActive: false }, { ...oracleV7, isActive: true },
  ] }));
  await page.getByRole('button', { name: /Draft crossing/ }).click();
  const panel = page.getByRole('region', { name: 'Oracle and time' });
  const time = panel.getByRole('textbox', { name: 'Time', exact: true });
  const save = page.getByRole('button', { name: 'Save & Validate', exact: true });
  await time.fill('5');
  await expect(time).toHaveAttribute('aria-invalid', 'true');
  await expect(save).toBeDisabled();
  await time.fill('15');
  await panel.getByRole('combobox', { name: 'Time unit' }).selectOption('minutes');
  await expect(time).toHaveValue('0.25');
  const version = panel.getByText('8', { exact: true });
  await expect(version).toBeVisible();
  await expect(panel.getByRole('combobox', { name: /Oracle/ })).toHaveCount(0);
  await expect(panel.getByRole('checkbox')).toHaveCount(0);
  await expect(panel.getByRole('listitem').filter({ hasText: 'Collision' })).toContainText('Enabled');
  await expect(panel).not.toContainText('TTC');
  await expect(panel.getByText('15 m', { exact: true })).toBeVisible();
  await expect(panel.getByText('8 s', { exact: true })).toBeVisible();
  const request = page.waitForRequest(req => req.method() === 'PUT' && req.url().endsWith(`/scenarios/${ids.draft}/draft`));
  await save.click();
  const saved = (await request).postDataJSON().content;
  expect(saved).toMatchObject({
    execution: { timeout_s: 15, seed: 42 }, extensions: { oracle_config_id: oracleV8.id, future: { retained: true } },
  });
  expect(saved).not.toHaveProperty('execution.oracle_config_id');
  await expect(page.getByText('Ready to publish')).toBeVisible();
  await expect(version).toBeVisible();
});

test('a single legacy Oracle can be shown without letting the engineer change it', async ({ workspace: page }) => {
  await page.route('**/api/v1/oracle-configs', route => route.fulfill({ json: [oracleV7] }));
  await page.getByRole('button', { name: /Draft crossing/ }).click();
  const panel = page.getByRole('region', { name: 'Oracle and time' });
  await expect(panel.locator('dd')).toHaveText(['Oracle', '7']);
  await expect(panel.getByRole('listitem').filter({ hasText: 'Collision' })).toContainText('Disabled');
  await expect(panel.getByRole('combobox', { name: /Oracle/ })).toHaveCount(0);
});

test('multiple unflagged Oracles show the latest rules without manual selection', async ({ workspace: page }) => {
  await page.route('**/api/v1/oracle-configs', route => route.fulfill({ json: [oracleV7, oracleV8] }));
  await page.getByRole('button', { name: /Draft crossing/ }).click();
  const panel = page.getByRole('region', { name: 'Oracle and time' });
  await expect(panel.locator('dd')).toHaveText(['Oracle', '8']);
  const rows = panel.getByRole('list', { name: 'Oracle rules' }).getByRole('listitem');
  await expect(rows).toHaveCount(5);
  const positions = await rows.evaluateAll(items => items.map(item => item.getBoundingClientRect().top));
  expect(positions.every((top, i) => i === 0 || top > positions[i - 1])).toBe(true);
  await expect(panel).not.toContainText('TTC');
  await expect(panel.getByText(/estimated threshold/)).toHaveCount(0);
  await expect(panel.getByRole('combobox', { name: /Oracle/ })).toHaveCount(0);
});

test('invalid scenario names cannot be saved and editor values are preserved', async ({ workspace: page, backend }) => {
  await page.getByRole('button', { name: 'Create Scenario' }).click();
  const name = page.getByLabel('Scenario name');
  await name.fill('AB');
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByRole('button', { name: 'Save & Validate' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Publish', exact: true })).toBeDisabled();
  await expect(name).toHaveValue('AB');
  expect(backend.requests.filter(request => ['PUT', 'POST'].includes(request.method()))).toHaveLength(0);
});

test('validation errors block publishing and warnings require acknowledgement', async ({ workspace: page, backend }) => {
  await page.getByRole('button', { name: /Draft crossing/ }).click();
  backend.validation = { ...backend.validation, isValid: false, errors: [{ tier: 'BUSINESS', path: '/route/goal', message: 'Route goal must differ from start.' }] };
  await page.getByRole('button', { name: 'Save & Validate', exact: true }).click();
  await expect(page.locator('.sc-validation')).toContainText('Route goal must differ from start.');
  const publish = page.getByRole('button', { name: 'Publish', exact: true });
  await expect(publish).toBeDisabled();

  backend.validation = { ...backend.validation, isValid: true, errors: [], warnings: [{ tier: 'CARLA', path: '/map', message: 'Review runtime map availability.' }] };
  await page.getByRole('button', { name: 'Save & Validate', exact: true }).click();
  await expect(page.locator('.sc-validation')).toContainText('Review runtime map availability.');
  await expect(publish).toBeDisabled();
  await page.getByRole('checkbox', { name: /^I have reviewed the warnings/ }).check();
  await expect(publish).toBeEnabled();
  await page.getByRole('textbox', { name: 'Time', exact: true }).fill('90');
  await expect(publish).toBeDisabled();
  await expect(page.locator('.sc-validation')).toHaveCount(0);
  backend.validation = { ...backend.validation, warnings: [] };
  await page.getByRole('button', { name: 'Save & Validate', exact: true }).click();
  await expect(page.getByText('Ready to publish', { exact: true })).toBeVisible();
  await expect(publish).toBeEnabled();
});

test('revision conflict preserves unsaved values and shows the backend error', async ({ workspace: page, backend }) => {
  await page.getByRole('button', { name: /Draft crossing/ }).click();
  const time = page.getByRole('textbox', { name: 'Time', exact: true });
  await time.fill('120');
  backend.failNext('PUT', `/api/v1/scenarios/${ids.draft}/draft`, 409, 'CONCURRENCY_CONFLICT: reload the latest draft.');
  await page.getByRole('button', { name: 'Save & Validate', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('CONCURRENCY_CONFLICT');
  await expect(time).toHaveValue('120');
  expect(backend.drafts.get(ids.draft)?.rowVersion).toBe(1);
  await expect(page.getByRole('button', { name: 'Publish', exact: true })).toBeDisabled();
});

test('archived scenarios are excluded and technical tools are hidden in the simple editor', async ({ workspace: page, backend }) => {
  backend.scenarios.get(ids.rain)!.status = 'ARCHIVED';
  const search = page.getByRole('searchbox', { name: 'Search', exact: true });
  await search.fill('Rain');
  await expect(page.getByText('No scenarios match these filters.')).toBeVisible();
  await search.clear();
  await page.getByRole('button', { name: /Highway braking/ }).click();
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Archive scenario|Restore scenario|Export JSON|Parameter variants/ })).toHaveCount(0);
});

test('JSON key order is immaterial and a concurrent change blocks publication', async ({ workspace: page, backend }) => {
  await page.getByRole('button', { name: /Draft crossing/ }).click();
  const time = page.getByRole('textbox', { name: 'Time', exact: true });
  await time.fill('45');
  await page.route('**/api/v1/scenarios/' + ids.draft + '/draft', async route => {
    if (route.request().method() !== 'GET') return route.fallback();
    const draft = backend.drafts.get(ids.draft)!;
    await route.fulfill({ json: { ...draft, content: Object.fromEntries(Object.entries(draft.content!).reverse()) } });
  });
  await page.getByRole('button', { name: 'Save & Validate' }).click();
  await expect(page.getByText('Ready to publish')).toBeVisible();
  backend.drafts.get(ids.draft)!.rowVersion++;
  const publish = page.getByRole('button', { name: 'Publish', exact: true });
  await publish.click();
  await expect(page.getByRole('alert')).toContainText('draft has changed');
  await expect(publish).toBeDisabled();
  expect(backend.requests.some(r => r.method() === 'POST' && r.url().endsWith('/versions'))).toBe(false);
});

test('published filter excludes deprecated versions even when the API ignores version status', async ({ workspace: page, backend }) => {
  const oldVersion = backend.scenarios.get(ids.rain)!.latestVersion!;
  oldVersion.status = 'DEPRECATED';
  await page.getByLabel('Search', { exact: true }).fill('Rain');
  await page.getByRole('combobox', { name: 'Status', exact: true }).selectOption('READY');
  await expect(page.getByText('No scenarios match these filters.')).toBeVisible();
});
