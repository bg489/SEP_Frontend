import { expect, ids, test } from './fixtures';

test.use({ devRole: 'TEST_REVIEWER' });

test('BA05 opens the matching evidence and prints the campaign report with missing telemetry', async ({ workspace: page }) => {
  const runId = '00000000-0000-4000-8000-000000000705';
  const configId = '00000000-0000-4000-8000-000000000706';
  const analysis = {
    analysisId: '00000000-0000-4000-8000-000000000707', campaignName: 'Safety regression', campaignCode: 'CMP-07',
    step: 'needs_more', summary: 'One failure needs review.', reviewNote: 'Check the braking event.',
    runsJudged: 1, passCount: 0, failCount: 1, pendingCount: 0, errorExcluded: 0, features: [], effectiveness: null,
    faults: [{
      faultId: '00000000-0000-4000-8000-000000000708', rootScenarioId: ids.rain,
      rootScenarioCode: 'SCN-071', rootScenarioName: 'Precipitation test', status: 'in_report', check: 'speeding',
      firstDetectedRunId: runId, runIds: [runId], similarRunIds: [], firstT: 4.5,
      report: 'Speed exceeded the threshold near the crossing.', explanation: null, needsAdditionalVerification: false,
    }],
  };
  await page.route('**/api/v1/campaigns/*/failure-analysis', route => route.fulfill({
    json: { ...analysis, campaignId: new URL(route.request().url()).pathname.split('/').at(-2) },
  }));
  await page.route('**/api/v1/oracle-configs', route =>
    route.fulfill({ json: [{ id: configId, speedingToleranceKmh: 5, speedingMinDurationS: 2 }] }));
  await page.route(`**/api/v1/runs/${runId}/result`, route => route.fulfill({ json: {
    runId, campaignId: ids.campaign, scenarioCode: 'SCN-071', versionNumber: 1, verdict: 'FAIL',
    outcome: 'COMPLETED', hasVideo: false, telemetryReceivedAt: null, evaluations: [{
      id: 'evaluation-fixture', oracleConfigId: configId, oracleVersion: 2, verdict: 'FAIL', errorReason: null,
      violations: [{ id: 'violation-fixture', check: 'speeding', severity: 'FAILING', t: 4.5, durationS: 3,
        details: { max_speed_kmh: 61, limit_kmh: 50 } }],
    }],
  } }));

  await page.locator('aside').getByRole('button', { name: 'Failure evidence', exact: true }).click();
  await page.getByRole('combobox', { name: 'Campaign', exact: true }).selectOption(ids.campaign);
  await page.getByRole('button', { name: 'Report and review', exact: true }).click();
  const report = page.getByRole('region', { name: 'Failure report', exact: true });
  await expect(report).toContainText('Review needs more work');
  await expect(report).toContainText('Check the braking event.');
  await report.getByRole('button', { name: `Inspect first detection ${runId}` }).click();
  const dialog = page.getByRole('dialog', { name: 'Original Oracle evidence' });
  await expect(dialog).toContainText(runId);
  await expect(dialog).toContainText('61 km/h');
  await expect(dialog).toContainText('55 km/h');
  await expect(dialog).toContainText('Nearby event data is unavailable.');
  await expect(dialog).toContainText('No video is stored for this run.');
  await dialog.getByRole('button', { name: 'Close evidence' }).click();

  await page.emulateMedia({ media: 'print' });
  await expect(report).toBeVisible();
  await expect(report.getByText(`Evidence run IDs · ${runId}`)).toBeVisible();
  await expect(page.locator('aside')).toBeHidden();
  await expect(report.getByRole('button', { name: 'Print failure report' })).toBeHidden();
});
