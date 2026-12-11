import type { Page, Request, Route, TestInfo } from '@playwright/test';
import type { OracleConfig, RunResult } from '../../src/services/teamOperations';
import { test, expect, ids, runIds, timestamp, openSection, campaignRow, resultPanel, videoPath } from './operations.fixtures';

test.use({ devRole: 'TEST_ENGINEER', viewport: { width: 1440, height: 1000 } });

const baseline: OracleConfig = {
  id: '00000000-0000-4000-8000-000000000801', version: 1, name: 'Campaign baseline', description: null,
  speedingToleranceKmh: 3, speedingMinDurationS: 2, freezingMaxStillS: 5, ttcThresholdS: 1.5,
  routeGoalToleranceM: 3, createdAt: timestamp,
};
const alternative: OracleConfig = {
  ...baseline, id: '00000000-0000-4000-8000-000000000802', version: 2, name: 'Alternative Oracle', ttcThresholdS: 0.5,
};
const original: RunResult['evaluations'][number] = {
  id: '00000000-0000-4000-8000-000000000811', oracleConfigId: baseline.id, oracleVersion: baseline.version,
  verdict: 'FAIL', errorReason: null, evaluatedAt: timestamp,
  violations: [{
    id: '00000000-0000-4000-8000-000000000812', check: 'Minimum TTC', severity: 'Critical',
    t: 4.25, durationS: null, details: { measuredTtcS: 0.8 },
  }],
};
const reevaluation: RunResult['evaluations'][number] = {
  id: '00000000-0000-4000-8000-000000000821', oracleConfigId: alternative.id, oracleVersion: alternative.version,
  verdict: 'PASS', errorReason: null, evaluatedAt: '2026-10-28T08:10:00Z', violations: [],
};
const recording = '{"kind":"end","t":6,"outcome":"COMPLETED"}';
const evaluationsPath = `/api/v1/runs/${runIds.completed}/evaluations`;
const isReevaluation = (request: Request) => request.method() === 'POST' && new URL(request.url()).pathname === evaluationsPath;

test.beforeEach(async ({ page, backend, operations }) => {
  backend.campaigns.get(ids.completed)!.oracleConfigId = baseline.id;
  const [run] = operations.runs(ids.completed);
  operations.runLists.set(ids.completed, [{ ...run, verdict: original.verdict }]);
  operations.results.set(runIds.completed, { hasVideo: true, evaluations: [original] });
  operations.recordings.set(runIds.completed, recording);
  await page.route('**/api/v1/oracle-configs', route => route.fulfill({ json: [baseline, alternative] }));
});

async function openCompletedRun(page: Page, section = 'Campaigns') {
  await openSection(page, section);
  const button = section === 'Campaigns' ? 'Runs' : 'Completed campaign';
  await campaignRow(page, 'Completed campaign').getByRole('button', { name: button, exact: true }).click();
  const result = resultPanel(page);
  await expect(result).toContainText(runIds.completed);
  return result;
}

async function chooseAlternative(page: Page) {
  const result = resultPanel(page);
  await result.getByText('Reevaluate this run', { exact: true }).click();
  await result.getByRole('combobox', { name: 'Oracle configuration for reevaluation', exact: true }).selectOption(alternative.id);
  return result.getByRole('button', { name: 'Reevaluate run', exact: true });
}

async function holdReevaluation(page: Page, respond: (route: Route) => Promise<void>) {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route(`**${evaluationsPath}`, async route => {
    await gate;
    await respond(route);
  });
  return release;
}

async function attachResult(page: Page, testInfo: TestInfo, name: string) {
  const path = testInfo.outputPath(`${name}.png`);
  await resultPanel(page).screenshot({ path, animations: 'disabled' });
  await testInfo.attach(name, { path, contentType: 'image/png' });
}

test('Flow 3 saves an alternative Oracle evaluation while retaining the original verdict, violations and artifacts', async ({ workspace: page, operations }, testInfo) => {
  const result = await openCompletedRun(page);
  const cards = result.locator('.ops-evaluation');
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('Minimum TTC');
  await expect(result.locator('.ops-verdict.large')).toHaveText('FAIL');
  await result.getByRole('button', { name: 'View telemetry log', exact: true }).click();
  await expect(result.getByLabel('Raw telemetry log')).toHaveText(recording);

  const release = await holdReevaluation(page, async route => {
    operations.results.set(runIds.completed, { ...operations.result(runIds.completed), evaluations: [reevaluation, original] });
    await route.fulfill({ json: operations.result(runIds.completed) });
  });
  try {
    const submit = await chooseAlternative(page);
    const request = page.waitForRequest(isReevaluation);
    const response = page.waitForResponse(value => isReevaluation(value.request()));
    await submit.click();
    const posted = await request;
    expect(posted.postDataJSON()).toEqual({ oracleConfigId: alternative.id });
    expect(posted.headers()['x-asx-dev-role']).toBe('TEST_ENGINEER');
    await expect(result.getByRole('button', { name: 'Reevaluating…', exact: true })).toBeDisabled();
    await expect(cards).toHaveCount(1);

    release();
    expect((await response).status()).toBe(200);
    await expect(result.getByRole('status').filter({ hasText: 'Oracle reevaluation saved.' })).toBeVisible();
    await expect(cards.getByRole('heading')).toHaveText(['Oracle v2', 'Oracle v1']);
    await expect(cards.nth(0).locator('.ops-verdict')).toHaveText('PASS');
    await expect(cards.nth(0)).toContainText(alternative.id);
    await expect(cards.nth(0)).toContainText('No violations were reported');
    await expect(cards.nth(1).locator('.ops-verdict')).toHaveText('FAIL');
    await expect(cards.nth(1)).toContainText(baseline.id);
    await expect(cards.nth(1)).toContainText('Minimum TTC');
    await expect(cards.nth(1)).toContainText('4.25 s');
    await expect(result.locator('.ops-verdict.large')).toHaveText('FAIL');
    await expect(result.getByLabel('Raw telemetry log')).toHaveText(recording);
    await result.getByRole('button', { name: 'Hide telemetry log', exact: true }).click();

    await result.getByRole('button', { name: 'Watch camera video', exact: true }).click();
    const video = page.getByRole('dialog', { name: 'CARLA camera evidence' });
    await expect(video).toContainText(runIds.completed);
    await expect(video.locator('video')).toHaveAttribute('src', /^blob:/);
    await video.getByRole('button', { name: 'Close video', exact: true }).click();
    expect(operations.matching('GET', videoPath(runIds.completed))).toHaveLength(1);
    await attachResult(page, testInfo, 'flow3-reevaluation-history');
  } finally {
    release();
  }
});

test('Flow 3 explains missing telemetry without replacing the existing result', async ({ workspace: page, operations }, testInfo) => {
  operations.recordings.delete(runIds.completed);
  await page.route(`**${evaluationsPath}`, route => route.fulfill({
    status: 409, json: { title: 'Run cannot be reevaluated', detail: 'Recorded telemetry file is missing.', code: 'TELEMETRY_MISSING', status: 409 },
  }));
  const result = await openCompletedRun(page);
  const submit = await chooseAlternative(page);
  const response = page.waitForResponse(value => isReevaluation(value.request()));
  await submit.click();
  expect((await response).status()).toBe(409);
  await expect(result.getByRole('alert')).toContainText('The telemetry file for this run is missing. Reevaluation requires the original recording.');
  await expect(result.getByRole('status').filter({ hasText: 'Oracle reevaluation saved.' })).toHaveCount(0);
  await expect(result.locator('.ops-verdict.large')).toHaveText('FAIL');
  await expect(result.locator('.ops-evaluation')).toHaveCount(1);
  await expect(result.locator('.ops-evaluation')).toContainText('Minimum TTC');
  await expect(result.getByRole('button', { name: 'Watch camera video', exact: true })).toBeEnabled();
  expect(operations.result(runIds.completed).evaluations).toEqual([original]);
  await attachResult(page, testInfo, 'flow3-reevaluation-missing-telemetry');
});

test.describe('as Administrator', () => {
  test.use({ devRole: 'ADMIN' });

  test('Flow 3 does not show a completed reevaluation on a different run selected while it was pending', async ({ workspace: page, operations }) => {
    operations.queue();
    const release = await holdReevaluation(page, async route => {
      operations.results.set(runIds.completed, { ...operations.result(runIds.completed), evaluations: [reevaluation, original] });
      await route.fulfill({ json: operations.result(runIds.completed) });
    });
    try {
      const result = await openCompletedRun(page);
      const submit = await chooseAlternative(page);
      const request = page.waitForRequest(isReevaluation);
      await submit.click();
      expect((await request).headers()['x-asx-dev-role']).toBe('ADMIN');
      await campaignRow(page).getByRole('button', { name: 'Safety regression', exact: true }).click();
      await expect(result).toContainText(runIds.rain);

      const response = page.waitForResponse(value => isReevaluation(value.request()));
      release();
      await (await response).finished();
      await page.evaluate(() => new Promise<void>(resolve =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      await expect(result).toContainText(runIds.rain);
      await expect(result.locator('.ops-evaluation')).toHaveCount(0);
      await expect(result.getByRole('status').filter({ hasText: 'Oracle reevaluation saved.' })).toHaveCount(0);

      await campaignRow(page, 'Completed campaign').getByRole('button', { name: 'Completed campaign', exact: true }).click();
      await expect(result.locator('.ops-evaluation').getByRole('heading')).toHaveText(['Oracle v2', 'Oracle v1']);
    } finally {
      release();
    }
  });
});

test.describe('as Test Reviewer', () => {
  test.use({ devRole: 'TEST_REVIEWER' });

  test('Flow 3 retains read-only history without offering reevaluation', async ({ workspace: page }) => {
    const result = await openCompletedRun(page, 'Run results');
    await expect(result.locator('.ops-evaluation')).toContainText('Minimum TTC');
    await expect(result.getByText('Reevaluate this run', { exact: true })).toHaveCount(0);
  });
});
