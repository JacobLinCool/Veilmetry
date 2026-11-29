import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

test.use({
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
  launchOptions: { args: ['--disable-gpu'] },
});

test('without a WebGPU adapter, start empty, select without revealing, undo a reveal, and export', async ({ page }) => {
  await page.goto('/zh-hant/');
  const findAdapter = () => page.evaluate(async () => {
    const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
    return Boolean(await gpu?.requestAdapter());
  });
  await expect.poll(findAdapter).toBe(false);
  await expect(page.getByTestId('workspace-item')).toHaveCount(0);
  await expect(page.getByText('也可將圖片檔案拖曳到這裡。')).toHaveCount(0);
  await page.getByTestId('start-text').click();
  const input = page.getByTestId('text-input');
  await expect(input).toBeFocused();
  await page.getByTestId('rail-toggle').click();
  await page.getByTestId('mode-text').click();
  await expect(page.getByTestId('workspace-item')).toHaveCount(1);

  await input.fill('Send to Alice Lin.');
  await expect(page.getByText('這個瀏覽器無法使用本機 AI。', { exact: false })).toBeVisible();
  await expect(page.getByTestId('analysis-start')).toHaveCount(0);
  await expect(page.getByTestId('manual-protect')).toHaveCount(0);
  await page.getByTestId('view-preview').click();
  await expect(page.getByTestId('preview-mask-state')).toHaveText('預覽沒有遮蔽，輸出會保留完整內容。');
  await expect(page.getByTestId('analysis-state')).toContainText('尚未用 AI 分析');
  await page.getByTestId('view-edit').click();

  await input.evaluate((textarea: HTMLTextAreaElement) => {
    textarea.focus();
    textarea.setSelectionRange(8, 17);
    textarea.dispatchEvent(new Event('select', { bubbles: true }));
  });
  await page.getByTestId('manual-protect').click();
  const region = page.getByTestId('text-region');
  await expect(region).toHaveAttribute('data-mask-state', 'masked');
  await region.tap();
  await expect(region).toHaveAttribute('aria-pressed', 'true');
  await expect(region).toHaveAttribute('data-mask-state', 'masked');
  await region.press('Enter');
  await expect(region).toHaveAttribute('data-mask-state', 'masked');

  await page.getByTestId('manual-reveal').click();
  await expect(region).toHaveAttribute('data-mask-state', 'revealed');
  await page.getByTestId('undo').click();
  await expect(region).toHaveAttribute('data-mask-state', 'masked');
  await page.getByTestId('view-preview').click();
  await expect(page.getByTestId('sanitized-text')).toHaveText('Send to █.');
  await expect(page.getByTestId('text-region')).toHaveCount(0);
  const downloadPromise = page.waitForEvent('download');
  await page.getByTestId('export').click();
  expect(await readFile((await (await downloadPromise).path())!, 'utf8')).toBe('Send to █.');
});
