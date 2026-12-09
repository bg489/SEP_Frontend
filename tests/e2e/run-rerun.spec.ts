import type { Page } from '@playwright/test';
import { test, expect, ids, runIds, timestamp, openQueue, openSection, rerunPath, resultPanel, unfinishedRerun, supersededRerun, campaignActionPath } from './operations.fixtures';

test.use({ devRole: 'TEST_ENGINEER' });

function rainRows(page: Page) {
  return page.getByRole('row').filter({ hasText: 'Rain crossing' });
}

test('TU06 reruns only the selected run B and links its new attempt to retained evidence', async ({ workspace: page, operations }) => {
  operations.queue();
  const [rain, highway] = operations.runs(ids.campaign);
  const other = { ...rain, status: 'Completed', verdict: 'PASS', startedAt: timestamp, finishedAt: timestamp };
  const source = { ...highway, iteration: 3, seed: 102, status: 'Completed', verdict: 'FAIL', startedAt: timestamp, finishedAt: timestamp };
  operations.runLists.set(ids.campaign, [other, source]);
  const telemetry = '{"kind":"end","t":4,"outcome":"COMPLETED"}';
  operations.recordings.set(source.id, telemetry);
  operations.results.set(source.id, {
    hasVideo: true,
    evaluations: [{
      id: 'first-evaluation', oracleConfigId: 'oracle-config', oracleVersion: 1, verdict: 'FAIL', errorReason: null, evaluatedAt: timestamp,
      violations: [{ id: 'first-violation', check: 'Collision', severity: 'Critical', t: 4, durationS: null, details: {} }],
    }],
  });

  await openQueue(page);
  await expect(resultPanel(page)).toContainText(other.id);
  const highwayRows = page.getByRole('row').filter({ hasText: 'Highway braking' });
  await highwayRows.getByRole('button', { name: 'Inspect', exact: true }).click();
  await expect(resultPanel(page)).toContainText(source.id);
  await expect(resultPanel(page).locator('.ops-evaluation')).toContainText('Collision');
  const path = rerunPath(ids.campaign, source.id);
  const held = operations.holdNext('POST', path);
  const rerun = highwayRows.getByRole('button', { name: 'Rerun run', exact: true });
  await rerun.click();
  const post = await held.received;
  expect(post.postData()).toBeNull();
  expect(post.headers()['x-asx-dev-role']).toBe('TEST_ENGINEER');
  await expect(rerun).toBeDisabled();
  await expect(highwayRows).toHaveCount(1);
  await rainRows(page).getByRole('button', { name: 'Inspect', exact: true }).click();
  await expect(resultPanel(page)).toContainText(other.id);
  const response = page.waitForResponse(candidate => candidate.request() === post);
  await held.release();
  const created = await response;
  expect(created.status()).toBe(201);
  const queuedRun = await created.json();
  expect(queuedRun).toMatchObject({
    campaignId: source.campaignId, scenarioVersionId: source.scenarioVersionId, sortOrder: source.sortOrder,
    iteration: 3, seed: 102, attempt: 2, previousRunId: source.id, isCurrent: true,
    status: 'Queued', verdict: null, startedAt: null, finishedAt: null,
  });
  expect(queuedRun.id).not.toBe(source.id);

  await expect(resultPanel(page)).toContainText(other.id);
  await expect(highwayRows).toHaveCount(2);
  const previous = highwayRows.filter({ hasText: 'Previous attempt' });
  const next = highwayRows.filter({ has: page.getByRole('cell', { name: 'Queued', exact: true }) });
  await expect(previous).toContainText('FAIL');
  await expect(previous).toContainText('Attempt 1');
  await expect(previous.getByRole('cell', { name: '102', exact: true })).toBeVisible();
  await expect(previous.getByRole('button', { name: 'Rerun run', exact: true })).toHaveCount(0);
  await expect(next).toContainText('Attempt 2');
  await expect(next.getByRole('cell', { name: '102', exact: true })).toBeVisible();
  await expect(rainRows(page)).toHaveCount(1);
  expect(operations.runs(ids.campaign).find(run => run.id === other.id)).toEqual(other);
  expect(operations.runs(ids.campaign).filter(run => run.previousRunId === source.id)).toHaveLength(1);
  expect(operations.matching('POST', path)).toHaveLength(1);
  expect(operations.matching('POST', rerunPath(ids.campaign, other.id))).toHaveLength(0);
  expect(operations.matching('POST', campaignActionPath(ids.campaign, 'rerun'))).toHaveLength(0);

  await next.getByRole('button', { name: 'Inspect', exact: true }).click();
  const result = resultPanel(page);
  await expect(result).toContainText(queuedRun.id);
  await expect(result.locator('.ops-verdict.large')).toHaveText('Awaiting oracle');
  await expect(result.locator('.ops-evaluation')).toHaveCount(0);
  await expect(result.getByRole('button', { name: 'Watch camera video', exact: true })).toBeDisabled();
  await expect(result.getByRole('button', { name: 'View telemetry log', exact: true })).toBeDisabled();
  await result.getByRole('button', { name: /^Previous run/ }).click();
  await expect(result.locator('.ops-verdict.large')).toHaveText('FAIL');
  await expect(result.locator('.ops-evaluation')).toContainText('Collision');
  await result.getByRole('button', { name: 'Watch camera video', exact: true }).click();
  const video = page.getByRole('dialog', { name: 'CARLA camera evidence' });
  await expect(video).toContainText(source.id);
  await expect(video.locator('video')).toHaveAttribute('src', /^blob:/);
  await video.getByRole('button', { name: 'Close video', exact: true }).click();
  await result.getByRole('button', { name: 'View telemetry log', exact: true }).click();
  await expect(result.getByLabel('Raw telemetry log')).toHaveText(telemetry);
  await result.getByRole('button', { name: /^Newer run/ }).click();
  await expect(result.locator('.ops-verdict.large')).toHaveText('Awaiting oracle');
  await expect(result.getByLabel('Raw telemetry log')).toHaveCount(0);
});

test('TU06 accepts a linked Claimed attempt when a worker takes run B immediately', async ({ workspace: page, operations }) => {
  operations.queue();
  const [rain, highway] = operations.runs(ids.campaign);
  const source = { ...highway, status: 'Completed', verdict: 'FAIL', finishedAt: timestamp };
  operations.runLists.set(ids.campaign, [{ ...rain, status: 'Completed', verdict: 'PASS', finishedAt: timestamp }, source]);
  operations.results.set(source.id, { hasVideo: true });
  operations.rerunStatus = 'Claimed';

  await openQueue(page);
  const highwayRows = page.getByRole('row').filter({ hasText: 'Highway braking' });
  await highwayRows.getByRole('button', { name: 'Inspect', exact: true }).click();
  await expect(resultPanel(page)).toContainText(source.id);
  const runsPath = `/api/v1/campaigns/${ids.campaign}/runs`;
  const priorReads = operations.matching('GET', runsPath).length;
  const path = rerunPath(ids.campaign, source.id);
  const posted = page.waitForResponse(response =>
    response.request().method() === 'POST' && new URL(response.url()).pathname === path);
  await highwayRows.getByRole('button', { name: 'Rerun run', exact: true }).click();
  const response = await posted;
  expect(response.status()).toBe(201);
  const next = await response.json();
  expect(next).toMatchObject({ campaignId: ids.campaign, previousRunId: source.id, status: 'Claimed', attempt: 2, isCurrent: true });

  const claimed = highwayRows.filter({ has: page.getByRole('cell', { name: 'Claimed', exact: true }) });
  await expect(claimed).toContainText('Attempt 2');
  await expect.poll(() => operations.matching('GET', runsPath).length).toBeGreaterThan(priorReads);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(resultPanel(page)).toContainText(next.id);
  const previous = highwayRows.filter({ hasText: 'Previous attempt' });
  await expect(previous).toContainText('FAIL');
  await resultPanel(page).getByRole('button', { name: 'Previous run', exact: true }).click();
  await expect(resultPanel(page)).toContainText(source.id);
  await expect(resultPanel(page).getByRole('button', { name: 'Watch camera video', exact: true })).toBeEnabled();
  expect(operations.matching('POST', path)).toHaveLength(1);
});

test('shows that an unfinished run cannot be rerun without sending a mutation', async ({ workspace: page, operations }) => {
  operations.queue();
  await openQueue(page);
  await rainRows(page).getByRole('button', { name: 'Rerun run', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('This run has not finished yet. Wait until it ends before rerunning.');
  expect(operations.matching('POST', rerunPath(ids.campaign, runIds.rain))).toHaveLength(0);
  await expect(rainRows(page)).toHaveCount(1);
});

for (const superseded of [false, true]) {
  test(`shows the backend conflict if the selected run became ${superseded ? 'superseded' : 'active'} without creating another attempt`, async ({ workspace: page, operations }) => {
    operations.queue();
    const [rain, highway] = operations.runs(ids.campaign);
    const completed = { ...rain, status: 'Completed', verdict: 'FAIL' };
    operations.runLists.set(ids.campaign, [completed, highway]);
    await openQueue(page);
    await expect(rainRows(page)).toContainText('Completed');

    const backendRuns = superseded
      ? [{ ...completed, isCurrent: false }, highway, {
        ...rain, id: '00000000-0000-4000-8000-000000000509', attempt: 2, previousRunId: rain.id,
      }]
      : [{ ...rain, status: 'Running' }, highway];
    operations.runLists.set(ids.campaign, backendRuns);
    const path = rerunPath(ids.campaign, rain.id);
    const response = page.waitForResponse(candidate => candidate.request().method() === 'POST' && new URL(candidate.url()).pathname === path);
    await rainRows(page).getByRole('button', { name: 'Rerun run', exact: true }).click();
    expect((await response).status()).toBe(409);
    await expect(page.getByRole('alert')).toContainText(superseded ? supersededRerun : unfinishedRerun);
    expect(operations.matching('POST', path)).toHaveLength(1);
    expect(operations.runs(ids.campaign)).toEqual(backendRuns);
    await expect(rainRows(page)).toHaveCount(superseded ? 2 : 1);
    if (superseded) {
      await expect(rainRows(page).filter({ hasText: 'Previous attempt' }).getByRole('button', { name: 'Rerun run', exact: true })).toHaveCount(0);
    } else {
      await expect(rainRows(page)).toContainText('Running');
    }
  });
}

test('reports a backend without single-run rerun and does not rerun the campaign', async ({ workspace: page, operations }) => {
  await openQueue(page);
  await page.getByRole('button', { name: 'Completed campaign', exact: true }).click();
  const path = rerunPath(ids.completed, runIds.completed);
  operations.failNext('POST', path, 405, 'Method Not Allowed');
  await rainRows(page).getByRole('button', { name: 'Rerun run', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Single-run rerun is unavailable on this backend.');
  await expect(page.getByRole('status').filter({ hasText: 'New run attempt created.' })).toHaveCount(0);
  await expect(rainRows(page)).toHaveCount(1);
  expect(operations.matching('POST', path)).toHaveLength(1);
  expect(operations.matching('POST', campaignActionPath(ids.completed, 'rerun'))).toHaveLength(0);
});

test('rejects a successful response for a different scenario version and iteration', async ({ workspace: page, operations }) => {
  operations.queue();
  const [rain, highway] = operations.runs(ids.campaign);
  const source = { ...rain, status: 'Completed', verdict: 'FAIL' };
  operations.runLists.set(ids.campaign, [source, highway]);
  await openQueue(page);
  await expect(resultPanel(page)).toContainText(source.id);
  const path = rerunPath(ids.campaign, source.id);
  await page.route(`**${path}`, route => route.fulfill({ json: {
    ...source, id: '00000000-0000-4000-8000-000000000509', previousRunId: source.id, status: 'Queued', verdict: null,
    scenarioVersionId: highway.scenarioVersionId, iteration: 2, attempt: 2, isCurrent: true,
  } }), { times: 1 });
  const response = page.waitForResponse(candidate => candidate.request().method() === 'POST' && new URL(candidate.url()).pathname === path);
  await rainRows(page).getByRole('button', { name: 'Rerun run', exact: true }).click();
  expect((await response).ok()).toBe(true);
  await expect(page.getByRole('alert')).toContainText('The backend did not return a new attempt linked to this run.');
  await expect(page.getByRole('status').filter({ hasText: 'New run attempt created.' })).toHaveCount(0);
  await expect(rainRows(page)).toHaveCount(1);
  await expect(rainRows(page)).toContainText('Completed');
  await expect(resultPanel(page).locator('.ops-verdict.large')).toHaveText('FAIL');
});

test.describe('read-only workspace role', () => {
  test.use({ devRole: 'TEST_REVIEWER' });

  test('reviewer can inspect runs and has no rerun action', async ({ workspace: page, operations }) => {
    await openSection(page, 'Run results');
    await page.getByRole('button', { name: 'Completed campaign', exact: true }).click();
    const row = rainRows(page);
    await expect(row.getByRole('button', { name: 'Inspect', exact: true })).toBeVisible();
    await expect(row).toContainText('Completed');
    await expect(page.getByRole('button', { name: 'Rerun run', exact: true })).toHaveCount(0);
    expect(operations.matching('POST', rerunPath(ids.completed, runIds.completed))).toHaveLength(0);
  });
});
