import { test, expect, ids } from './fixtures';

test.use({ devRole: 'ADMIN', legacyAdmin: true });

test('BA07 compares finished campaigns and queues only the requested run with its reason', async ({ workspace: page, backend }) => {
  const baseline = backend.campaigns.get(ids.completed)!;
  const other = backend.campaigns.get(ids.campaign)!;
  Object.assign(other, { status: 'NeedsReview', runCount: 1, startedAt: '2026-12-08T08:00:00Z' });
  const baselineRunId = '00000000-0000-4000-8000-000000000741';
  const otherRunId = '00000000-0000-4000-8000-000000000742';
  const newRunId = '00000000-0000-4000-8000-000000000743';
  const common = { scenarioVersionId: other.scenarioVersionIds[0], scenarioCode: 'SCN-BA07', scenarioName: 'Crossing',
    versionNumber: 1, iteration: 1 };
  const rates = { pass: 1, fail: 0, error: 0, pending: 0, total: 1, passRate: 1, failRate: 0, errorRate: 0 };
  const side = (campaign: typeof baseline) => ({ id: campaign.id, code: campaign.code, name: campaign.name,
    oracleConfigId: '00000000-0000-4000-8000-000000000744', oracleVersion: 1, oracleName: 'City Oracle' });
  const comparisonPath = `/api/v1/campaigns/${baseline.id}/compare/${other.id}`;
  const requestPath = `/api/v1/campaigns/${other.id}/runs/${otherRunId}/rerun-requests`;
  await page.route('**/api/v1/campaigns/*/failure-analysis', route => route.fulfill({ status: 404, json: { title: 'No analysis' } }));
  await page.route(`**${comparisonPath}`, route => {
    expect(route.request().method()).toBe('GET');
    return route.fulfill({ json: {
      baseline: side(baseline), other: side(other), baselineRates: rates,
      otherRates: { ...rates, pass: 0, fail: 1, passRate: 0, failRate: 1 }, commonVersions: [common],
      newViolations: [{ ...common, check: 'collision', baselineRunId, otherRunId }],
      fixedViolations: [], incomparable: [], warnings: [],
    } });
  });
  const requests: unknown[] = [];
  await page.route(`**${requestPath}`, route => {
    expect(route.request().method()).toBe('POST');
    requests.push(route.request().postDataJSON());
    return route.fulfill({ status: 201, json: {
      id: newRunId, campaignId: other.id, previousRunId: otherRunId, status: 'Queued', attempt: 2, iteration: 1,
    } });
  });

  await page.locator('aside').getByRole('button', { name: 'Failure insights', exact: true }).click();
  await page.getByRole('button', { name: 'Compare campaigns', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Campaign comparison' });
  await panel.getByRole('combobox', { name: 'Campaign A (baseline)' }).selectOption(baseline.id);
  await panel.getByRole('combobox', { name: 'Campaign B' }).selectOption(other.id);
  await panel.getByRole('button', { name: 'Compare results' }).click();
  await expect(panel).toContainText('Verdict summary');
  await expect(panel).toContainText('New in B');
  await panel.getByRole('button', { name: `Request rerun of B ${otherRunId}` }).click();
  const dialog = page.getByRole('dialog', { name: 'Request a rerun' });
  await expect(dialog).toContainText(otherRunId);
  await expect(dialog.getByRole('button', { name: 'Send rerun request' })).toBeDisabled();
  await dialog.getByRole('textbox', { name: 'Reason for rerun' }).fill('Verify crossing after changes');
  await dialog.getByRole('button', { name: 'Send rerun request' }).click();
  await expect(panel).toContainText(`Rerun queued · ${newRunId}`);
  await expect(panel.getByRole('button', { name: `Inspect run B ${otherRunId}` })).toBeVisible();
  expect(requests).toEqual([{ reason: 'Verify crossing after changes' }]);
});
