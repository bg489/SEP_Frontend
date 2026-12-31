import { expect, test } from './fixtures';
import { readFile } from 'node:fs/promises';

test.use({ devRole: 'TEST_ENGINEER' });

const title = 'Prioritization Effectiveness Report';

test('fits the report picker and the Vietnamese review on a phone', async ({ workspace: page }) => {
  const nav = page.locator('.sidebar');
  await page.setViewportSize({ width: 320, height: 760 });
  await nav.getByRole('button', { name: title }).click();
  await page.getByRole('button', { name: 'Switch to Vietnamese' }).click();
  await expect(page.getByRole('heading', { name: 'Báo cáo hiệu quả ưu tiên' })).toBeVisible();
  expect(await nav.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  await page.getByRole('button', { name: 'Chọn kết quả kiểm thử' }).click();
  const picker = page.getByRole('dialog');
  await expect(picker).toBeVisible();
  expect(await picker.locator('.f3-table').evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Xem lại', exact: true }).first().click();
  await expect(page.getByRole('button', { name: 'Xuất PDF' })).toBeVisible();
  await expect(page.getByRole('main').getByRole('table')).toHaveCount(3);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test('previews the chosen mock Test Result, saves a step and publishes the same two orders', async ({ workspace: page, backend }) => {
  await page.setViewportSize({ width: 1512, height: 970 });
  const nav = page.locator('.sidebar');
  const main = page.getByRole('main');
  const action = (name: string) => main.getByRole('button', { name, exact: true });
  const choose = () => action('Choose Test Result').click();
  const picker = page.getByRole('dialog');
  const downtown = picker.getByRole('row').filter({ hasText: 'Downtown junctions' });
  const reports = () => nav.getByRole('button', { name: title }).click();
  await reports();
  await expect(main.getByRole('heading', { name: title })).toBeVisible();
  await expect(main.getByRole('table').getByRole('row')).toHaveCount(7);
  await action('Next page').click();
  await expect(main.getByRole('table').getByRole('row')).toHaveCount(3);
  await main.getByRole('searchbox').fill('DEMO-008');
  await expect(main.getByRole('row')).toHaveCount(2);
  await main.getByRole('searchbox').clear();
  await choose();
  await picker.getByRole('combobox').selectOption('az');
  await picker.getByRole('searchbox').fill('Downtown');
  await downtown.getByRole('button', { name: 'Preview' }).click();
  await expect(nav.getByRole('button', { name: 'Test Result', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(main.getByRole('heading', { name: 'Downtown junctions' })).toBeVisible();
  await main.getByRole('searchbox').fill('Taxi');
  await expect(main.getByRole('row')).toHaveCount(2);
  await expect(main.getByText('Lane invasion')).toBeVisible();
  await action('Back to Choose Test Result').click();
  await downtown.getByRole('button', { name: 'Create Report' }).click();
  await expect(main.getByText('50%', { exact: true })).toBeVisible();
  await action('Random Order').click();
  await expect(main.getByText('70%', { exact: true })).toBeVisible();
  const order = await main.getByRole('table').innerText();
  await action('Save').click();
  await expect(main.getByRole('status')).toContainText('saved');
  await action('Cumulative Detection Curve').click();
  await expect(main.getByRole('img')).toBeVisible();
  await action('Close').click();
  await nav.getByRole('button', { name: 'Campaign Management' }).click();
  await reports();
  await choose();
  await downtown.getByRole('button', { name: 'Continue' }).click();
  await expect(main.getByRole('heading', { name: 'APFD Random Order' })).toBeVisible();
  expect(await main.getByRole('table').innerText()).toBe(order);
  await action('Back').click();
  await action('Random Order').click();
  await action('Cumulative Detection Curve').click();
  await action('Publish Report').click();
  const row = main.getByRole('row').filter({ hasText: 'Downtown junctions' });
  await expect(row).toContainText('50%');
  await expect(row).toContainText('70%');
  await row.getByRole('button', { name: 'Review' }).click();
  await expect(main.getByRole('table')).toHaveCount(3);
  expect(await main.getByRole('table').nth(1).innerText()).toBe(order);
  await expect(action('Save')).toHaveCount(0);
  const [download] = await Promise.all([page.waitForEvent('download'), action('Export to PDF').click()]);
  expect(download.suggestedFilename()).toBe('APFD-DEMO-012.pdf');
  const file = await readFile(await download.path());
  expect(file.subarray(0, 5).toString()).toBe('%PDF-');
  expect(file.toString('latin1').match(/\/Type\s*\/Page\b/g)).toHaveLength(2);
  expect(backend.requests.filter(r => r.method() !== 'GET' || /demo-\d/i.test(r.url()))).toEqual([]);
});

test('keeps an unsaved report at its first step and handles all PASS without division by zero', async ({ workspace: page }) => {
  const main = page.getByRole('main');
  const click = (name: string) => main.getByRole('button', { name, exact: true }).click();
  const pick = async () => {
    await click('Choose Test Result');
    await page.getByRole('dialog').getByRole('row').filter({ hasText: 'Residential baseline' })
      .getByRole('button', { name: 'Create Report' }).click();
  };
  await page.locator('.sidebar').getByRole('button', { name: title }).click();
  await pick();
  await click('Random Order');
  await click('Close');
  await pick();
  await expect(main.getByRole('heading', { name: 'APFD Proposed Order' })).toBeVisible();
  await expect(main.getByText('N/A', { exact: true })).toBeVisible();
  await click('Random Order');
  await click('Cumulative Detection Curve');
  await expect(main.getByText(/All scenarios passed/)).toBeVisible();
  await expect(main).not.toContainText('NaN');
  await click('Save');
  await click('Close');
  await click('Choose Test Result');
  await page.getByRole('dialog').getByRole('row').filter({ hasText: 'Residential baseline' })
    .getByRole('button', { name: 'Continue' }).click();
  await expect(main.getByText(/All scenarios passed/)).toBeVisible();
});
