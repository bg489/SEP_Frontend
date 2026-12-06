import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { test, expect, openQueue, resultPanel, runIds, telemetryPath, timestamp } from './operations.fixtures';

test.use({ devRole: 'TEST_ENGINEER' });

function recording(runId: string) {
  const actor = { id: 101, type: 'vehicle', x: 30, y: 0, vx: 0, vy: 0, extent: { x: 2, y: 1 } };
  return [
    { kind: 'header', format: 'asx.telemetry/1', run_id: runId, ego_extent: { x: 2, y: 1 } },
    { kind: 'tick', t: 0, post_stop: false, ego: { x: 0, y: 0, vx: 10, vy: 0 }, actors: [actor] },
    { kind: 'tick', t: 1, post_stop: false, ego: { x: 10, y: 0, vx: 10, vy: 0 }, actors: [actor] },
    { kind: 'event', t: 1.25, type: 'collision', post_stop: false },
    { kind: 'tick', t: 1.5, post_stop: true, ego: { x: 25, y: 0, vx: 22, vy: 0 }, actors: [actor] },
    { kind: 'event', t: 1.75, type: 'lane_invasion', post_stop: true },
    { kind: 'end', t: 2, outcome: 'STOPPED_ON_VIOLATION' },
  ].map(row => JSON.stringify(row)).join('\n') + '\n';
}

const panel = (page: Page) => page.getByRole('region', { name: 'Run telemetry', exact: true });

async function openCompletedResult(page: Page) {
  await openQueue(page);
  await page.getByRole('button', { name: 'Completed campaign', exact: true }).click();
  await expect(resultPanel(page)).toContainText(runIds.completed);
}

test('TU04 previews measured metrics and event times and downloads original bytes without a second request', async ({ workspace: page, operations }) => {
  const path = telemetryPath(runIds.completed);
  const original = recording(runIds.completed);
  operations.recordings.set(runIds.completed, original);
  operations.results.set(runIds.completed, {
    evaluations: [{
      id: 'tu04-evaluation', oracleConfigId: 'fixture-config', oracleVersion: 1, verdict: 'FAIL',
      errorReason: null, evaluatedAt: timestamp,
      violations: [{ id: 'tu04-collision', check: 'collision', severity: 'Critical', t: 1.25, durationS: null, details: {} }],
    }],
  });
  await openCompletedResult(page);
  expect(operations.matching('GET', path)).toHaveLength(0);
  await panel(page).getByRole('button', { name: 'Load telemetry', exact: true }).click();
  await expect(panel(page)).toContainText('36 km/h');
  await expect(panel(page)).toContainText('10 m');
  await expect(panel(page)).toContainText('1.6 s');
  const events = panel(page).getByRole('table', { name: 'Recorded events' });
  await expect(events.getByRole('row', { name: /1.25 s collision/ })).toContainText('During run');
  await expect(events.getByRole('row', { name: /1.75 s lane_invasion/ })).toContainText('After stop');
  await expect(resultPanel(page).locator('.ops-evaluation')).toContainText('1.25 s');

  const downloading = page.waitForEvent('download');
  await panel(page).getByRole('button', { name: 'Download telemetry (NDJSON)', exact: true }).click();
  const file = await downloading;
  expect(file.suggestedFilename()).toBe(`telemetry-${runIds.completed}.ndjson`);
  expect(await readFile(await file.path(), 'utf8')).toBe(original);
  const requests = operations.matching('GET', path);
  expect(requests).toHaveLength(1);
  expect(requests[0].headers()['x-asx-dev-role']).toBe('TEST_ENGINEER');
});

test('TU04 handles a missing artifact and allows a retry', async ({ workspace: page, operations }) => {
  await openCompletedResult(page);
  await panel(page).getByRole('button', { name: 'Load telemetry', exact: true }).click();
  await expect(panel(page).getByRole('status')).toContainText('The telemetry file is unavailable for this run.');
  await expect(panel(page).getByRole('button', { name: 'Download telemetry (NDJSON)' })).toHaveCount(0);
  operations.recordings.set(runIds.completed, recording(runIds.completed));
  await panel(page).getByRole('button', { name: 'Retry loading telemetry', exact: true }).click();
  await expect(panel(page)).toContainText('36 km/h');
});

test('TU04 lets reviewers save a truncated recording without showing a misleading preview', async ({ workspace: page, operations }) => {
  const original = recording(runIds.completed);
  const truncated = original.slice(0, original.lastIndexOf('{"kind":"end"'));
  operations.recordings.set(runIds.completed, truncated);
  await openCompletedResult(page);
  await panel(page).getByRole('button', { name: 'Load telemetry', exact: true }).click();
  await expect(panel(page).getByRole('alert')).toContainText('telemetry recording is incomplete');
  await expect(panel(page).getByRole('table')).toHaveCount(0);
  const downloading = page.waitForEvent('download');
  await panel(page).getByRole('button', { name: 'Download telemetry (NDJSON)', exact: true }).click();
  expect(await readFile(await (await downloading).path(), 'utf8')).toBe(truncated);
});

test('TU04 ignores a late recording after switching to a run without an artifact', async ({ workspace: page, operations }) => {
  operations.queue();
  operations.results.set(runIds.rain, { telemetryReceivedAt: timestamp });
  operations.recordings.set(runIds.rain, recording(runIds.rain));
  await openQueue(page);
  await expect(resultPanel(page)).toContainText(runIds.rain);
  const old = operations.holdNext('GET', telemetryPath(runIds.rain));
  await panel(page).getByRole('button', { name: 'Load telemetry', exact: true }).click();
  await old.received;
  await expect(panel(page).getByRole('status')).toContainText('Loading telemetry');
  await page.getByRole('row').filter({ hasText: 'Highway braking' }).getByRole('button', { name: 'Inspect', exact: true }).click();
  await expect(resultPanel(page)).toContainText(runIds.highway);
  await expect(panel(page)).toContainText('No telemetry was recorded for this run.');
  await old.release();
  await expect(panel(page)).toContainText('No telemetry was recorded for this run.');
  await expect(panel(page).getByRole('table')).toHaveCount(0);
  await expect(panel(page).getByRole('button')).toHaveCount(0);
  expect(operations.matching('GET', telemetryPath(runIds.highway))).toHaveLength(0);
});
