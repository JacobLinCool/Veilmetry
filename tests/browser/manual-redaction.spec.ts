import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';

async function selectText(page: Page, start: number, end: number) {
  await page.getByTestId('text-input').evaluate((editor: HTMLTextAreaElement, [start, end]) => {
    editor.focus();
    editor.setSelectionRange(start, end);
    editor.dispatchEvent(new Event('select', { bubbles: true }));
  }, [start, end]);
}

async function toggleSave(page: Page) {
  await page.getByTestId('source-menu').click();
  await page.getByTestId('toggle-source-save').click();
}

async function openLevels(page: Page) {
  await page.getByTestId('open-settings').click();
  await page.getByTestId('ai-levels').locator('summary').click();
}

function withPrivateMetadata(png: Buffer, text: string): Buffer {
  const type = Buffer.from('tEXt');
  const data = Buffer.from(`Comment\0${text}`);
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  type.copy(chunk, 4);
  data.copy(chunk, 8);
  let crc = 0xffffffff;
  for (const byte of chunk.subarray(4, -4)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  chunk.writeUInt32BE((crc ^ 0xffffffff) >>> 0, chunk.length - 4);
  return Buffer.concat([png.subarray(0, -12), chunk, png.subarray(-12)]);
}

test('manual text protection, reveal and reset are reflected in the exported file', async ({ page }) => {
  await page.goto('/zh-hant/');
  const original = 'Meet Alex Chen on Friday.';
  await page.getByTestId('start-text').click();
  await page.getByTestId('text-input').fill(original);

  await selectText(page, 5, 14);
  await page.getByTestId('manual-protect').click();
  await page.getByTestId('view-preview').click();
  await expect(page.getByTestId('sanitized-text')).toHaveText('Meet █ on Friday.');

  await page.getByTestId('view-edit').click();
  await page.getByTestId('view-original').click();
  await selectText(page, 10, 14);
  await page.getByTestId('manual-reveal').click();
  await page.getByTestId('view-preview').click();
  await expect(page.getByTestId('sanitized-text')).toHaveText('Meet █Chen on Friday.');
  await page.getByTestId('undo').click();
  await expect(page.getByTestId('sanitized-text')).toHaveText('Meet █ on Friday.');
  await page.getByTestId('redo').click();
  await expect(page.getByTestId('sanitized-text')).toHaveText('Meet █Chen on Friday.');

  const downloadPromise = page.waitForEvent('download');
  await page.getByTestId('export').click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.txt$/);
  expect(await readFile((await download.path())!, 'utf8')).toBe('Meet █Chen on Friday.');
  await page.getByTestId('view-edit').click();
  await page.getByTestId('view-original').click();
  await expect(page.getByTestId('text-input')).toHaveValue(original);

  await selectText(page, 5, 14);
  await page.getByTestId('manual-auto').click();
  await page.getByTestId('view-preview').click();
  await expect(page.getByTestId('sanitized-text')).toHaveText(original);
  await page.getByTestId('reset-masks').click();
  await expect(page.getByTestId('sanitized-text')).toHaveText(original);
  await page.getByTestId('view-edit').click();
  await expect(page.getByTestId('region-count')).toHaveText('0');
});

test('manual image coordinates produce an opaque PNG without source metadata', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/zh-hant/');
  await expect(page.getByTestId('workspace-empty')).toBeVisible();
  const input = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 20;
    canvas.height = 16;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#db6143';
    context.fillRect(0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  const privateMetadata = 'private location stored in the source PNG';
  const originalPng = withPrivateMetadata(Buffer.from(input, 'base64'), privateMetadata);
  expect(originalPng.includes(privateMetadata)).toBe(true);
  await page.getByTestId('image-input').setInputFiles({ name: 'fixture.png', mimeType: 'image/png', buffer: originalPng });

  await page.getByTestId('advanced-coordinates').locator('summary').click();
  for (const [axis, value] of Object.entries({ x: '2', y: '3', width: '6', height: '4' })) {
    await page.getByTestId(`image-rect-${axis}`).fill(value);
  }
  await page.getByTestId('apply-coordinates').click();
  await page.getByTestId('manual-protect').click();
  await page.getByTestId('view-preview').click();
  await expect(page.getByTestId('preview-image')).toBeVisible();

  const downloadPromise = page.waitForEvent('download');
  await page.getByTestId('export').click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.png$/);
  const exported = await readFile((await download.path())!);
  expect(exported.includes(privateMetadata)).toBe(false);
  const result = await page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    const pixel = (x: number, y: number) => Array.from(context.getImageData(x, y, 1, 1).data);
    return { width: image.width, height: image.height, protected: pixel(2, 3), outside: pixel(8, 3) };
  }, exported.toString('base64'));
  expect(result).toEqual({ width: 20, height: 16, protected: [0, 0, 0, 255], outside: [219, 97, 67, 255] });

  await page.getByTestId('copy-output').click();
  await expect(page.getByText('已複製遮蔽結果。', { exact: true })).toBeVisible();
  const copiedPixel = await page.evaluate(async () => {
    const items = await navigator.clipboard.read();
    const item = items.find(({ types }) => types.includes('image/png'));
    if (!item) throw new Error('Clipboard did not contain a PNG');
    const bitmap = await createImageBitmap(await item.getType('image/png'));
    try {
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext('2d')!;
      context.drawImage(bitmap, 0, 0);
      return Array.from(context.getImageData(2, 3, 1, 1).data);
    } finally { bitmap.close(); }
  });
  expect(copiedPixel).toEqual([0, 0, 0, 255]);
});

test('offline workspace drops ephemeral notes and restores only an explicitly saved copy', async ({ page, context }) => {
  await page.goto('/zh-hant/');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise<void>((resolve) => navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true }));
    }
  });
  await context.setOffline(true);
  await page.reload();

  await page.getByTestId('start-text').click();
  await page.getByTestId('text-input').fill('discard this source');
  await expect(page.getByTestId('workspace-state')).toHaveAttribute('data-status', 'temporary');
  await page.reload();
  await expect(page.getByTestId('workspace-empty')).toBeVisible();
  await expect(page.getByTestId('workspace-item')).toHaveCount(0);

  await page.getByTestId('start-text').click();
  await page.getByTestId('text-input').fill('private info');
  await selectText(page, 0, 7);
  await page.getByTestId('manual-protect').click();
  await toggleSave(page);
  await expect(page.getByTestId('workspace-state')).toHaveAttribute('data-status', 'saved');
  await page.reload();
  await page.getByTestId('view-preview').click();
  await expect(page.getByTestId('sanitized-text')).toHaveText('█ info');
  await toggleSave(page);
  await expect(page.getByTestId('workspace-state')).toHaveAttribute('data-status', 'temporary');
  await expect(page.getByTestId('sanitized-text')).toHaveText('█ info');
  await page.reload();
  await expect(page.getByTestId('workspace-empty')).toBeVisible();
  await expect(page.getByTestId('workspace-item')).toHaveCount(0);
});

test('profiles persist, preserve manual decisions, and copy only verified text', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/zh-hant/');
  await page.getByTestId('start-text').click();
  await page.getByTestId('text-input').fill('Name: Alex Chen');
  await selectText(page, 6, 15);
  await page.getByTestId('manual-protect').click();

  await openLevels(page);
  await page.getByTestId('policy-identity').press('Home');
  await page.getByTestId('profile-save').click();
  await page.getByTestId('profile-name').fill('只保護手動範圍');
  await page.getByTestId('profile-confirm').click();
  const select = page.getByTestId('profile-select');
  await expect(select.locator('option:checked')).toHaveText('只保護手動範圍');
  await select.selectOption('maximum');
  await expect(page.getByTestId('policy-time')).toHaveValue('4');
  await select.selectOption({ label: '只保護手動範圍' });
  await expect(page.getByTestId('policy-identity')).toHaveValue('0');
  await page.getByTestId('close-settings').click();

  await page.getByTestId('view-preview').click();
  await expect(page.getByTestId('sanitized-text')).toHaveText('Name: █');
  await expect(page.getByTestId('override-row').filter({ hasText: 'Alex Chen' })).toHaveCount(0);
  await page.getByTestId('copy-output').click();
  await expect(page.getByText('已複製遮蔽結果。', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('Name: █');

  await page.reload();
  await openLevels(page);
  await expect(select.locator('option:checked')).toHaveText('只保護手動範圍');
  await expect(page.getByTestId('policy-identity')).toHaveValue('0');
});

test('a stale tab cannot overwrite masks and a live tab refreshes its verified preview', async ({ page, context }) => {
  await page.goto('/zh-hant/');
  await page.getByTestId('start-text').click();
  await page.getByTestId('text-input').fill('Secret draft');
  await toggleSave(page);
  await expect(page.getByTestId('workspace-state')).toHaveAttribute('data-status', 'saved');

  const observer = await context.newPage();
  await observer.goto('/zh-hant/');
  await observer.getByTestId('view-preview').click();
  await expect(observer.getByTestId('sanitized-text')).toHaveText('Secret draft');

  // Hold change notifications for one tab so the write transaction sees a genuinely stale revision.
  const stale = await context.newPage();
  await stale.addInitScript(() => { Object.defineProperty(window, 'BroadcastChannel', { value: undefined }); });
  await stale.goto('/zh-hant/');
  await expect(stale.getByTestId('text-input')).toHaveValue('Secret draft');

  await selectText(page, 0, 6);
  await page.getByTestId('manual-protect').click();
  await expect(observer.getByTestId('sanitized-text')).toHaveText('█ draft');
  await expect(observer.getByTestId('export')).toBeEnabled();

  await stale.getByTestId('source-menu').click();
  await stale.getByRole('button', { name: '重新命名' }).click();
  await stale.getByTestId('source-name').fill('過期的改名');
  await stale.getByTestId('source-name').press('Enter');
  await expect(stale.getByTestId('workspace-conflict')).toBeVisible();
  await expect(stale.getByRole('heading', { name: '未命名文字' })).toBeVisible();
  await stale.getByTestId('view-preview').click();
  await expect(stale.getByTestId('sanitized-text')).toHaveText('█ draft');
  await expect(stale.getByTestId('export')).toBeEnabled();
});

test('detects hidden format controls without rewriting the verbatim export', async ({ page }) => {
  const source = 'Sec\u202eret\u200b ok';
  await page.goto('/zh-hant/');
  await page.getByTestId('start-text').click();
  await page.getByTestId('text-input').fill(source);
  await expect(page.getByTestId('hidden-format-warning')).toContainText('2 個隱藏字元');
  await page.getByTestId('view-preview').click();
  await expect(page.getByTestId('analysis-state')).toHaveAttribute('data-status', 'not-run');
  const downloadPromise = page.waitForEvent('download');
  await page.getByTestId('export').click();
  expect(await readFile((await (await downloadPromise).path())!, 'utf8')).toBe(source);

  await page.getByTestId('view-edit').click();
  await selectText(page, 0, 3);
  await page.getByTestId('manual-protect').click();
  await expect(page.getByTestId('region-count')).toHaveText('1');
  await page.getByTestId('remove-hidden-format').click();
  await expect(page.getByTestId('text-input')).toHaveValue('Secret ok');
  await expect(page.getByTestId('hidden-format-warning')).toHaveCount(0);
  await expect(page.getByTestId('region-count')).toHaveText('0');
});

test('upgrades legacy originals once into memory and removes their old disk copies', async ({ page }) => {
  await page.goto('/icons/mark-192.png');
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('veilmetry-workspace', 1);
    request.onupgradeneeded = () => {
      const database = request.result;
      const items = database.createObjectStore('items', { keyPath: 'id' });
      database.createObjectStore('preferences');
      items.add({ id: 'legacy', title: '舊版來源', kind: 'text', updatedAt: 1, text: 'legacy original', annotations: [], overrides: [] });
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => { request.result.close(); resolve(); };
  }));

  await page.goto('/zh-hant/');
  await expect(page.getByTestId('text-input')).toHaveValue('legacy original');
  await expect(page.getByText('1 筆舊版資料已移入目前工作階段', { exact: false })).toBeVisible();
  await expect(page.getByTestId('workspace-state')).toHaveAttribute('data-status', 'temporary');
  await expect(page.getByTestId('analysis-state')).toHaveAttribute('data-status', 'not-run');
  await page.reload();
  await expect(page.getByTestId('workspace-empty')).toBeVisible();
  await expect(page.getByTestId('workspace-item')).toHaveCount(0);
  await expect(page.getByTestId('workspace-item').filter({ hasText: '舊版來源' })).toHaveCount(0);
});

test('restores complete-empty and incomplete analysis outcomes distinctly', async ({ page }) => {
  await page.goto('/zh-hant/');
  await expect(page.getByTestId('workspace-empty')).toBeVisible();
  await page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('veilmetry-workspace', 2);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const transaction = database.transaction('saved-items', 'readwrite');
        const store = transaction.objectStore('saved-items');
        transaction.oncomplete = () => resolve();
        transaction.onabort = () => reject(transaction.error);
        const source = { revision: 'fixture', updatedAt: 1, kind: 'text', text: 'sample text', annotations: [], overrides: [] };
        store.add({ ...source, id: 'complete', title: '結果為空', updatedAt: 2, analysis: { status: 'complete' } });
        store.add({ ...source, id: 'incomplete', title: '結果不完整', analysis: { status: 'incomplete', issueCount: 1, issueCodes: ['invalid-region'] } });
      });
    } finally { database.close(); }
  });
  await page.reload();
  const status = page.getByTestId('analysis-state');
  await expect(status).toHaveAttribute('data-status', 'complete');
  await expect(status).toContainText('沒有找到遮蔽建議');
  await page.getByTestId('workspace-item').filter({ hasText: '結果不完整' }).click();
  await expect(status).toHaveAttribute('data-status', 'incomplete');
  await expect(status).not.toContainText('沒有找到遮蔽建議');
  await expect(status).toContainText('對不上原文或圖片範圍');
});

test('confirmed device cleanup removes work, model storage and offline assets within this PWA', async ({ page }) => {
  await page.goto('/zh-hant/');
  await page.getByTestId('start-text').click();
  await page.getByTestId('text-input').fill('reviewed original');
  await toggleSave(page);
  await expect(page.getByTestId('workspace-state')).toHaveAttribute('data-status', 'saved');
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  const modelCache = 'veilmetry-lfm-66c9ffac70c3d986fe762cb59fb82372c58e97a9';
  await page.evaluate(async (name) => {
    await caches.open('unrelated-test-cache');
    const root = await navigator.storage.getDirectory();
    await root.getDirectoryHandle('unrelated-test-dir', { create: true });
    const model = await root.getDirectoryHandle(name, { create: true });
    await model.getFileHandle('release-test-marker', { create: true });
  }, modelCache);

  await page.getByTestId('open-settings').click();
  await page.getByTestId('clear-device-data').click();
  await page.getByTestId('confirm-clear-device-data').click();
  await expect(page.getByText('已清除此應用程式的本機資料。')).toBeVisible();
  await expect(page.getByTestId('workspace-item')).toHaveCount(0);
  const remaining = await page.evaluate(async (name) => {
    const keys = await caches.keys();
    const root = await navigator.storage.getDirectory();
    const model = await root.getDirectoryHandle(name).then(() => true, () => false);
    const unrelated = await root.getDirectoryHandle('unrelated-test-dir').then(() => true, () => false);
    const ownRegistrations = (await navigator.serviceWorker.getRegistrations())
      .filter((registration) => registration.scope === `${location.origin}/`);
    return { ownCache: keys.some((key) => key.startsWith('veilmetry-app:')), unrelatedCache: keys.includes('unrelated-test-cache'), model, unrelated, registrations: ownRegistrations.length };
  }, modelCache);
  expect(remaining).toEqual({ ownCache: false, unrelatedCache: true, model: false, unrelated: true, registrations: 0 });
  await page.reload();
  await expect(page.getByTestId('workspace-empty')).toBeVisible();
  await expect(page.getByTestId('workspace-item')).toHaveCount(0);
});
