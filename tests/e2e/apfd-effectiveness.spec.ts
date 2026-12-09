import type { Locator } from '@playwright/test';
import { expect, failureAnalysisPath, ids, openSection, rankPath, test } from './operations.fixtures';

test.use({ devRole: 'TEST_ENGINEER' });

const metric = (section: Locator, label: string) => section.getByText(label, { exact: true })
  .locator('xpath=..').locator('strong, dd');

test('Ranking estimates, observed history and measured campaign scores remain distinct', async ({ workspace: page, backend, operations }) => {
  const campaign = backend.campaigns.get(ids.campaign)!;
  Object.assign(campaign, { status: 'Completed', progress: 100, iterations: 2, runCount: 4 });
  operations.rankingHistory = { observedRuns: 4, observedApfd: 0, observedApfdc: null };
  const effectiveness = {
    proposed: { label: 'campaign order', apfd: 0.625, apfdc: 0.4, curve: [{ testsRun: 2, faultsFound: 1, fraction: 1 }] },
    reverseBaseline: { label: 'reverse order', apfd: 0.375, apfdc: null, curve: [] },
    randomBaseline: { label: 'seeded random order', apfd: 0.5, apfdc: 0, curve: [] },
    apfdGainVsReverse: 0.25,
  };
  operations.failureReports.set(campaign.id, {
    analysisId: '00000000-0000-4000-8000-000000000701', campaignId: campaign.id,
    campaignCode: campaign.code, campaignName: campaign.name,
    step: 'evaluated', runsJudged: 4, passCount: 2, failCount: 2, errorExcluded: 0, pendingCount: 0,
    summary: 'Review complete', reviewNote: null, features: [], faults: [], effectiveness,
  });

  await openSection(page, 'Prioritization');
  await expect(page.getByRole('combobox', { name: 'Campaign', exact: true })).toHaveValue(campaign.id);
  await page.getByRole('button', { name: 'Analyze saved version IDs', exact: true }).click();
  await page.getByRole('button', { name: 'Calculate ranking', exact: true }).click();
  const ranking = page.locator('.ops-ranking');
  await expect(metric(ranking, 'APFD (estimate)')).toHaveText('0.825');
  await expect(metric(ranking, 'APFDc (estimate)')).toHaveText('0.750');
  await expect(page.getByLabel('Observed Oracle history', { exact: true })).toContainText('APFD: 0.000 · APFDc: —');
  await expect(ranking.getByText(/\(measured\)/)).toHaveCount(0);
  expect(operations.matching('POST', rankPath)).toHaveLength(1);

  await openSection(page, 'Campaign reports');
  const report = page.locator('section.fa-panel').filter({
    has: page.getByRole('heading', { name: 'Measured prioritization effectiveness', exact: true }),
  });
  await expect(report).toBeVisible();
  const order = (name: string) => report.locator('article').filter({ has: page.getByRole('heading', { name, exact: true }) });
  await expect(metric(order('Campaign order'), 'APFD (measured)')).toHaveText('0.625');
  await expect(metric(order('Campaign order'), 'APFDc (measured)')).toHaveText('0.4');
  await expect(metric(order('Reverse baseline'), 'APFDc (measured)')).toHaveText('—');
  await expect(metric(order('Random baseline'), 'APFDc (measured)')).toHaveText('0');
  await expect(report.getByText(/\((estimate|observed history)\)/)).toHaveCount(0);
  expect(operations.matching('GET', failureAnalysisPath(campaign.id)).length).toBeGreaterThan(0);

  effectiveness.proposed.apfdc = 0.45;
  const refreshed = page.waitForResponse(response =>
    response.request().method() === 'GET' && new URL(response.url()).pathname === `${failureAnalysisPath(campaign.id)}/evaluation`,
  );
  await report.getByRole('button', { name: 'Refresh evaluation', exact: true }).click();
  expect((await refreshed).ok()).toBe(true);
  await expect(metric(order('Campaign order'), 'APFDc (measured)')).toHaveText('0.45');
});
