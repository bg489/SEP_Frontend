import { expect, test } from './fixtures';

test.use({ devRole: 'TEST_ENGINEER' });

test('Test Engineer ranks the four demo scenarios and publishes only in this browser', async ({ workspace: page, backend }) => {
  const sidebar = page.locator('aside.sidebar');
  await expect(sidebar.locator('.nav-item')).toHaveText(['Campaign Management']);
  await expect(sidebar.locator('.project-switch, .nav-group label, .worker-mini')).toHaveCount(0);
  await expect(sidebar.locator('.sidebar-profile')).toContainText('Test Engineer');
  const main = page.getByRole('main');
  const steps = main.getByRole('group', { name: 'Analysis steps' });
  const button = (name: string) => main.getByRole('button', { name, exact: true });
  await expect(main.getByText('Sample data')).toBeVisible();
  await expect(button('Prioritization')).toBeDisabled();
  await expect(main.getByRole('table').locator('tbody tr')).toHaveCount(4);
  await expect(main.getByRole('table').locator('thead tr').last().locator('th')).toHaveCount(6);
  await expect(main).not.toContainText(/wind|wetness|weather/i);

  await steps.getByRole('button', { name: 'Min–max' }).click();
  await expect(main.locator('tbody tr').first().locator('td')).toHaveText(['0.5', '1', '0', '0', '1']);
  await steps.getByRole('button', { name: 'Diversity & risk' }).click();
  await expect(main.getByRole('table', { name: 'Euclidean distance' }).locator('tbody tr').first()).toContainText('2.062');
  await expect(main.getByRole('table', { name: 'Risk by scenario' }).locator('tr').filter({ hasText: 'Signal change' })).toContainText('0.5 *');
  await expect(main.getByText('Start with Lead vehicle brakes?')).toBeVisible();
  await button('Calculate again').click();
  await expect(page.getByText(/Recalculated with the same sample data/)).toBeVisible();
  await button('Yes').click();
  await expect(main.getByText('Add Signal change to the final list?')).toBeVisible();
  await button('Yes').click();
  await expect(main.getByText('Add Sudden cut-in and Lane merge in this order?')).toBeVisible();
  await button('Yes').click();
  const ranked = main.getByRole('list', { name: 'Final list' }).getByRole('listitem');
  await expect(ranked).toHaveText([/Lead vehicle brakes.*First scenario/, /Signal change.*1.2027/, /Sudden cut-in.*0.9997/, /Lane merge.*0.4946/]);
  await button('Save').click();
  await button('Publish').click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();
  await button('Publish').click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Publish' }).click();
  await expect(button('Publish')).toHaveCount(0);
  await page.reload();
  await page.getByRole('button', { name: 'Open development workspace' }).click();
  await expect(main.getByText('Published in demo')).toBeVisible();
  await expect(ranked).toHaveCount(4);
  await main.getByRole('button', { name: /Junctions/ }).click();
  await expect(main.locator('tbody tr')).toHaveCount(3);
  expect(backend.requests.filter(req => !req.url().endsWith('/auth/me'))).toHaveLength(0);
});
