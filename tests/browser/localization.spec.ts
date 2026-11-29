import { expect, test, type Page } from '@playwright/test';

test.use({ locale: 'zh-Hant', launchOptions: { args: ['--disable-gpu'] } });

async function chooseLanguage(page: Page, name: 'English' | '繁體中文') {
  await page.getByTestId('language-menu').click();
  await page.getByRole('link', { name, exact: true }).click();
}

test('suggests the browser language and preserves an unsaved draft and preview when switching', async ({ page, context }) => {
  await page.goto('/');
  const suggestion = page.getByRole('link', { name: 'Switch to 繁體中文', exact: true });
  await expect(suggestion).toHaveAttribute('href', '/zh-hant/');
  await expect(page).toHaveURL((url) => url.pathname === '/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  expect(await page.evaluate(() => navigator.language)).toBe('zh-Hant');

  const draft = 'Meet 王小明 in Reykjavík at 16:20 — 研究備忘 🧪';
  await page.getByTestId('start-text').click();
  await page.getByTestId('text-input').fill(draft);
  await expect(page.getByTestId('workspace-state')).toHaveAttribute('data-status', 'temporary');
  await page.getByTestId('view-preview').click();
  await expect(page.getByRole('heading', { name: 'Output preview' })).toBeVisible();
  await expect(page.getByTestId('sanitized-text')).toHaveText(draft);

  await chooseLanguage(page, '繁體中文');
  await expect(page).toHaveURL(/\/zh-hant\/$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-Hant');
  await expect(page.getByRole('heading', { name: '輸出預覽' })).toBeVisible();
  await expect(page.getByTestId('sanitized-text')).toHaveText(draft);

  const reopened = await context.newPage();
  await reopened.goto('/');
  await expect(reopened).toHaveURL(/\/zh-hant\/$/);
  await expect(reopened.locator('html')).toHaveAttribute('lang', 'zh-Hant');
  await expect(reopened.getByTestId('workspace-item')).toHaveCount(0);
  await reopened.close();

  await chooseLanguage(page, 'English');
  await expect(page).toHaveURL((url) => url.pathname === '/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('heading', { name: 'Output preview' })).toBeVisible();
  await expect(page.getByTestId('sanitized-text')).toHaveText(draft);
  await page.getByTestId('view-edit').click();
  await expect(page.getByTestId('text-input')).toHaveValue(draft);

  await page.goto('/');
  await expect(page.getByTestId('start-text')).toBeEnabled();
  await expect(page.getByTestId('workspace-item')).toHaveCount(0);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(suggestion).toHaveCount(0);
});

test('honors an explicit locale without WebGPU and serves both cached locale pages offline', async ({ page, context }) => {
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Switch to 繁體中文', exact: true })).toBeVisible();
  await chooseLanguage(page, 'English');
  await expect(page.getByRole('link', { name: 'Switch to 繁體中文', exact: true })).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  await expect.poll(() => page.evaluate(async () => {
    const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
    return Boolean(await gpu?.requestAdapter());
  })).toBe(false);

  await context.setOffline(true);
  await page.goto('/zh-hant/');
  await expect(page).toHaveURL(/\/zh-hant\/$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-Hant');
  await page.getByTestId('start-text').click();
  await page.getByTestId('text-input').fill('Manual editing stays available.');
  await expect(page.getByText('這個瀏覽器無法使用本機 AI。', { exact: false })).toBeVisible();
  await expect(page.getByTestId('analysis-start')).toHaveCount(0);

  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.getByTestId('start-text').click();
  await page.getByTestId('text-input').fill('Manual editing stays available.');
  await expect(page.getByText('Local AI is unavailable in this browser.', { exact: false })).toBeVisible();
  await expect(page.getByTestId('analysis-start')).toHaveCount(0);
});
