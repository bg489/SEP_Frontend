import type { Locator, Page } from '@playwright/test';
import { test, expect, openSection } from './operations.fixtures';

const languages = {
  en: {
    newScenario: 'Create Scenario', scenarioTitle: 'Main Vehicle', scenarioName: 'Scenario name',
    create: 'Save & Validate', newCampaign: 'Build campaign', campaignTitle: 'Build a campaign',
    campaignName: 'Campaign name', save: 'Save campaign', close: 'Close', cancel: 'Cancel',
    search: 'Search', repositorySearch: 'Search', status: 'Status', map: 'Map', category: 'Category',
    readyCategory: 'Category', readyPicker: 'Ready for testing', estimatedRuns: 'Estimated runs',
    loadingRepository: 'Loading scenarios…', loadingReady: 'Finding READY versions…',
    emptyRepository: 'No scenarios match these filters.',
    emptyReady: 'No READY version matches. Publish a valid scenario version or adjust the filters.',
    previous: 'Previous page', next: 'Next page',
  },
  vi: {
    newScenario: 'Tạo kịch bản', scenarioTitle: 'Xe chính', scenarioName: 'Tên kịch bản',
    create: 'Lưu và kiểm tra', newCampaign: 'Tạo campaign', campaignTitle: 'Tạo campaign',
    campaignName: 'Tên campaign', save: 'Lưu campaign', close: 'Đóng', cancel: 'Hủy',
    search: 'Tìm kiếm', repositorySearch: 'Tìm kiếm', status: 'Trạng thái', map: 'Bản đồ', category: 'Phân loại',
    readyCategory: 'Loại scenario', readyPicker: 'Sẵn sàng kiểm thử', estimatedRuns: 'Tổng lượt dự kiến',
    loadingRepository: 'Đang tải kịch bản…', loadingReady: 'Đang tìm phiên bản READY…',
    emptyRepository: 'Không có kịch bản phù hợp bộ lọc.',
    emptyReady: 'Không có phiên bản READY phù hợp. Hãy xuất bản phiên bản scenario hợp lệ hoặc đổi bộ lọc.',
    previous: 'Trang trước', next: 'Trang sau',
  },
};

async function expectPageFits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
}

async function expectModalFits(form: Locator) {
  const sizes = await form.evaluate(element => ({ content: element.scrollWidth, available: element.clientWidth }));
  expect(sizes.content).toBeLessThanOrEqual(sizes.available + 1);
}

async function expectKeyboardModal(page: Page, form: Locator, close: Locator, last: Locator) {
  await last.focus();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await close.focus();
  await page.keyboard.press('Shift+Tab');
  await expect(last).toBeFocused();
  expect(await page.evaluate(() => document.body.style.overflow)).toBe('hidden');
  await expectModalFits(form);
}

for (const [locale, words] of Object.entries(languages)) {
  for (const width of [1280, 390, 320]) {
    test.describe(`${locale} ${width}px`, () => {
      test.use({ viewport: { width, height: 800 } });

      test.describe('scenario', () => {
        test.use({ devRole: 'SCENARIO_ENGINEER' });
        test('keyboard, filters, loading, long API errors and retry', async ({ workspace: page, operations }, testInfo) => {
          await openSection(page, 'Scenario Management');
          const repository = page.locator('.team-repository');
          await expect(page.locator('.team-scenario-cards')).toHaveAttribute('aria-busy', 'false');
          if (locale === 'vi') await page.getByRole('button', { name: 'Switch to Vietnamese', exact: true }).click();
          await expect(page.locator('.sc-top').getByRole('button')).toHaveCount(0);
          await expectPageFits(page);

          const heldList = operations.holdNext('GET', '/api/v1/scenarios');
          await repository.getByLabel(words.repositorySearch, { exact: true }).fill('Rain');
          await heldList.received;
          await expect(repository.getByRole('status')).toHaveText(words.loadingRepository);
          await heldList.release();
          await repository.getByRole('combobox', { name: words.status, exact: true }).selectOption('READY');
          await expect(page.locator('.team-scenario-card')).toHaveCount(1);
          await expect(page.locator('.team-scenario-card')).toContainText('Rain crossing');
          await repository.getByLabel(words.repositorySearch, { exact: true }).fill('no matching scenario');
          await expect(repository.getByText(words.emptyRepository, { exact: true })).toBeVisible();

          const trigger = page.getByRole('button', { name: words.newScenario, exact: true });
          await trigger.click();
          const form = page.locator('.team-definition');
          const name = form.getByLabel(words.scenarioName, { exact: true });
          const submit = form.getByRole('button', { name: words.create, exact: true });
          await expect(submit).toBeDisabled();
          await expectPageFits(page);
          const picker = form.locator('.sc-ego .sc-pick-value');
          await picker.press('Enter');
          const dialog = page.getByRole('dialog', { name: words.scenarioTitle, exact: true });
          await expect(dialog.getByRole('searchbox')).toBeFocused();
          await expectKeyboardModal(page, dialog, dialog.getByRole('button', { name: words.close }), dialog.locator('.sc-model-grid button:enabled').last());
          await page.keyboard.press('Escape');
          await expect(dialog).toHaveCount(0);
          await expect(picker).toBeFocused();
          expect(await page.evaluate(() => document.body.style.overflow)).toBe('');
          await name.fill('Reviewed draft');

          const longError = `${locale === 'vi' ? 'Không thể tạo kịch bản.' : 'Unable to create scenario.'} ${'request-id-'.repeat(90)}`;
          operations.failNext('POST', '/api/v1/scenarios', 503, longError);
          await submit.click();
          await expect(form.getByRole('alert')).toContainText(longError);
          await expect(page.locator('[role="alert"]')).toHaveCount(1);
          await expect(name).toHaveValue('Reviewed draft');
          await form.getByRole('alert').scrollIntoViewIfNeeded();
          await expectModalFits(form);
          await page.screenshot({ path: testInfo.outputPath('scenario-error.png') });

          const saved = operations.holdNext('POST', '/api/v1/scenarios');
          await submit.click();
          await saved.received;
          await expect(name).toBeDisabled();
          await expect(picker).toBeDisabled();
          await expect(submit).toBeDisabled();
          await expect(page.locator('.sc-back')).toBeDisabled();
          expect(operations.matching('POST', '/api/v1/scenarios')).toHaveLength(2);
          await saved.release();
          await expect(form.locator('.sc-ready')).toBeVisible();
          await expect(page.getByRole('heading', { name: 'Reviewed draft', exact: true })).toBeVisible();
          await expectPageFits(page);
        });
      });

      test.describe('campaign', () => {
        test.use({ devRole: 'TEST_ENGINEER' });
        test('keyboard, selection across filters, loading, long API errors and retry', async ({ workspace: page, operations }, testInfo) => {
          await openSection(page, 'Campaigns');
          await expect(page.getByRole('button', { name: 'Safety regression', exact: true })).toBeVisible();
          if (locale === 'vi') await page.getByRole('button', { name: 'Switch to Vietnamese', exact: true }).click();
          await expectPageFits(page);
          await page.locator('.ops-search input').fill('Safety');
          await expect(page.getByRole('button', { name: 'Completed campaign', exact: true })).toHaveCount(0);
          await page.locator('.ops-search input').fill('');

          const trigger = page.getByRole('button', { name: words.newCampaign, exact: true });
          await trigger.click();
          const dialog = page.getByRole('dialog', { name: words.campaignTitle, exact: true });
          const form = dialog.locator('form');
          const name = form.getByLabel(words.campaignName, { exact: true });
          const close = form.getByRole('button', { name: words.close, exact: true });
          const cancel = form.getByRole('button', { name: words.cancel, exact: true });
          const submit = form.getByRole('button', { name: words.save, exact: true });
          await expect(name).toBeFocused();
          await expect(submit).toBeDisabled();
          await expectKeyboardModal(page, form, close, cancel);
          await page.keyboard.press('Escape');
          await expect(dialog).toHaveCount(0);
          await expect(trigger).toBeFocused();
          await trigger.press('Enter');
          await expect(name).toBeFocused();
          await name.fill('Reviewed campaign');
          const search = form.getByLabel(words.search, { exact: true });
          const rain = form.getByRole('checkbox', { name: /Rain crossing/ });
          const highway = form.getByRole('checkbox', { name: /Highway braking/ });
          const emptyReady = form.getByText(words.emptyReady, { exact: true });
          await expect(rain).toBeVisible();
          const heldList = operations.holdNext('GET', '/api/v1/campaigns/available-scenarios');
          await search.fill('Rain');
          await heldList.received;
          await expect(form.getByRole('group', { name: words.readyPicker }).getByRole('status')).toHaveText(words.loadingReady);
          await heldList.release();
          await expect(highway).toHaveCount(0);
          await rain.focus();
          await rain.press('Space');
          await expect(rain).toBeChecked();
          await search.fill('Highway');
          await highway.focus();
          await highway.press('Space');

          await search.clear();
          await expect(rain).toBeChecked();
          await form.getByRole('combobox', { name: words.map, exact: true }).selectOption('Town02');
          await expect(highway).toBeChecked();
          await expect(form.locator('.ops-ready-card')).toHaveCount(1);
          await expect(rain).toHaveCount(0);
          const category = form.getByRole('combobox', { name: words.readyCategory, exact: true });
          await category.selectOption('free_driving');
          await expect(emptyReady).toBeVisible();
          await category.selectOption('following');
          await expect(highway).toBeChecked();

          await expect(form.locator('.ops-selection-row')).toHaveCount(2);
          await expect(form.getByRole('status', { name: words.estimatedRuns })).toHaveText('2');
          await search.fill('no matching scenario');
          await expect(emptyReady).toBeVisible();
          await expect(form.locator('.ops-selection-row')).toHaveCount(2);
          await expect(form.getByRole('button', { name: words.previous, exact: true })).toBeDisabled();
          await expect(form.getByRole('button', { name: words.next, exact: true })).toBeDisabled();

          const longError = `${locale === 'vi' ? 'Không thể tạo campaign.' : 'Unable to create campaign.'} ${'request-id-'.repeat(90)}`;
          operations.failNext('POST', '/api/v1/campaigns', 503, longError);
          await submit.click();
          await expect(form.getByRole('alert')).toContainText(longError);
          await expect(page.locator('[role="alert"]')).toHaveCount(1);
          await expect(name).toHaveValue('Reviewed campaign');
          await expect(form.locator('.ops-selection-row')).toHaveCount(2);
          await form.getByRole('alert').scrollIntoViewIfNeeded();
          await expectModalFits(form);
          await page.screenshot({ path: testInfo.outputPath('campaign-error.png') });

          const saved = operations.holdNext('POST', '/api/v1/campaigns');
          await submit.click();
          await saved.received;
          await expect(form).toHaveAttribute('aria-busy', 'true');
          await expect(form.locator('input:enabled, select:enabled, textarea:enabled')).toHaveCount(0);
          await expect(form.getByRole('button', { name: /Remove scenario|Bỏ scenario/ }).first()).toBeDisabled();
          await expect(form.getByRole('button', { name: /Remove scenario|Bỏ scenario/ }).last()).toBeDisabled();
          await expect(submit).toBeDisabled();
          await expect(close).toBeDisabled();
          await page.keyboard.press('Escape');
          await expect(dialog).toBeVisible();
          expect(operations.matching('POST', '/api/v1/campaigns')).toHaveLength(2);
          await saved.release();
          await expect(dialog).toHaveCount(0);
          await expect(page.getByRole('button', { name: 'Reviewed campaign', exact: true })).toBeVisible();
          await expectPageFits(page);
        });
      });
    });
  }
}

test.describe('long template labels on a small screen', () => {
  test.use({ devRole: 'SCENARIO_ENGINEER', viewport: { width: 320, height: 800 } });
  test('the Create Scenario fields fit the small screen with the configured template visibility', async ({ workspace: page }) => {
    await page.route('**/api/v1/reference/scenario-templates', route => route.fulfill({ json: [{
      key: 'lead_vehicle_brake', title: 'S'.repeat(120), summary: 'D'.repeat(2000), category: 'following',
      mapName: 'Town01', eventTypes: ['lead_vehicle_brake'], reference: null,
    }] }));
    await openSection(page, 'Scenario Management');
    await page.getByRole('button', { name: 'Switch to Vietnamese', exact: true }).click();
    await page.getByRole('button', { name: 'Tạo kịch bản', exact: true }).click();
    const picker = page.getByRole('combobox', { name: 'Kịch bản mẫu', exact: true });
    if (process.env.VITE_SCENARIO_TEMPLATES !== 'true') {
      await expect(picker).toHaveCount(0);
      await expect(page.getByLabel('Tên kịch bản', { exact: true })).toBeVisible();
      await expect(page.getByLabel('Mô tả', { exact: true })).toBeVisible();
      await expectPageFits(page);
      await expectModalFits(page.locator('.sc-profile'));
      return;
    }
    await expect(picker.locator('option')).toHaveText(['Kịch bản trống', 'S'.repeat(120)]);
    await picker.selectOption('lead_vehicle_brake');
    await expect(page.getByRole('button', { name: 'Tạo từ mẫu' })).toBeVisible();
    await expect(page.getByLabel('Tên kịch bản', { exact: true })).toHaveCount(0);
    await expect(page.getByLabel('Mô tả', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Xem trước kịch bản mẫu' })).toBeVisible();
    await expect(page.getByText(/D{2000}/)).toHaveCount(0);
    await expectPageFits(page);
    await expectModalFits(page.locator('.sc-profile'));
  });
});
