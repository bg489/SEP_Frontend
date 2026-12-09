import { test, expect, ids } from './fixtures';

test.use({ devRole: 'TEST_REVIEWER' });

test('BA09 keeps legacy evidence visible and requests only the selected run with a reason', async ({ workspace: page, backend }, testInfo) => {
  const campaignId = ids.campaign;
  const firstRun = '00000000-0000-4000-8000-000000000901';
  const secondRun = '00000000-0000-4000-8000-000000000902';
  const newRun = '00000000-0000-4000-8000-000000000903';
  const campaign = backend.campaigns.get(campaignId)!;
  Object.assign(campaign, { status: 'NeedsReview', runCount: 2 });
  const campaignPath = `/api/v1/campaigns/${campaignId}`;
  const analysisPath = `${campaignPath}/failure-analysis`;
  const rerunPath = `${campaignPath}/runs/${secondRun}/rerun-requests`;
  const evidencePath = `/api/v1/runs/${secondRun}/result`;
  let queued = false;
  const requests: { path: string; reason: string }[] = [];
  await page.route(`**${analysisPath}`, route => route.fulfill({ json: {
    analysisId: 'legacy-analysis', campaignId, campaignCode: campaign.code, campaignName: campaign.name,
    step: queued ? 'awaiting_flow3' : 'unexplained', summary: 'Legacy failure analysis',
    runsJudged: 2, passCount: 0, failCount: 2, errorExcluded: 0, pendingCount: 0, reviewNote: null,
    features: [], effectiveness: null, faults: [{
      rootScenarioId: ids.rain, rootScenarioCode: 'SCN-BA09', rootScenarioName: 'Legacy crossing',
      check: 'collision', runIds: [firstRun, secondRun], firstDetectedRunId: secondRun, firstT: 2,
      explanation: null, report: null, status: 'unexplained', similarRunIds: [], needsAdditionalVerification: true,
    }],
  } }));
  await page.route(`**${evidencePath}`, route => route.fulfill({ json: {
    runId: secondRun, campaignId, scenarioCode: 'SCN-BA09', versionNumber: 1, verdict: 'FAIL',
    outcome: 'COMPLETED', hasVideo: false, telemetryReceivedAt: null,
  } }));
  await page.route('**/api/v1/campaigns/*/runs/*/rerun-requests', route => {
    expect(route.request().method()).toBe('POST');
    const path = new URL(route.request().url()).pathname;
    const { reason } = route.request().postDataJSON();
    requests.push({ path, reason });
    if (requests.length === 1) return route.fulfill({ status: 409, json: {
      title: 'Request conflict', detail: 'The selected attempt is being checked.',
    } });
    queued = true;
    return route.fulfill({ status: 201, json: {
      id: newRun, campaignId, previousRunId: secondRun, status: 'Claimed', attempt: 2, iteration: 1,
    } });
  });

  await page.locator('aside').getByRole('button', { name: 'Failure evidence', exact: true }).click();
  const chooser = page.getByRole('combobox', { name: 'Campaign', exact: true });
  await chooser.selectOption(campaignId);
  await expect(page.getByText('Legacy failure analysis', { exact: true })).toBeVisible();
  await expect(page.getByText('Per-fault review and history require fault IDs from the backend.')).toBeVisible();
  await expect(page.getByText('Review classification', { exact: true })).toHaveCount(0);

  await page.getByRole('button', { name: 'Report and review' }).click();
  await expect(page.getByText('No generated report for this fault.')).toBeVisible();
  await expect(page.getByText('No explanation was recorded.')).toBeVisible();
  await page.getByRole('button', { name: `Inspect first detection ${secondRun}` }).click();
  const evidence = page.getByRole('dialog', { name: 'Original Oracle evidence' });
  await expect(evidence).toContainText('No video is stored for this run.');
  await expect(evidence).toContainText('No telemetry is stored for this run.');
  await expect(evidence).toContainText('No Oracle evaluation is stored for this run.');
  await expect(evidence.getByRole('button', { name: /view video/i })).toHaveCount(0);
  await evidence.getByRole('button', { name: 'Close evidence' }).click();

  await page.getByRole('button', { name: 'Faults and evidence' }).click();
  await page.getByRole('button', { name: `Request rerun of ${secondRun}` }).click();
  const dialog = page.getByRole('dialog', { name: 'Request a rerun' });
  const reason = dialog.getByRole('textbox', { name: 'Reason for rerun' });
  const send = dialog.getByRole('button', { name: 'Send rerun request' });
  await expect(dialog).toContainText(secondRun);
  await expect(send).toBeDisabled();
  await reason.fill('  Record new evidence at the crossing.  ');
  await send.click();
  await expect(dialog.getByRole('alert')).toContainText('The selected attempt is being checked.');
  await expect(reason).toHaveValue('  Record new evidence at the crossing.  ');
  await send.click();

  await expect(page.getByRole('status').filter({ hasText: newRun })).toBeVisible();
  await expect(page.getByText('Awaiting re-execution', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: `Request rerun of ${firstRun}` })).toBeEnabled();
  await expect(page.getByRole('button', { name: `Request rerun of ${secondRun}` })).toHaveCount(0);
  await expect(page.getByRole('button', { name: `First detection ${secondRun}` })).toBeVisible();
  expect(requests).toEqual([
    { path: rerunPath, reason: 'Record new evidence at the crossing.' },
    { path: rerunPath, reason: 'Record new evidence at the crossing.' },
  ]);

  const screenshot = testInfo.outputPath('ba09-selected-rerun.png');
  await page.screenshot({ path: screenshot, fullPage: true });
  await testInfo.attach('ba09-selected-rerun', { path: screenshot, contentType: 'image/png' });
});
