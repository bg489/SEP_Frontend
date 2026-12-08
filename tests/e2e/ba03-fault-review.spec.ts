import { test, expect, ids } from './fixtures';

test.use({ devRole: 'TEST_REVIEWER' });

test('BA03 saves a correction and opens the exact historical run', async ({ workspace: page }) => {
  const faultId = '00000000-0000-4000-8000-000000000611';
  const currentRunId = '00000000-0000-4000-8000-000000000612';
  const historicalRunId = '00000000-0000-4000-8000-000000000613';
  const analysisPath = `/api/v1/campaigns/${ids.campaign}/failure-analysis`;
  const faultPath = `${analysisPath}/faults/${faultId}`;
  const date = '2026-12-05T07:00:00Z';
  const fault = {
    faultId, rootScenarioId: ids.rain, rootScenarioCode: 'SCN-BA03', rootScenarioName: 'Reviewed root scenario',
    check: 'collision', runIds: [currentRunId], firstDetectedRunId: currentRunId, firstT: 2, explanation: null,
    report: null, needsAdditionalVerification: false, status: 'verified', similarRunIds: [],
    classification: null as string | null, classificationNote: null as string | null,
    classifiedBy: null as string | null, classifiedAt: null as string | null,
  };
  const analysis = {
    analysisId: '00000000-0000-4000-8000-000000000614', campaignId: ids.campaign,
    campaignCode: 'CMP-BA03', campaignName: 'Safety regression', step: 'verified',
    runsJudged: 1, passCount: 0, failCount: 1, errorExcluded: 0, pendingCount: 0,
    summary: 'One fault to review', reviewNote: null, features: [], faults: [fault], effectiveness: null,
  };
  await page.route('**/api/v1/campaigns/*/failure-analysis', route => route.fulfill({
    json: { ...analysis, campaignId: route.request().url().split('/').at(-2) },
  }));
  const mutations: unknown[] = [];
  await page.route(`**${faultPath}`, route => {
    expect(route.request().method()).toBe('PATCH');
    const { classification, note } = route.request().postDataJSON();
    mutations.push({ classification, note });
    Object.assign(fault, { classification, classificationNote: note, classifiedBy: '00000000-0000-4000-8000-000000000615', classifiedAt: date });
    return route.fulfill({ json: analysis });
  });
  await page.route(url => url.pathname === `${faultPath}/prior-runs` && url.searchParams.get('limit') === '10', route => route.fulfill({
    json: { faultId, check: 'collision', limit: 10, runs: [
      { runId: historicalRunId, score: 0.75, finishedAt: date, eventTimes: [2.5],
        evidenceUrl: `/api/v1/runs/${historicalRunId}/result`, videoUrl: null },
    ] },
  }));
  await page.route(`**/api/v1/runs/${historicalRunId}/result`, route => route.fulfill({
    json: { runId: historicalRunId, campaignId: ids.completed, scenarioName: 'Historical evidence fixture', scenarioCode: 'SCN-OLD-BA03',
      versionNumber: 1, verdict: 'FAIL', outcome: 'COMPLETED', evaluations: [], hasVideo: false },
  }));

  await page.locator('aside').getByRole('button', { name: 'Failure evidence', exact: true }).click();
  await page.getByRole('combobox', { name: 'Campaign', exact: true }).selectOption(ids.campaign);
  await expect(page.getByRole('heading', { name: 'SCN-BA03 · Reviewed root scenario' })).toBeVisible();
  await page.getByText('Review classification', { exact: true }).click();
  const review = page.getByRole('form', { name: 'Fault classification' });
  await review.getByRole('combobox', { name: 'Fault type' }).selectOption('speeding');
  await review.getByRole('textbox', { name: 'Classification note' }).fill('Speed threshold confirmed on telemetry.');
  await review.getByRole('button', { name: 'Save classification' }).click();
  await expect(page.getByRole('paragraph').filter({ hasText: /^Speed threshold confirmed on telemetry\.$/ })).toBeVisible();
  expect(mutations).toEqual([{ classification: 'speeding', note: 'Speed threshold confirmed on telemetry.' }]);

  await page.getByRole('button', { name: 'Find similar historical runs', exact: true }).click();
  const matches = page.getByRole('list', { name: 'Similar historical runs' });
  await expect(matches).toContainText(/75\s*%|0\.75/);
  const evidence = page.waitForRequest(request => new URL(request.url()).pathname === `/api/v1/runs/${historicalRunId}/result`);
  await matches.getByRole('button', { name: 'Inspect historical run' }).click();
  await evidence;
  await expect(page.getByRole('dialog')).toContainText('SCN-OLD-BA03');
});
