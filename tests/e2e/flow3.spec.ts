import { test, expect, ids, campaigns } from './flow2.fixtures';

test.use({ devRole: 'TEST_ENGINEER' });

for (const outcome of ['STOPPED_ON_VIOLATION', 'TIMED_OUT']) test(
  `counts blocked stops as freezing in Last Run, totals and review for ${outcome}`, async ({ workspace: page, backend }) => {
  const queued = backend.campaigns.get(ids.campaign)!;
  const previous = backend.campaigns.get(ids.completed)!;
  Object.assign(queued, { status: 'Queued', oracleConfigId: 'original' });
  Object.assign(previous, { scenarioVersionIds: queued.scenarioVersionIds.slice(0, 1),
    scenarios: queued.scenarios.slice(0, 1), runCount: 1, oracleConfigId: 'original' });
  const [run] = backend.runs(previous);
  const timeout = outcome === 'TIMED_OUT';
  if (timeout) {
    run.status = 'TimedOut';
    await page.route('**' + campaigns + '/' + previous.id + '/runs', route => route.fulfill({ json: [run] }));
  }
  const sidebar = page.locator('.sidebar'), main = page.getByRole('main'), dialog = page.getByRole('dialog');
  const writes: string[] = [];
  page.on('request', request => {
    if (request.url().includes('/api/v1/runs/') && request.method() !== 'GET') writes.push(request.url());
  });
  await page.route('**/api/v1/oracle-configs', route => route.fulfill({ json: [
    { id: 'original', version: 1, name: 'Original', disabledChecks: [], speedingToleranceKmh: 3, speedingMinDurationS: 2,
      freezingMaxStillS: 20, ttcThresholdS: 1.5, routeGoalToleranceM: 5, createdAt: previous.createdAt },
  ] }));
  await page.route('**/api/v1/runs/' + run.id + '/result', route => route.fulfill({ json: {
    ...run, runId: run.id, outcome,
    evaluations: [{ oracleConfigId: 'original', verdict: 'PASS', violations: timeout ? [
      { check: 'route_incomplete', severity: 'WARNING', t: 20.05, details: { reason: 'blocked_by_scenario_actor', actor_id: 2 } },
    ] : [] }],
  } }));
  const ego = { x: 157, y: 133, vx: 0, vy: 0, yaw: 0, road_id: 1, lane_id: 2 };
  const raw = [
    { kind: 'header', format: 'asx.telemetry/1', run_id: run.id, goal: { x: 251, y: 133 }, warmup_s: 0,
      scripted_actors: timeout ? { npc_1: 2 } : undefined },
    ...[0, 20, 20.05].map(t => ({ kind: 'tick', t, post_stop: false, ego,
      actors: [{ ...ego, road_id: 2, lane_id: -1, x: 164, id: 2, type: 'vehicle', extent: { x: 2, y: 1 } }] })),
    { kind: 'end', outcome, t: 20.05 },
  ].map(row => JSON.stringify(row)).join('\n');
  await page.route('**/api/v1/runs/' + run.id + '/telemetry', route => route.fulfill({ contentType: 'application/x-ndjson', body: raw }));
  await sidebar.getByText('Test Result').click();
  const row = main.locator('tbody tr').filter({ hasText: previous.name });
  await expect(row.locator('.f3-fail')).toHaveText('1');
  await expect(row.locator('.f3-pass')).toHaveText('0');
  await row.getByText('Review').click();
  await expect(dialog.locator('tbody td:has(.f3-status)')).toHaveText('FAIL');
  await expect(dialog.locator('tbody tr').first().locator('td').nth(5)).toHaveText(/freezing/i);
  const slider = dialog.getByRole('slider');
  await expect(dialog.locator('.f3t-map image')).toBeVisible();
  await slider.fill('20.05');
  await expect(dialog.locator('.f3t-oracle')).toContainText('Official result · PASS');
  const freezing = dialog.locator('.f3t-oracle [data-check="freezing"]');
  const routeCheck = dialog.locator('.f3t-oracle [data-check="route_incomplete"]');
  await expect(freezing).toContainText(timeout ? 'Blocked by npc_1' : 'Blocked by #2');
  await expect(freezing).toContainText('FAIL · Telemetry');
  if (timeout) await expect(routeCheck).toContainText('Warning');
  await slider.fill('20');
  await expect(freezing).toContainText('Stopped 20.00 s');
  await expect(freezing).toContainText('Counting');
  await expect(routeCheck).not.toContainText('Warning');
  await expect(dialog.locator('.f3t-oracle')).not.toContainText('FAIL');
  await page.keyboard.press('Escape');
  await sidebar.getByText('Run Campaign').click();
  await main.getByRole('button', { name: 'Choose Campaign', exact: true }).click();
  await dialog.getByRole('searchbox').fill('safety');
  await dialog.getByRole('button', { name: 'Preview' }).click();
  await expect(dialog.locator('tbody td:has(.f3-last-run)')).toHaveText(/Last Run: .*freezing/i);
  const forecast = dialog.locator('tbody tr').last().locator('td').nth(5);
  await expect(forecast.locator(':scope > :is(.f3-pass, .f3-warn, .f3-fail)')).toBeVisible();
  expect(writes).toEqual([]);
});

test('chooses and previews a published campaign, checks worker readiness, follows CARLA and reviews current results', async ({ workspace: page, backend }, info) => {
  const item = backend.campaigns.get(ids.campaign)!;
  Object.assign(item, { status: 'Queued', oracleConfigId: 'original' });
  const sidebar = page.locator('.sidebar');
  const main = page.getByRole('main');
  const dialog = page.getByRole('dialog');
  const button = (name: string) => main.getByRole('button', { name, exact: true });
  const start = campaigns + '/' + item.id + '/start';
  const previous = backend.campaigns.get(ids.completed)!;
  Object.assign(previous, { scenarioVersionIds: item.scenarioVersionIds, scenarios: item.scenarios, runCount: 2, oracleConfigId: 'original' });
  const priorRuns = backend.runs(previous).map((run, i) => ({ ...run, verdict: i ? 'PASS' : 'FAIL' }));
  await page.route('**' + campaigns + '/' + previous.id + '/runs', route => route.fulfill({ json: priorRuns }));
  await page.route('**/api/v1/oracle-configs', route => route.fulfill({ json: [
    { id: 'newer', version: 2, name: 'Newer', isActive: true, disabledChecks: ['collision', 'ttc'],
      freezingMaxStillS: 10, ttcThresholdS: 1.5, routeGoalToleranceM: 15, createdAt: previous.createdAt },
    { id: 'original', version: 1, name: 'Original v1', isActive: false, disabledChecks: ['red_light'],
      speedingToleranceKmh: 3, speedingMinDurationS: 2,
      freezingMaxStillS: 20, ttcThresholdS: 1.5, routeGoalToleranceM: 5, createdAt: previous.createdAt },
  ] }));
  let worker = 'Closed', starts = 0, done = false, stale = false;
  const rows = () => backend.runs(item).map((run, i) => ({
    ...run, status: done || !i ? 'Completed' : 'Running', verdict: !i ? 'FAIL' : done ? 'PASS' : null,
  }));
  await page.route('**/api/v1/flow3/worker**', async route => {
    const request = route.request();
    if (request.method() === 'POST') {
      expect(request.postDataJSON()).toEqual({ campaignId: item.id });
      worker = request.url().endsWith('/start') ? 'Ready' : 'Closed';
    }
    if (stale) worker = 'Closed';
    await route.fulfill({ json: { state: worker, campaignId: item.id } });
  });
  await page.route('**' + start, async route => {
    starts++;
    expect(route.request().method()).toBe('POST');
    expect(worker).toBe('Ready');
    worker = 'Processing';
    Object.assign(item, { status: 'Running', runCount: 2, startedAt: '2026-10-28T09:00:00Z' });
    await route.fulfill({ json: item });
  });
  await page.route('**' + campaigns + '/' + item.id + '/runs', async route => {
    const records = rows();
    await route.fulfill({ json: [{ ...records[0], id: 'previous', isCurrent: false }, ...records] });
  });
  const telemetry = (id: string) => {
    const highway = id === rows()[1].id;
    return [
      { kind: 'header', format: 'asx.telemetry/1', run_id: id, goal: highway ? { x: 189.685, y: 206 } : { x: 191, y: 133 } },
      ...[0, 1].map(t => ({
        kind: 'tick', t, post_stop: false, actors: [],
        ego: highway ? { x: 189.685, y: 161 + t * 5, vx: 0, vy: 5, yaw: 90, ax: 0, ay: 0 }
          : { x: 157 + t * 5, y: 133, vx: 5, vy: 0, yaw: 0, ax: 0, ay: 0 },
        signals: highway ? { '470': t ? 'red' : 'green' } : { '392': 'green' },
      })),
    ];
  };
  await page.route('**/api/v1/flow3/runs/*/live?*', async route => {
    const url = new URL(route.request().url());
    const id = url.pathname.split('/')[5];
    expect(id).toBe(rows()[1].id);
    await route.fulfill({ json: { records: url.searchParams.get('after') === '0' ? telemetry(id) : [], next: 500 } });
  });
  await page.route('**/api/v1/runs/*/result', async route => {
    const id = new URL(route.request().url()).pathname.split('/')[4];
    const prior = priorRuns.find(r => r.id === id);
    if (prior) return route.fulfill({ json: { ...prior, runId: id, outcome: 'COMPLETED', evaluations: [
      { oracleConfigId: 'newer', verdict: 'FAIL', violations: [{ check: 'collision', severity: 'FAILING', t: 0.1 }] },
      { oracleConfigId: 'original', verdict: prior.verdict, violations: prior.verdict === 'PASS' ? [] : [
        { check: 'ttc', severity: 'WARNING', t: 0.1 }, { check: 'lane_invasion', severity: 'FAILING', t: 0.2 },
      ] },
    ] } });
    const run = rows().find(r => r.id === id)!;
    await route.fulfill({ json: { ...run, runId: id, campaignId: item.id, evaluations: [
      { oracleConfigId: 'newer', verdict: 'FAIL', violations: [{ check: 'freezing', severity: 'ERROR' }] },
      { oracleConfigId: 'original', verdict: run.verdict, violations: run.verdict === 'FAIL' ? [
        { check: 'ttc', severity: 'WARNING', t: 0.1 },
        { check: 'freezing', severity: 'FAILING', t: 0.5, details: { detected_at_s: 20.55 } },
        { check: 'collision', severity: 'FAILING', t: 1 },
      ] : [] },
    ] } });
  });
  await page.route('**/api/v1/runs/*/telemetry', async route => {
    const id = new URL(route.request().url()).pathname.split('/')[4];
    const records = [...telemetry(id), { kind: 'end', outcome: 'COMPLETED', t: 1 }];
    await route.fulfill({ contentType: 'application/x-ndjson', body: records.map(v => JSON.stringify(v)).join('\n') + '\n' });
  });
  await page.route('**/api/v1/runs/*/video', route => route.fulfill({ status: 404, json: { message: 'No video yet' } }));
  await sidebar.getByText('Run Campaign').click();
  await button('Choose Campaign').click();
  await expect(dialog.getByText('Completed campaign')).toHaveCount(0);
  await dialog.getByRole('searchbox').fill('safety');
  await dialog.getByRole('button', { name: 'Preview' }).click();
  await dialog.getByRole('combobox').selectOption('reverse');
  await expect(dialog.locator('tbody tr').first()).toContainText('Highway braking');
  await expect(dialog.getByRole('columnheader', { name: 'Time Limit' })).toBeVisible();
  await expect(dialog.locator('td.f3-time-limit')).toHaveText(['00 m 25 s', '00 m 25 s']);
  await expect(dialog.locator('td.f3-time-limit').first()).toHaveAttribute('title', 'Complete the route within 25 seconds');
  await expect(dialog.locator('tbody td:has(.f3-last-run)')).toHaveText(['Last Run: None', 'Last Run: Lane invasion']);
  await dialog.getByRole('button', { name: 'Preview' }).last().click();
  await expect(dialog.locator('.f3p-preview')).toBeVisible();
  await expect(dialog.locator('.f3p-preview .team-oracle-version dd')).toHaveText(['Original', '1']);
  await expect(dialog.locator('.f3p-rules [data-check="red_light"]')).toHaveText(/Disabled/);
  await dialog.getByText('Back to Choose Campaign').click();
  await expect(dialog.getByRole('searchbox')).toHaveValue('safety');
  await dialog.getByRole('radio', { name: item.name }).check();
  await page.screenshot({ path: info.outputPath('choose.png') });
  await dialog.getByRole('button', { name: 'Run Campaign' }).click();
  await expect(main.locator('.f3p-preview')).toBeVisible();
  await expect(main.locator('tbody td:has(.f3-last-run)')).toHaveText(['Last Run: Lane invasion', 'Last Run: None']);
  await expect(main.locator('td.f3-time-limit')).toHaveText(['00 m 25 s', '00 m 25 s']);
  await button('Open Worker').click();
  await expect(button('Start Real Testing')).toBeEnabled();
  await page.screenshot({ path: info.outputPath('ready.png'), fullPage: true });
  stale = true;
  await button('Check Again').click();
  await expect(button('Open Worker')).toBeEnabled();
  expect(starts).toBe(0);
  stale = false;
  await button('Open Worker').click();
  await button('Start Real Testing').click();
  await expect(main.locator('.f3t-info')).toContainText('18.0');
  await expect(main.locator('.f3t-oracle .team-oracle-version dd')).toHaveText(['Original', '1']);
  await expect(main.locator('.f3t-oracle [data-check]')).toHaveCount(5);
  await expect(main.locator('tr[data-selected=true]')).toContainText('Highway braking');
  await expect(main.getByRole('columnheader', { name: 'Time Limit' })).toBeVisible();
  await expect(main.locator('tr[data-selected=true] td.f3-time-limit')).toHaveText('00 m 25 s');
  const map = main.locator('.f3t-map');
  const image = map.locator('image');
  await expect(map.locator('[data-light="470"]')).toHaveAttribute('data-color', 'red');
  await expect(map.getByRole('button')).toHaveCount(0);
  await map.hover();
  const liveWidth = await image.getAttribute('width');
  await page.mouse.wheel(0, -150);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await image.getAttribute('width')).toBe(liveWidth);
  await page.screenshot({ path: info.outputPath('live.png'), fullPage: true });
  await sidebar.getByText('Test Result').click();
  await expect(main.getByText('Completed campaign')).toBeVisible();
  await expect(main.getByText(item.name)).toHaveCount(0);
  await sidebar.getByText('Run Campaign').click();
  await expect(main.locator('.f3t-info')).toContainText('18.0');
  expect(starts).toBe(1);
  done = true;
  item.status = 'Completed';
  await expect(main.getByText('Completed', { exact: true })).toBeVisible();
  await expect(main.getByText('Publish Test Result')).toHaveCount(0);
  await expect(main.locator('.f3-table tbody tr').first().locator('td').nth(7)).toHaveText('Collision');
  await expect(main.locator('td.f3-time-limit')).toHaveText(['00 m 25 s', '00 m 25 s']);
  await expect(map.getByRole('button', { name: 'Zoom in' })).toBeVisible();
  await map.hover();
  const beforeZoom = Number(await image.getAttribute('width'));
  await page.mouse.wheel(0, -150);
  await expect.poll(async () => Number(await image.getAttribute('width'))).toBeGreaterThan(beforeZoom);
  await map.getByRole('button', { name: 'Follow Ego' }).click();
  await expect.poll(async () => Number(await image.getAttribute('width'))).toBeCloseTo(beforeZoom);
  await sidebar.getByText('Test Result').click();
  await main.getByRole('searchbox').fill('safety');
  const row = main.locator('tbody tr').filter({ hasText: item.name });
  await expect(row.locator('td.f3-pass')).toHaveText('1');
  await expect(row.locator('td.f3-fail')).toHaveText('1');
  await row.getByText('Review').click();
  await expect(dialog.locator('tbody tr')).toHaveCount(2);
  await expect(dialog.getByRole('columnheader', { name: 'Time Limit' })).toHaveCount(0);
  await expect(dialog.locator('tbody tr').first().locator('td').nth(5)).toHaveText('Collision');
  const slider = dialog.getByRole('slider');
  const planned = dialog.locator('.rc-scene');
  const recorded = dialog.locator('.f3t-map');
  await expect(slider).toHaveCount(1);
  await expect(slider).toHaveAttribute('max', '25');
  await expect(recorded.locator('image')).toBeVisible();
  const collision = dialog.locator('.f3t-oracle [data-check="collision"]');
  await expect(dialog.locator('.oracle-readings [data-check="red_light"][data-tone="disabled"]')).toHaveCount(2);
  await expect(dialog.locator('[data-check="ttc"], [data-check="speeding"], [data-check="sync_missed"]')).toHaveCount(0);
  await expect(collision).not.toContainText('Detected');
  await expect(dialog.locator('.f3t-oracle')).not.toContainText('Official result');
  await slider.fill('1');
  await expect(collision).toContainText('Detected');
  await slider.fill('0');
  await expect(collision).not.toContainText('Detected');
  await expect(dialog.locator('tbody tr').first().locator('td').nth(5)).toHaveText('Collision');
  await slider.fill('1');
  await expect(dialog.locator('.f3p-readings')).toContainText('1.00 s');
  await expect(dialog.locator('.f3t-info')).toContainText('1.00 s');
  await dialog.locator('.f3-detail').evaluate(el => el.scrollIntoView({ block: 'start' }));
  await expect(planned).toBeInViewport({ ratio: 0.99 });
  await expect(recorded).toBeInViewport({ ratio: 0.99 });
  const left = (await planned.boundingBox())!, right = (await recorded.boundingBox())!;
  expect(left.x + left.width).toBeLessThan(right.x);
  expect(Math.abs(left.y - right.y)).toBeLessThan(3);
  expect(Math.abs(left.height - right.height)).toBeLessThan(4);
  await page.screenshot({ path: info.outputPath('review.png') });
  await dialog.getByRole('searchbox').fill('highway');
  await expect(dialog.locator('tbody tr')).toHaveCount(1);
  await expect(dialog.locator('tbody tr')).toContainText('PASS');
  await expect(slider).toHaveValue('0');
  await expect(recorded.locator('[data-light="470"]')).toHaveAttribute('data-color', 'green');
  await slider.fill('1');
  await expect(recorded.locator('[data-light="470"]')).toHaveAttribute('data-color', 'red');
  await dialog.getByRole('button', { name: 'Video' }).click();
  await expect(dialog.getByText('Video is unavailable or cannot be played.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Information' }).click();
  await expect(dialog.getByRole('slider')).toBeVisible();
  await dialog.getByRole('searchbox').fill('rain');
  await expect(slider).toHaveAttribute('max', '25');
  await expect(recorded.locator('image')).toBeVisible();
  await page.setViewportSize({ width: 360, height: 760 });
  await expect(planned).toBeVisible();
  await expect(recorded).toBeVisible();
  expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  await dialog.locator('.f3-detail').evaluate(el => el.scrollIntoView({ block: 'start' }));
  await expect(planned).toBeInViewport({ ratio: 0.99 });
  await expect(recorded).toBeInViewport({ ratio: 0.99 });
  await page.screenshot({ path: info.outputPath('review-mobile.png') });
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  expect(starts).toBe(1);
});

test('worker checks fail closed on narrow Vietnamese screens and never start a different campaign', async ({ workspace: page, backend }) => {
  const item = backend.campaigns.get(ids.campaign)!;
  Object.assign(item, { status: 'Queued', oracleConfigId: 'pinned-2' });
  await page.route('**/api/v1/flow3/worker**', route => route.fulfill({ json: { state: 'Ready', campaignId: ids.completed } }));
  const main = page.getByRole('main');
  const dialog = page.getByRole('dialog');
  await page.locator('.sidebar').getByText('Run Campaign').click();
  await page.setViewportSize({ width: 360, height: 760 });
  await page.getByRole('button', { name: 'Switch to Vietnamese' }).click();
  await main.getByRole('button', { name: 'Chọn chiến dịch' }).click();
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  await dialog.getByRole('radio', { name: item.name }).check();
  await dialog.getByRole('button', { name: 'Chạy chiến dịch' }).click();
  await expect(main.locator('.f3p-preview')).toBeVisible();
  await expect(main.getByRole('columnheader', { name: 'Giới hạn thời gian' })).toBeVisible();
  await main.getByRole('button', { name: 'Kiểm tra lại' }).click();
  await expect(main.getByRole('button', { name: 'Bắt đầu kiểm thử thực tế' })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  expect(backend.requests.some(request => request.method() === 'POST')).toBe(false);
});

test('a ready worker waits for the pinned Oracle and recovers on refresh', async ({ workspace: page, backend }) => {
  const item = backend.campaigns.get(ids.campaign)!;
  Object.assign(item, { status: 'Queued', oracleConfigId: 'pinned-later' });
  const other = { id: 'different', version: 3, name: 'Other', isActive: true, disabledChecks: [],
    freezingMaxStillS: 20, ttcThresholdS: 1.5, routeGoalToleranceM: 15 };
  let available = false;
  await page.route('**/api/v1/oracle-configs', route => route.fulfill({ json: available
    ? [other, { ...other, id: 'pinned-later', name: 'Assigned', version: 1, isActive: false, disabledChecks: ['freezing'] }]
    : [other] }));
  await page.route('**/api/v1/flow3/worker**', route => route.fulfill({ json: { state: 'Ready', campaignId: item.id } }));
  const main = page.getByRole('main');
  await page.locator('.sidebar').getByText('Run Campaign').click();
  await main.getByRole('button', { name: 'Choose Campaign' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('radio', { name: item.name }).check();
  await dialog.getByRole('button', { name: 'Run Campaign' }).click();
  const start = main.getByRole('button', { name: 'Start Real Testing' });
  await expect(start).toBeDisabled();
  await expect(main.getByText(/Campaign Oracle unavailable/)).toBeVisible();
  await expect(main.locator('.f3p-preview')).toHaveCount(0);
  available = true;
  await main.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(main.locator('.f3p-preview .team-oracle-version dd')).toHaveText(['Assigned', '1']);
  await expect(main.locator('.f3p-rules [data-check="freezing"]')).toContainText('Disabled');
  await expect(start).toBeEnabled();
  expect(backend.requests.some(request => request.method() === 'POST')).toBe(false);
});
