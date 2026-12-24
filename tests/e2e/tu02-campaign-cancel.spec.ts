import { test, expect, ids, openSection, openQueue, campaignRow, resultPanel } from './operations.fixtures';

test.use({ devRole: 'ADMIN' });

const cancelPath = `/api/v1/campaigns/${ids.campaign}/cancel`;
const cancelButton = 'Cancel campaign';
const confirmation = 'Confirm cancellation';
const success = 'Campaign cancelled. Completed evidence is kept.';

for (const role of ['TEST_ENGINEER', 'ADMIN', 'SCENARIO_ENGINEER', 'TEST_REVIEWER'] as const) {
  test.describe(`TU02 as ${role}`, () => {
    test.use({ devRole: role });

    test('shows cancellation only for authorised roles and cancellable campaigns', async ({ workspace: page, operations }) => {
      if (role === 'TEST_ENGINEER' || role === 'SCENARIO_ENGINEER') {
        await expect(campaignRow(page)).toHaveCount(0);
        if (role === 'TEST_ENGINEER') {
          await expect.poll(() => operations.matching('GET', '/api/v1/campaigns').length).toBeGreaterThan(0);
          await expect(page.getByRole('button', { name: cancelButton, exact: true })).toHaveCount(0);
        } else {
          expect(operations.matching('GET', '/api/v1/campaigns')).toHaveLength(0);
        }
        expect(operations.matching('POST', cancelPath)).toHaveLength(0);
        return;
      }
      const canCancel = role === 'ADMIN';
      await openSection(page, canCancel ? 'Campaigns' : 'Run results');
      await expect(campaignRow(page)).toBeVisible();
      await expect(campaignRow(page).getByRole('button', { name: cancelButton, exact: true })).toHaveCount(canCancel ? 1 : 0);
      await expect(campaignRow(page, 'Completed campaign').getByRole('button', { name: cancelButton, exact: true })).toHaveCount(0);
      expect(operations.matching('POST', cancelPath)).toHaveLength(0);
    });
  });
}

test('TU02 confirms once, waits for the server, and refreshes the queue without dropping existing evidence', async ({ workspace: page, backend, operations }) => {
  operations.queue();
  const campaign = backend.campaigns.get(ids.campaign)!;
  campaign.status = 'Running';
  const [queued, second] = operations.runs(campaign.id);
  operations.runLists.set(campaign.id, [
    queued,
    { ...second, status: 'Running' },
    { ...second, id: '00000000-0000-4000-8000-000000000511', scenarioName: 'Claimed run', status: 'Claimed' },
    { ...second, id: '00000000-0000-4000-8000-000000000512', scenarioName: 'Completed run', status: 'Completed', verdict: 'PASS' },
  ]);
  const posts: string[] = [];
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  await page.route(`**${cancelPath}`, async route => {
    posts.push(route.request().method());
    await blocked;
    campaign.status = 'Cancelled';
    operations.runLists.set(campaign.id, operations.runs(campaign.id).map(run =>
      run.status === 'Queued' ? { ...run, status: 'Cancelled' } : run));
    await route.fulfill({ json: campaign });
  });
  try {
    await openQueue(page);
    const row = campaignRow(page);
    const button = row.getByRole('button', { name: cancelButton, exact: true });
    const dialog = page.getByRole('dialog', { name: 'Cancel campaign?' });
    await button.click();
    await expect(dialog).toContainText('Runs already claimed or running stay active until the worker reports their final status.');
    await expect(dialog.getByRole('button', { name: 'Keep campaign' })).toBeFocused();
    await dialog.getByRole('button', { name: 'Keep campaign' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(button).toBeFocused();
    expect(posts).toHaveLength(0);

    await button.click();
    await dialog.getByRole('button', { name: confirmation }).click();
    await expect.poll(() => posts).toEqual(['POST']);
    const pending = dialog.getByRole('button', { name: 'Cancelling…' });
    await expect(pending).toBeDisabled();
    await expect(dialog.getByRole('button', { name: 'Keep campaign' })).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();
    await pending.dispatchEvent('click');
    expect(posts).toEqual(['POST']);
    expect(campaign.status).toBe('Running');

    release();
    await expect(dialog).toHaveCount(0);
    await expect(row).toContainText('Cancelled');
    await expect(page.getByRole('status').filter({ hasText: success })).toBeVisible();
    await expect(row.getByRole('button', { name: cancelButton, exact: true })).toHaveCount(0);
    await expect(row.getByRole('button', { name: 'Rerun…', exact: true })).toHaveCount(0);
    const runRow = (name: string) => page.getByRole('row').filter({ hasText: name });
    await expect(runRow('Rain crossing')).toContainText('Cancelled');
    await expect(runRow('Rain crossing')).not.toContainText('Pending');
    await expect(runRow('Highway braking')).toContainText('Running');
    await expect(runRow('Claimed run')).toContainText('Claimed');
    await expect(runRow('Claimed run')).toContainText('Waiting for worker to stop');
    await expect(runRow('Completed run')).toContainText('PASS');
    await expect(resultPanel(page)).toContainText('This run was cancelled before execution.');
    expect(posts).toEqual(['POST']);
  } finally {
    release();
  }
});

test('TU02 leaves the original status on API failure, permits retry, and prevents Start after cancellation', async ({ workspace: page, backend }) => {
  const campaign = backend.campaigns.get(ids.campaign)!;
  let count = 0;
  await page.route(`**${cancelPath}`, async route => {
    count += 1;
    if (count === 1) {
      await route.fulfill({ status: 503, json: { detail: 'Cancellation service is unavailable.' } });
      return;
    }
    campaign.status = 'Cancelled';
    await route.fulfill({ json: campaign });
  });
  await openSection(page, 'Campaigns');
  const row = campaignRow(page);
  await expect(row.getByRole('button', { name: 'Start', exact: true })).toBeEnabled();
  await row.getByRole('button', { name: cancelButton, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Cancel campaign?' });
  await dialog.getByRole('button', { name: confirmation }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Cancellation service is unavailable.');
  expect(campaign.status).toBe('Draft');
  await expect(page.getByRole('status').filter({ hasText: success })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: confirmation })).toBeEnabled();
  await dialog.getByRole('button', { name: confirmation }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row).toContainText('Cancelled');
  await expect(row.getByRole('button', { name: 'Start', exact: true })).toHaveCount(0);
  await expect(row.getByRole('button', { name: cancelButton, exact: true })).toHaveCount(0);
  expect(count).toBe(2);
});
