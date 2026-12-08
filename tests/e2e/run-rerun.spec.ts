import type { Page } from '@playwright/test';
import { test, expect, ids, runIds, timestamp, openQueue, openSection, rerunPath, resultPanel, unfinishedRerun, campaignActionPath } from './operations.fixtures';

test.use({ devRole: 'TEST_ENGINEER' });

function rainRows(page: Page) {
  return page.getByRole('row').filter({ hasText: 'Rain crossing' });
}

test('reruns only the selected run and links the new attempt to retained evidence', async ({ workspace: page, operations }) => {
  operations.queue();
  const [rain, highway] = operations.runs(ids.campaign);
  const source = { ...rain, iteration: 3, seed: 102, status: 'Completed', verdict: 'FAIL', startedAt: timestamp, finishedAt: timestamp };
  operations.runLists.set(ids.campaign, [source, highway]);
  operations.results.set(source.id, {
    hasVideo: true,
    evaluations: [{
      id: 'first-evaluation', oracleConfigId: 'oracle-config', oracleVersion: 1, verdict: 'FAIL', errorReason: null, evaluatedAt: timestamp,
      violations: [{ id: 'first-violation', check: 'Collision', severity: 'Critical', t: 4, durationS: null, details: {} }],
    }],
  });

  await openQueue(page);
  await expect(resultPanel(page)).toContainText(source.id);
  await expect(resultPanel(page).locator('.ops-evaluation')).toContainText('Collision');
  const path = rerunPath(source.id);
  const held = operations.holdNext('POST', path);
  const rerun = rainRows(page).getByRole('button', { name: 'Rerun run', exact: true });
  await rerun.click();
  const post = await held.received;
  expect(post.postData()).toBeNull();
  expect(post.headers()['x-asx-dev-role']).toBe('TEST_ENGINEER');
  await expect(rerun).toBeDisabled();
  await expect(rainRows(page)).toHaveCount(1);
  const response = page.waitForResponse(candidate => candidate.request() === post);
  await held.release();
  const queuedRun = await (await response).json();
  expect(queuedRun).toMatchObject({
    campaignId: source.campaignId, scenarioVersionId: source.scenarioVersionId, sortOrder: source.sortOrder,
    iteration: 3, seed: 102, attempt: 2, previousRunId: source.id, isCurrent: true,
    status: 'Queued', verdict: null, startedAt: null, finishedAt: null,
  });
  expect(queuedRun.id).not.toBe(source.id);

  await expect(page.getByRole('status').filter({ hasText: 'New run attempt created.' })).toBeVisible();
  await expect(rainRows(page)).toHaveCount(2);
  const previous = rainRows(page).filter({ hasText: 'Previous attempt' });
  const next = rainRows(page).filter({ has: page.getByRole('cell', { name: 'Queued', exact: true }) });
  await expect(previous).toContainText('FAIL');
  await expect(previous).toContainText('Attempt 1');
  await expect(previous.getByRole('cell', { name: '102', exact: true })).toBeVisible();
  await expect(previous.getByRole('button', { name: 'Rerun run', exact: true })).toHaveCount(0);
  await expect(next).toContainText('Attempt 2');
  await expect(next.getByRole('cell', { name: '102', exact: true })).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: 'Highway braking' })).toHaveCount(1);
  expect(operations.runs(ids.campaign).find(run => run.id === highway.id)).toEqual(highway);
  expect(operations.matching('POST', path)).toHaveLength(1);
  expect(operations.matching('POST', campaignActionPath(ids.campaign, 'rerun'))).toHaveLength(0);

  await next.getByRole('button', { name: 'Inspect', exact: true }).click();
  const result = resultPanel(page);
  await expect(result).toContainText(queuedRun.id);
  await expect(result.locator('.ops-verdict.large')).toHaveText('Awaiting oracle');
  await expect(result.locator('.ops-evaluation')).toHaveCount(0);
  await result.getByRole('button', { name: /^Previous run/ }).click();
  await expect(result.locator('.ops-verdict.large')).toHaveText('FAIL');
  await expect(result.locator('.ops-evaluation')).toContainText('Collision');
  await expect(result.getByRole('button', { name: 'Watch camera video', exact: true })).toBeEnabled();
  await result.getByRole('button', { name: /^Newer run/ }).click();
  await expect(result.locator('.ops-verdict.large')).toHaveText('Awaiting oracle');
});

test('shows that an unfinished run cannot be rerun without sending a mutation', async ({ workspace: page, operations }) => {
  operations.queue();
  await openQueue(page);
  await rainRows(page).getByRole('button', { name: 'Rerun run', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('This run has not finished yet. Wait until it ends before rerunning.');
  expect(operations.matching('POST', rerunPath(runIds.rain))).toHaveLength(0);
  await expect(rainRows(page)).toHaveCount(1);
});

test('shows the backend conflict if the inspected run is no longer eligible', async ({ workspace: page, operations }) => {
  operations.queue();
  const [rain, highway] = operations.runs(ids.campaign);
  operations.runLists.set(ids.campaign, [{ ...rain, status: 'Completed', verdict: 'FAIL' }, highway]);
  await openQueue(page);
  await expect(rainRows(page)).toContainText('Completed');
  operations.runLists.set(ids.campaign, [{ ...rain, status: 'Running' }, highway]);
  const path = rerunPath(runIds.rain);
  const response = page.waitForResponse(candidate => candidate.request().method() === 'POST' && new URL(candidate.url()).pathname === path);
  await rainRows(page).getByRole('button', { name: 'Rerun run', exact: true }).click();
  expect((await response).status()).toBe(409);
  await expect(page.getByRole('alert')).toContainText(unfinishedRerun);
  expect(operations.matching('POST', path)).toHaveLength(1);
  expect(operations.runs(ids.campaign)).toHaveLength(2);
  await expect(rainRows(page)).toHaveCount(1);
});

test('reports a backend without single-run rerun and does not rerun the campaign', async ({ workspace: page, operations }) => {
  await openQueue(page);
  await page.getByRole('button', { name: 'Completed campaign', exact: true }).click();
  const path = rerunPath(runIds.completed);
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
  const path = rerunPath(source.id);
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
    expect(operations.matching('POST', rerunPath(runIds.completed))).toHaveLength(0);
  });
});
