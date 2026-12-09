import type { Page } from '@playwright/test';
import {
  test, expect, ids, runIds, timestamp, rerunPath, telemetryPath, videoPath, campaignActionPath,
  openQueue, campaignRow, resultPanel,
} from './operations.fixtures';

test.use({ devRole: 'TEST_ENGINEER' });

const rainLog = '{"type":"end","outcome":"COMPLETED","record":"rain evidence"}\n';
const highwayLog = '{"type":"end","outcome":"COMPLETED","record":"highway evidence"}\n';
const inFlightRunId = '00000000-0000-4000-8000-000000000590';

function runRow(page: Page, scenario: string, status?: string) {
  const rows = page.getByRole('row')
    .filter({ hasText: scenario })
    .filter({ has: page.getByRole('button', { name: 'Inspect', exact: true }) });
  return status ? rows.filter({ has: page.getByRole('cell', { name: status, exact: true }) }) : rows;
}

function viewLog(page: Page) {
  return resultPanel(page).getByRole('button', { name: 'View telemetry log', exact: true });
}

test('TU08 cancels queued attempts immediately and waits for the worker to stop an in-flight run', async ({ workspace: page, backend, operations }) => {
  operations.queue();
  const [rain, highway] = operations.runs(ids.campaign);
  Object.assign(backend.campaigns.get(ids.campaign)!, { status: 'Running', runCount: 3 });
  operations.runLists.set(ids.campaign, [
    { ...rain, status: 'Completed', verdict: 'PASS', finishedAt: timestamp },
    highway,
    { ...highway, id: inFlightRunId, iteration: 2, status: 'Running', startedAt: timestamp },
  ]);
  operations.results.set(runIds.rain, { hasVideo: true });
  operations.recordings.set(runIds.rain, rainLog);
  await page.clock.install();
  await openQueue(page);
  await expect(resultPanel(page)).toContainText(runIds.rain);
  await viewLog(page).click();
  await expect(page.getByLabel('Raw telemetry log')).toHaveText(rainLog.trim());

  const cancel = campaignRow(page).getByRole('button', { name: 'Cancel campaign', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Cancel campaign?' });
  const path = campaignActionPath(ids.campaign, 'cancel');
  await cancel.click();
  await dialog.getByRole('button', { name: 'Keep campaign', exact: true }).click();
  expect(operations.matching('POST', path)).toHaveLength(0);
  const requestReceived = page.waitForRequest(request => request.method() === 'POST' && new URL(request.url()).pathname === path);
  await cancel.click();
  await dialog.getByRole('button', { name: 'Confirm cancellation', exact: true }).click();
  const request = await requestReceived;
  expect(request.postData()).toBeNull();
  expect(request.headers()['x-asx-dev-role']).toBe('TEST_ENGINEER');

  await expect(campaignRow(page)).toContainText('Cancelled');
  await expect(runRow(page, 'Highway braking', 'Cancelled')).toContainText('Not evaluated');
  const inFlightRun = runRow(page, 'Highway braking')
    .filter({ has: page.getByRole('cell', { name: '2', exact: true }) });
  const waiting = page.getByRole('status').filter({ hasText: 'Waiting for worker confirmation.' });
  await expect(waiting).toBeVisible();
  await expect(inFlightRun.getByRole('cell', { name: 'Running', exact: true })).toBeVisible();
  await expect(inFlightRun).toContainText('Waiting for worker to stop');
  await expect(runRow(page, 'Rain crossing', 'Completed')).toContainText('PASS');
  await expect(resultPanel(page)).toContainText(runIds.rain);
  await expect(resultPanel(page).locator('.ops-verdict.large')).toHaveText('PASS');
  await expect(page.getByLabel('Raw telemetry log')).toHaveText(rainLog.trim());

  await inFlightRun.getByRole('button', { name: 'Inspect', exact: true }).click();
  await expect(resultPanel(page)).toContainText(inFlightRunId);
  await expect(resultPanel(page)).toContainText('Waiting for the worker to confirm that this run has stopped.');
  const stoppedLog = '{"kind":"end","outcome":"CANCELLED"}';
  operations.recordings.set(inFlightRunId, stoppedLog);
  operations.results.set(inFlightRunId, { outcome: 'CANCELLED', telemetryReceivedAt: timestamp });
  operations.runLists.set(ids.campaign, operations.runs(ids.campaign).map(run =>
    run.id === inFlightRunId ? { ...run, status: 'Cancelled', finishedAt: timestamp } : run));
  await page.clock.fastForward(16_000);
  await expect(inFlightRun.getByRole('cell', { name: 'Cancelled', exact: true })).toBeVisible();
  await expect(waiting).toHaveCount(0);
  await expect(resultPanel(page)).toContainText('The worker confirmed this run was stopped.');
  await viewLog(page).click();
  await expect(page.getByLabel('Raw telemetry log')).toHaveText(stoppedLog);

  await runRow(page, 'Rain crossing', 'Completed').getByRole('button', { name: 'Inspect', exact: true }).click();
  await expect(resultPanel(page)).toContainText(runIds.rain);
  await expect(resultPanel(page).locator('.ops-verdict.large')).toHaveText('PASS');
  await viewLog(page).click();
  await expect(page.getByLabel('Raw telemetry log')).toHaveText(rainLog.trim());
  await resultPanel(page).getByRole('button', { name: 'Watch camera video', exact: true }).click();
  const video = page.getByRole('dialog', { name: 'CARLA camera evidence' });
  await expect(video.locator('video')).toHaveAttribute('src', /^blob:/);
  await video.getByRole('button', { name: 'Close video', exact: true }).click();
  expect(operations.matching('GET', videoPath(runIds.rain))).toHaveLength(1);
  expect(operations.matching('POST', path)).toHaveLength(1);
  await expect(campaignRow(page).getByRole('button', { name: 'Rerun…', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Rerun run', exact: true })).toHaveCount(0);

  await campaignRow(page, 'Completed campaign').getByRole('button', { name: 'Completed campaign', exact: true }).click();
  await expect(resultPanel(page)).toContainText(runIds.completed);
  const retryPath = rerunPath(ids.completed, runIds.completed);
  const retried = page.waitForResponse(response =>
    response.request().method() === 'POST' && new URL(response.url()).pathname === retryPath);
  await runRow(page, 'Rain crossing', 'Completed').getByRole('button', { name: 'Rerun run', exact: true }).click();
  expect((await retried).status()).toBe(201);
  await expect(runRow(page, 'Rain crossing', 'Queued')).toContainText('Attempt 2');
});

test('campaign rerun links new queued attempts to the retained results and artifacts', async ({ workspace: page, operations }) => {
  operations.recordings.set(runIds.completed, rainLog);
  operations.results.set(runIds.completed, { hasVideo: true });
  await openQueue(page);
  await campaignRow(page, 'Completed campaign').getByRole('button', { name: 'Completed campaign', exact: true }).click();
  await expect(resultPanel(page)).toContainText(runIds.completed);
  await campaignRow(page, 'Completed campaign').getByRole('button', { name: 'Rerun…', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Rerun campaign?' });
  await dialog.getByRole('checkbox', { name: 'I want to create another attempt and keep the existing evidence.', exact: true }).check();
  await dialog.getByRole('button', { name: 'Queue a new attempt', exact: true }).click();
  await expect(runRow(page, 'Rain crossing', 'Queued')).toContainText('Attempt 2');
  const previous = runRow(page, 'Rain crossing').filter({ hasText: 'Previous attempt' });
  await expect(previous).toContainText('Completed');
  await expect(previous).toContainText('PASS');
  await runRow(page, 'Rain crossing', 'Queued').getByRole('button', { name: 'Inspect', exact: true }).click();
  const retry = operations.runs(ids.completed).find(run => run.previousRunId === runIds.completed)!;
  await expect(resultPanel(page)).toContainText(retry.id);
  await expect(resultPanel(page)).toContainText('No video has been uploaded for this run.');
  await expect(resultPanel(page)).toContainText('No telemetry log has been uploaded for this run.');
  await expect(viewLog(page)).toBeDisabled();

  await resultPanel(page).getByRole('button', { name: 'Previous run', exact: true }).click();
  await expect(resultPanel(page)).toContainText(runIds.completed);
  await expect(resultPanel(page).locator('.ops-verdict.large')).toHaveText('PASS');
  await viewLog(page).click();
  await expect(page.getByLabel('Raw telemetry log')).toHaveText(rainLog.trim());
  await expect(resultPanel(page).getByRole('button', { name: 'Watch camera video', exact: true })).toBeEnabled();
  await resultPanel(page).getByRole('button', { name: 'Newer run', exact: true }).click();
  await expect(resultPanel(page)).toContainText(retry.id);
  await expect(page.getByLabel('Raw telemetry log')).toHaveCount(0);
  expect(operations.matching('POST', campaignActionPath(ids.completed, 'rerun'))).toHaveLength(1);
});

for (const failure of [false, true]) {
  test(`a late telemetry ${failure ? 'error' : 'result'} cannot replace the current run log`, async ({ workspace: page, operations }) => {
    operations.queue();
    operations.results.set(runIds.rain, { telemetryReceivedAt: timestamp });
    operations.results.set(runIds.highway, { telemetryReceivedAt: timestamp });
    operations.recordings.set(runIds.rain, rainLog);
    operations.recordings.set(runIds.highway, highwayLog);
    const oldLog = operations.holdNext('GET', telemetryPath(runIds.rain));
    if (failure) operations.failNext('GET', telemetryPath(runIds.rain), 503, 'Old telemetry request failed.');
    await openQueue(page);
    await expect(resultPanel(page)).toContainText(runIds.rain);
    await viewLog(page).click();
    await oldLog.received;
    await expect(resultPanel(page)).toContainText('Loading telemetry log…');

    await runRow(page, 'Highway braking').getByRole('button', { name: 'Inspect', exact: true }).click();
    await expect(resultPanel(page)).toContainText(runIds.highway);
    await viewLog(page).click();
    await expect(page.getByLabel('Raw telemetry log')).toHaveText(highwayLog.trim());
    await oldLog.release();
    await expect(page.getByLabel('Raw telemetry log')).toHaveText(highwayLog.trim());
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(operations.matching('GET', telemetryPath(runIds.highway))[0].headers()['x-asx-dev-role']).toBe('TEST_ENGINEER');
  });
}

test('telemetry missing from storage has a separate availability message', async ({ workspace: page, operations }) => {
  operations.queue();
  await openQueue(page);
  await expect(resultPanel(page)).toContainText('No telemetry log has been uploaded for this run.');
  await expect(viewLog(page)).toBeDisabled();
  expect(operations.matching('GET', telemetryPath(runIds.rain))).toHaveLength(0);

  operations.results.set(runIds.highway, { telemetryReceivedAt: timestamp });
  await runRow(page, 'Highway braking').getByRole('button', { name: 'Inspect', exact: true }).click();
  await viewLog(page).click();
  await expect(resultPanel(page)).toContainText('The telemetry log for this run is unavailable.');
  await expect(page.getByLabel('Raw telemetry log')).toHaveCount(0);
});
