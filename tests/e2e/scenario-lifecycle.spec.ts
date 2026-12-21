import { test, expect, ids, content, openHiddenScenarioTool } from './fixtures';

test.beforeEach(async ({ workspace: page }) => {
  await page.locator('aside').getByRole('button', { name: 'Scenario Management', exact: true }).click();
  await expect(page.locator('.team-scenario-cards')).toHaveAttribute('aria-busy', 'false');
});

for (const [format, filename, source] of [
  ['json', 'import.json', JSON.stringify(content)], ['yaml', 'import.yaml', 'schema_version: "1.0"'],
  ['openscenario', 'import.xosc', '<OpenSCENARIO><FileHeader description="CARLA:Town01" /></OpenSCENARIO>'],
]) {
  test(`FE-UI-014 ${format} import keeps the file on error and opens only an accepted draft`, async ({ workspace: page, backend }) => {
    let accepted = false;
    await page.route('**/api/v1/scenarios/import', async route => {
      if (!accepted) return route.fulfill({ status: 422, json: { title: 'Import validation failed', detail: 'Review the scenario metadata.' } });
      const scenario = backend.scenarios.get(ids.draft)!; scenario.name = 'Imported scenario';
      expect(route.request().headers()['content-type']).toContain('multipart/form-data');
      expect(route.request().postData()).toContain(filename);
      return route.fulfill({ status: 201, json: { importRecordId: 'import-1', format, originalFileName: filename, originalHash: 'source-hash',
        scenario, report: { mapped: ['map'], ignored: [], defaulted: [], warnings: [] } } });
    });
    await openHiddenScenarioTool(page, 'Import');
    const form = page.getByRole('dialog', { name: 'Import scenario', exact: true });
    await form.getByRole('combobox', { name: 'Format', exact: true }).selectOption(format);
    await form.getByLabel('Scenario file', { exact: true }).setInputFiles({ name: filename, mimeType: 'application/octet-stream', buffer: Buffer.from(source) });
    await form.getByLabel('Optional scenario name').fill('Imported scenario');
    await form.getByRole('button', { name: 'Import draft', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('Review the scenario metadata.');
    await expect(form.getByLabel('Optional scenario name')).toHaveValue('Imported scenario');
    expect(await form.getByLabel('Scenario file', { exact: true }).evaluate((input: HTMLInputElement) => input.files?.[0].name)).toBe(filename);
    accepted = true; await form.getByRole('button', { name: 'Import draft', exact: true }).click();
    await expect(form).toHaveCount(0); await expect(page.getByRole('heading', { name: 'Imported scenario', exact: true })).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Time', exact: true })).toBeEditable();
  });
}

test('BA01 shows field-specific 400 and 422 errors with references and preserves the import inputs', async ({ workspace: page, backend }) => {
  const fileName = 'retry-import.json';
  const category = 'free_driving';
  let attempt = 0;
  await page.route('**/api/v1/scenarios/import', async route => {
    const request = route.request();
    const body = request.postData();
    expect(request.headers()['content-type']).toContain('multipart/form-data');
    expect(body).toContain(fileName);
    expect(body).toContain(category);
    const sentName = attempt < 2 ? 'Ab' : 'Imported scenario';
    expect(body).toContain(sentName);
    expect(body).toContain('name="Format"\r\n\r\njson');
    attempt += 1;

    if (attempt === 1) {
      return route.fulfill({ status: 400, contentType: 'application/problem+json', json: {
        title: 'Request validation failed.',
        code: 'INVALID_REQUEST',
        traceId: 'trace-import-400',
        errors: { file: ['Invalid JSON near line 2.'] },
      } });
    }
    if (attempt === 2) {
      return route.fulfill({ status: 422, contentType: 'application/problem+json', json: {
        title: 'File is invalid.',
        code: 'IMPORT_VALIDATION_FAILED',
        traceId: 'trace-import-422',
        importRecordId: 'failed-import-422',
        report: { stoppedAt: 'schema', errors: [
          { path: '/metadata/name', message: 'Name must have at least 3 characters.' },
          { path: '/map', message: 'Map must be an object.' },
        ] },
      } });
    }
    const scenario = backend.scenarios.get(ids.draft)!;
    scenario.name = sentName;
    return route.fulfill({ status: 201, json: {
      importRecordId: 'accepted-import-201',
      format: 'json',
      originalFileName: fileName,
      originalHash: 'source-hash',
      scenario,
      report: { mapped: [], ignored: [], defaulted: [], warnings: [] },
    } });
  });

  await openHiddenScenarioTool(page, 'Import');
  const dialog = page.getByRole('dialog', { name: 'Import scenario' });
  const format = dialog.getByRole('combobox', { name: 'Format', exact: true });
  const file = dialog.getByLabel('Scenario file', { exact: true });
  const name = dialog.getByLabel('Optional scenario name');
  const categoryOverride = dialog.getByRole('combobox', { name: 'Optional category override', exact: true });
  const submit = dialog.getByRole('button', { name: 'Import draft' });
  const alert = dialog.getByRole('alert');
  const expectPreservedInputs = async () => {
    await expect(format).toHaveValue('json');
    await expect(categoryOverride).toHaveValue(category);
    await expect(name).toHaveValue('Ab');
    expect(await file.evaluate((input: HTMLInputElement) => input.files?.[0].name)).toBe(fileName);
  };

  await format.selectOption('json');
  await file.setInputFiles({ name: fileName, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(content)) });
  await name.fill('Ab');
  await categoryOverride.selectOption(category);
  await submit.click();
  await expect(file).toHaveAccessibleDescription('Invalid JSON near line 2.');
  await expect(file).toHaveAttribute('aria-invalid', 'true');
  await expect(name).not.toHaveAttribute('aria-invalid', 'true');
  await expect(alert).toContainText('trace-import-400');
  await expect(alert).not.toContainText('Import record ID');
  await expectPreservedInputs();

  await submit.click();
  await expect(file).toHaveAccessibleDescription(/\/map · Map must be an object\./);
  await expect(name).toHaveAccessibleDescription(/\/metadata\/name · Name must have at least 3 characters\./);
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await expect(alert).toContainText('failed-import-422');
  await expect(alert).toContainText('trace-import-422');
  await expect(alert).not.toContainText('trace-import-400');
  await expectPreservedInputs();

  await name.fill('Imported scenario');
  await expect(alert).toHaveCount(0);
  await submit.click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Imported scenario', exact: true })).toBeVisible();
  expect(attempt).toBe(3);
});

test('FE-UI-016 compare published versions of the same scenario', async ({ workspace: page, backend }) => {
  const original = backend.scenarios.get(ids.rain)!;
  const first = original.latestVersion!; const second = { ...first, id: first.id.replace(/.$/, '9'), versionNumber: 2, contentHash: 'hash-v2' };
  original.latestVersion = second;
  await page.route(`**/api/v1/scenarios/${ids.rain}/versions**`, route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/diff')) {
      expect(url.searchParams.get('from')).toBe('1'); expect(url.searchParams.get('to')).toBe('2');
      return route.fulfill({ json: { scenarioId: ids.rain, fromVersion: 1, toVersion: 2, executionChanged: true,
        changes: [{ path: '/ego_vehicle/target_speed_kmh', change: 'modified', before: 20, after: 30 }] } });
    }
    if (/\/versions\/\d+$/.test(url.pathname)) return route.fulfill({ json: { summary: url.pathname.endsWith('/1') ? first : second, content } });
    return route.fulfill({ json: [second, first] });
  });
  await page.route('**/api/v1/scenario-versions/ready**', route => {
    const current = backend.ready().find(item => item.scenarioId === ids.rain)!;
    return route.fulfill({ json: { items: [current, { ...current, scenarioVersionId: first.id, versionNumber: 1 }], page: 1, totalPages: 1 } });
  });
  await expect(page.locator('aside').getByRole('button', { name: /Compare scenarios|Import scenarios/ })).toHaveCount(0);
  await openHiddenScenarioTool(page, 'Compare');
  const dialog = page.getByRole('dialog', { name: 'Compare scenarios' });
  await dialog.getByLabel('Scenario A').selectOption(first.id);
  await dialog.getByLabel('Scenario B').selectOption(second.id);
  await dialog.getByRole('button', { name: 'Compare' }).click();
  await expect(dialog.getByText('/ego_vehicle/target_speed_kmh')).toBeVisible();
  await expect(dialog.getByText('20 → 30')).toBeVisible();
});

test('compare different scenarios, clearing stale scores after changing selection', async ({ workspace: page, backend }) => {
  const [left, right, next] = backend.ready().map(item => item.scenarioVersionId);
  await page.route('**/api/v1/prioritization/compare', route => {
    const { scenarioVersionIds, method } = route.request().postDataJSON();
    expect(method).toBe('gower');
    expect(scenarioVersionIds[0]).toBe(left);
    const selected = scenarioVersionIds[1];
    return route.fulfill({ json: { pairs: [{ leftVersionId: left, rightVersionId: selected, similarity: selected === right ? .8 : .4 }] } });
  });
  await openHiddenScenarioTool(page, 'Compare');
  const dialog = page.getByRole('dialog');
  const compare = dialog.getByRole('button', { name: 'Compare' });
  await dialog.getByLabel('Scenario A').selectOption(left);
  await expect(compare).toBeDisabled();
  await dialog.getByLabel('Scenario B').selectOption(right);
  await compare.click();
  await expect(dialog.getByRole('status')).toHaveText('Similarity 80.0%');
  await dialog.getByLabel('Scenario B').selectOption(next);
  await expect(dialog.getByRole('status')).toHaveCount(0);
  await compare.click();
  await expect(dialog.getByRole('status')).toHaveText('Similarity 40.0%');
});
