import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, test, type Locator } from '@playwright/test';
import { rasterizeImageRegion, type ImageQuad } from '../../packages/privacy-core/dist/index.js';
import { MODEL_BYTES } from '../../packages/model-lfm/src/assets';

async function expectSuccess(state: Locator, status: 'ready' | 'complete') {
  await expect(state).toHaveAttribute('data-status', new RegExp(`^(?:${status}|incomplete|error|unavailable|cancelled)$`));
  expect(await state.getAttribute('data-status'), (await state.textContent()) ?? '').toBe(status);
}

test('official LFM3-VL-2B runs text, tilted-image OCR and refinement locally', async ({ page, context, baseURL }) => {
  const outbound: Array<{ url: URL; method: string; body: string | null }> = [];
  context.on('request', (request) => {
    const url = new URL(request.url());
    if (url.origin !== baseURL) {
      outbound.push({ url, method: request.method(), body: request.postData() });
    }
  });
  await page.addInitScript(() => {
    const messages: unknown[] = [];
    Object.defineProperty(window, 'refinementMessages', { value: messages });
    const original = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message: unknown, options?: Transferable[] | StructuredSerializeOptions) {
      if (message && typeof message === 'object' && 'kind' in message && message.kind === 'refine') messages.push(structuredClone(message));
      Reflect.apply(original, this, options === undefined ? [message] : [message, options]);
    };
  });

  await page.goto('/zh-hant/');
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)), { timeout: 30_000 }).toBe(true);
  await page.getByTestId('open-settings').click();
  await page.getByTestId('model-settings').locator(':scope > summary').click();
  const modelState = page.getByTestId('model-state');
  const loadButton = page.getByTestId('model-load');
  await loadButton.click({ timeout: 30_000 });
  await expect(modelState).toHaveAttribute('data-status', 'loading');
  await expect(modelState).toContainText('正在下載');
  await expect(modelState.getByRole('progressbar')).toHaveAttribute('value', /^[1-9]\d*$/, { timeout: 30_000 });
  await page.getByTestId('model-cancel').click({ timeout: 30_000 });
  await expect(modelState).toHaveAttribute('data-status', 'idle');
  await loadButton.click({ timeout: 30_000 });
  await expectSuccess(modelState, 'ready');
  const assetRequests = outbound.length;
  await context.setOffline(true);

  const text = 'My name is Alice Monroe.';
  await page.getByTestId('close-settings').click();
  await page.getByTestId('start-text').click();
  await page.getByTestId('text-input').fill(text);
  await page.getByTestId('analysis-start').click();
  await expectSuccess(page.getByTestId('analysis-state'), 'complete');

  const spans = await page.getByTestId('annotation-row').evaluateAll((rows) => rows.map((row) => ({
    start: Number(row.getAttribute('data-start')),
    end: Number(row.getAttribute('data-end')),
    categories: row.getAttribute('data-categories')
  })));
  expect(spans.some(({ start, end, categories }) =>
    start >= 0 && end <= text.length && start < end && categories?.split(',').includes('identity') &&
    /Alice|Monroe/.test(text.slice(start, end))
  )).toBe(true);

  await page.getByTestId('ai-levels').locator('summary').click();
  await page.getByTestId('policy-location').press('Home');
  await page.getByTestId('policy-time').press('Home');
  await page.getByTestId('policy-identity').press('End');
  await page.getByTestId('view-preview').click();
  await expect(page.getByTestId('sanitized-text')).toContainText('█');
  await expect(page.getByTestId('sanitized-text')).not.toContainText(/Alice|Monroe/);
  await page.getByTestId('view-edit').click();
  await page.getByTestId('ai-levels').locator('summary').click();
  await page.getByTestId('policy-identity').press('Home');
  await page.getByTestId('view-preview').click();
  await expect(page.getByTestId('sanitized-text')).toHaveText(text);

  await page.getByTestId('view-edit').click();
  await page.getByTestId('text-region').filter({ hasText: 'Alice Monroe' }).click();
  await page.getByTestId('manual-protect').click();
  await page.getByTestId('view-preview').click();
  await expect(page.getByTestId('sanitized-text')).toHaveText('My name is █.');
  await page.getByTestId('view-edit').click();
  await page.getByTestId('manual-auto').click();
  await expect(page.getByTestId('analysis-state')).toHaveAttribute('data-status', 'complete');

  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 256;
    const drawing = canvas.getContext('2d')!;
    drawing.fillStyle = 'white';
    drawing.fillRect(0, 0, canvas.width, canvas.height);
    drawing.fillStyle = 'black';
    drawing.font = 'bold 46px Arial';
    drawing.translate(48, 170);
    drawing.rotate(-10 * Math.PI / 180);
    drawing.fillText('+1 202-555-0147', 0, 0);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await page.getByTestId('image-input').setInputFiles({ name: 'phone.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await page.getByTestId('analysis-start').click();
  await expect(page.getByTestId('analysis-state')).toHaveAttribute('data-status', /^(complete|incomplete)$/);

  const phoneReader = page.getByTestId('annotation-row').and(page.locator('[data-region-id^="annotation:ocr:"][data-categories*="identity"]'));
  await expect(phoneReader).toHaveAttribute('data-region-kind', 'image-quad');
  const quad: ImageQuad = { kind: 'image-quad', points: JSON.parse((await phoneReader.getAttribute('data-points'))!) };
  const runs = rasterizeImageRegion({ width: 512, height: 256 }, quad);
  expect(runs.some(({ x, y, width, height }) => x <= 230 && 230 < x + width && y <= 121 && 121 < y + height)).toBe(true);
  expect(runs.reduce((total, { width, height }) => total + width * height, 0)).toBeLessThan(512 * 256 / 2);
  expect(Math.abs(quad.points[0].y - quad.points[1].y)).toBeGreaterThan(15);

  await page.getByTestId('ai-levels').locator('summary').click();
  await page.getByTestId('policy-identity').press('End');
  await page.getByTestId('view-preview').click();
  await expect.poll(() => page.getByTestId('preview-image').evaluate((canvas: HTMLCanvasElement, masks) => {
    const rgba = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
    return masks.every(({ x, y, width, height }) => {
      for (let row = y; row < y + height; row++) {
        for (let col = x; col < x + width; col++) {
          const pixel = (row * canvas.width + col) * 4;
          if (rgba[pixel] !== 0 || rgba[pixel + 1] !== 0 || rgba[pixel + 2] !== 0 || rgba[pixel + 3] !== 255) return false;
        }
      }
      return true;
    });
  }, runs)).toBe(true);

  await page.getByTestId('mode-text').click();
  await page.getByTestId('text-input').fill('We was meeting Rhea Morgan yesterday.');
  await page.getByTestId('text-input').evaluate((editor: HTMLTextAreaElement) => {
    editor.focus();
    editor.setSelectionRange(15, 26);
    editor.dispatchEvent(new Event('select', { bubbles: true }));
  });
  await page.getByTestId('manual-protect').click();
  await page.getByTestId('view-preview').click();
  const regular = page.getByTestId('sanitized-text');
  await expect(regular).toHaveText('We was meeting █ yesterday.');
  await page.getByTestId('text-refinement').locator('summary').click();
  await expect(page.getByTestId('export-refined')).toHaveCount(0);
  await page.getByTestId('refine-start').click();
  await expect(page.getByTestId('refine-status')).toHaveAttribute('data-state', /^(?:complete|incomplete|notice)$/);
  await expect(page.getByTestId('refined-text')).toHaveText('We were meeting █ yesterday.');
  await expect(page.getByTestId('refine-findings')).toContainText('yesterday');
  expect(await page.evaluate(() => Reflect.get(window, 'refinementMessages'))).toEqual([
    { kind: 'refine', text: 'We was meeting █ yesterday.' },
  ]);
  await expect(regular).toHaveText('We was meeting █ yesterday.');
  await page.getByTestId('refine-accept').click();
  const downloadPromise = page.waitForEvent('download');
  await page.getByTestId('export-refined').click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('veilmetry-refined.txt');
  expect(await readFile((await download.path())!, 'utf8')).toBe('We were meeting █ yesterday.');
  await page.getByTestId('reset-masks').click();
  await expect(page.getByTestId('export-refined')).toHaveCount(0);

  const negativeImage = fileURLToPath(new URL('../../benchmark/fixtures/i09.png', import.meta.url));
  await page.getByTestId('image-input').setInputFiles(negativeImage);
  await expect(page.getByTestId('analysis-state')).toHaveAttribute('data-status', 'not-run');
  await page.getByTestId('analysis-start').click();
  const emptyState = page.getByTestId('analysis-state');
  await expect(emptyState).toHaveAttribute('data-status', /^(complete|incomplete)$/);
  const emptyOutcome = (await emptyState.getAttribute('data-status'))!;
  await expect(page.getByTestId('annotation-row')).toHaveCount(0);
  await page.getByTestId('source-menu').click();
  await page.getByTestId('toggle-source-save').click();
  await expect(page.getByTestId('workspace-state')).toHaveAttribute('data-status', 'saved');

  await page.reload();
  await expect(emptyState).toHaveAttribute('data-status', emptyOutcome);
  await expect(page.getByTestId('annotation-row')).toHaveCount(0);
  await page.getByTestId('open-model').click();
  await loadButton.click({ timeout: 30_000 });
  await expectSuccess(modelState, 'ready');
  await expect(page.getByTestId('model-cached-size')).toHaveAttribute('data-bytes', String(MODEL_BYTES));
  await page.getByTestId('model-clear').click();
  await page.getByTestId('model-clear-confirm').click();
  await expect(page.getByTestId('model-cached-size')).toHaveAttribute('data-bytes', '0');

  expect(assetRequests).toBeGreaterThan(0);
  expect(outbound).toHaveLength(assetRequests);
  expect(outbound.every(({ url, method, body }) => {
    const host = url.hostname;
    return url.protocol === 'https:' && method === 'GET' && body === null &&
      (host === 'huggingface.co' || host.endsWith('.huggingface.co') || host.endsWith('.hf.co'));
  })).toBe(true);
});
