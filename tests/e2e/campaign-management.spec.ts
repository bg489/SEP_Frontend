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

  await expect(steps.getByRole('button', { name: 'Min–max' })).toBeDisabled();
  await expect(steps.getByRole('button', { name: 'Diversity & risk' })).toBeDisabled();
  await main.locator('.cm-body').getByRole('button', { name: 'Min–max' }).click();
  await expect(main.locator('tbody tr').first().locator('td')).toHaveText(['0.5', '1', '0', '0', '0']);
  await expect(steps.getByRole('button', { name: 'Diversity & risk' })).toBeDisabled();
  await main.locator('.cm-body').getByRole('button', { name: 'Diversity & risk' }).click();
  await expect(main.getByRole('table', { name: 'Euclidean distance' }).locator('tbody tr').first()).toContainText('1.5');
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
  await expect(ranked).toHaveText([/Lead vehicle brakes.*First scenario/, /Signal change.*0\.95/, /Sudden cut-in.*0\.8872/, /Lane merge.*0\.3794/]);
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

test('create keeps selections while sorting, browsing pages and previewing local maps', async ({ workspace: page, backend }) => {
  await page.getByRole('button', { name: 'Create campaign' }).click();
  const picker = page.getByRole('dialog');
  const create = picker.getByRole('button', { name: /^Create \(/ });
  await expect(create).toBeDisabled();
  await picker.getByLabel('Campaign name').fill('City traffic');
  await picker.getByRole('checkbox', { name: 'Lead vehicle brakes' }).check();
  await picker.getByRole('button', { name: 'Next page' }).click();
  await picker.getByRole('checkbox', { name: 'Busy junction' }).check();
  await picker.getByRole('button', { name: 'Preview Busy junction' }).click();
  await expect(picker.getByText('Read-only')).toBeVisible();
  await expect(picker.getByRole('slider', { name: 'Preview time' })).toBeEnabled();
  await expect(picker.getByRole('button', { name: /Draw route/ })).toHaveCount(0);
  await picker.getByRole('button', { name: 'Play', exact: true }).click();
  await picker.getByRole('button', { name: 'Pause', exact: true }).click();
  await picker.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(picker.getByRole('checkbox', { name: 'Busy junction' })).toBeChecked();
  await expect(picker.getByLabel('Campaign name')).toHaveValue('City traffic');
  await picker.getByLabel('Sort scenarios').selectOption('old');
  await expect(picker.getByRole('checkbox').first()).toHaveAccessibleName('Late red light');
  await picker.getByLabel('Search scenarios').fill('brakes');
  await expect(picker.getByRole('checkbox')).toBeChecked();
  await expect(create).toHaveText('Create (2)');
  await expect(create).toBeDisabled();
  await picker.getByLabel('Search scenarios').fill('queue');
  await picker.getByRole('checkbox', { name: 'Queue ahead' }).check();
  await expect(create).toHaveText('Create (3)');
  await create.click();
  await expect(picker).toHaveCount(0);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /City traffic/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Vector', exact: true })).toHaveAttribute('aria-current', 'step');
  await expect(page.locator('tbody tr')).toHaveText([/Lead vehicle brakes/, /Busy junction/, /Queue ahead/]);
  await page.getByRole('navigation', { name: 'Campaign pages' }).getByRole('button', { name: 'Next page' }).click();
  await expect(page.getByRole('button', { name: /Junctions/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('tbody tr')).toHaveCount(3);
  expect(backend.requests.filter(req => !req.url().endsWith('/auth/me'))).toHaveLength(0);
});

test('creating a campaign requires at least three selected scenarios even after deselection', async ({ workspace: page }) => {
  await page.getByRole('button', { name: 'Create campaign' }).click();
  const picker = page.getByRole('dialog');
  const create = picker.locator('button[type=submit]');
  const scenarios = picker.getByRole('checkbox');
  await expect(picker.getByText('Select at least 3 scenarios')).toBeVisible();
  await picker.getByLabel('Campaign name').fill('Morning traffic');
  for (let i = 0; i < 3; i++) {
    await expect(create).toBeDisabled();
    await scenarios.nth(i).check();
  }
  await expect(create).toBeEnabled();
  await scenarios.first().uncheck();
  await expect(create).toBeDisabled();
  await picker.getByLabel('Campaign name').press('Enter');
  await expect(picker).toBeVisible();
  await picker.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());
  await expect(picker).toBeVisible();
  await scenarios.first().check();
  await picker.getByRole('button', { name: 'Next page' }).click();
  await scenarios.first().check();
  await expect(create).toHaveText('Create (4)');
  await create.click();
  await expect(page.getByRole('button', { name: /Morning traffic/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('tbody tr')).toHaveCount(4);
});

test('the read-only previews pause on the signal and unexpected stop examples', async ({ workspace: page }) => {
  await page.getByRole('button', { name: 'Create campaign' }).click();
  const picker = page.getByRole('dialog');
  for (const [name, violation] of [['Late red light', 'Traffic-light violation'], ['Unexpected stop', 'Vehicle freezing']]) {
    await picker.getByLabel('Search scenarios').fill(name);
    await picker.getByRole('button', { name: 'Preview ' + name }).click();
    const slider = picker.getByRole('slider', { name: 'Preview time' });
    await expect(slider).toBeEnabled();
    await slider.press('End');
    await expect(picker.getByRole('alert')).toContainText(violation);
    await expect(picker.getByRole('button', { name: 'Play', exact: true })).toBeEnabled();
    await picker.getByRole('button', { name: 'Back', exact: true }).click();
  }
});

test('Vietnamese layout keeps tables and the selector inside a narrow viewport', async ({ workspace: page }) => {
  await page.setViewportSize({ width: 320, height: 760 });
  await page.getByRole('button', { name: 'Switch to Vietnamese' }).click();
  await expect(page.getByRole('heading', { name: 'Quản lý chiến dịch' })).toBeVisible();
  await expect(page.locator('aside.sidebar .nav-item')).toHaveText(['Quản lý chiến dịch']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.getByRole('button', { name: 'Tạo chiến dịch' }).click();
  const picker = page.getByRole('dialog');
  await expect(picker).toBeVisible();
  await expect(picker.getByText('Chọn ít nhất 3 kịch bản')).toBeVisible();
  expect(await picker.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
});
