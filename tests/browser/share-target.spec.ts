import { expect, test, type Page } from '@playwright/test';

async function shareStorage(page: Page) {
  return page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('veilmetry-workspace', 2);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const transaction = database.transaction(['share-inbox', 'saved-items']);
      const pending = transaction.objectStore('share-inbox').getAll();
      const saved = transaction.objectStore('saved-items').count();
      return await new Promise<{
        pending: { token: string; expiresAt: number; items: { kind: string; title: string; text?: string; type?: string; size?: number }[] }[];
        saved: number;
      }>((resolve, reject) => {
        transaction.onabort = () => reject(transaction.error);
        transaction.oncomplete = () => resolve({
          pending: pending.result.map(({ token, expiresAt, items }) => ({
            token, expiresAt,
            items: items.map(({ kind, title, text, file }) => ({ kind, title, text, type: file?.type, size: file?.size })),
          })),
          saved: saved.result,
        });
      });
    } finally { database.close(); }
  });
}

test('installed worker queues multipart shares offline and consumes them once into session memory', async ({ page, context }) => {
  await page.goto('/zh-hant/');
  await expect(page.getByTestId('start-text')).toBeEnabled();
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await context.setOffline(true);

  const result = await page.evaluate(async () => {
    const image = document.createElement('canvas');
    image.width = image.height = 1;
    const png = await new Promise<Blob>((resolve, reject) => {
      image.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Could not encode fixture')));
    });
    const form = new FormData();
    form.set('title', '本機分享測試');
    form.set('text', '收到的文字');
    form.append('images', png, 'shared.png');
    const response = await fetch('/zh-hant/_share-target', { method: 'POST', body: form, redirect: 'manual' });
    return response.type;
  });
  expect(result).toBe('opaqueredirect');

  const before = await shareStorage(page);
  expect(before.saved).toBe(0);
  expect(before.pending).toHaveLength(1);
  const receipt = before.pending[0]!;
  expect(receipt.token).toMatch(/^[\da-f-]{36}$/i);
  expect(receipt.expiresAt - Date.now()).toBeGreaterThan(0);
  expect(receipt.expiresAt - Date.now()).toBeLessThanOrEqual(180_000);
  expect(receipt.items).toContainEqual(expect.objectContaining({ kind: 'text', title: '本機分享測試', text: '收到的文字' }));
  const image = receipt.items.find((item) => item.kind === 'image');
  expect(image).toMatchObject({ title: 'shared.png', type: 'image/png' });
  expect(image?.size).toBeGreaterThan(8);

  // Native share triggers a navigation; a fetch with manual redirect hides the location header.
  const landing = `/zh-hant/?share=received#share=${receipt.token}`;
  await page.goto(landing);
  await expect(page.getByTestId('workspace-item').filter({ hasText: 'shared.png' })).toHaveAttribute('aria-current', 'true');
  await expect(page.getByRole('heading', { level: 1, name: 'shared.png' })).toBeVisible();
  await page.getByTestId('workspace-item').filter({ hasText: '本機分享測試' }).click();
  await expect(page.getByTestId('text-input')).toHaveValue('收到的文字');
  await expect(page).toHaveURL(/\/zh-hant\/$/);
  expect(await shareStorage(page)).toEqual({ pending: [], saved: 0 });

  const replay = await context.newPage();
  await replay.goto(landing);
  await expect(replay.getByRole('alert')).toContainText('已逾期或已在另一分頁開啟');
  await expect(replay.getByTestId('workspace-empty')).toBeVisible();
  await expect(replay.getByTestId('workspace-item')).toHaveCount(0);
  await replay.getByTestId('start-text').click();
  const input = replay.getByTestId('text-input');
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('');
  expect(await shareStorage(replay)).toEqual({ pending: [], saved: 0 });
});

test('an expired share receipt cannot open its payload', async ({ page }) => {
  await page.goto('/zh-hant/');
  await expect(page.getByTestId('start-text')).toBeEnabled();
  const token = await page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('veilmetry-workspace', 2);
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      const token = crypto.randomUUID();
      await new Promise<void>((resolve, reject) => {
        const transaction = database.transaction('share-inbox', 'readwrite');
        transaction.oncomplete = () => resolve();
        transaction.onabort = () => reject(transaction.error);
        transaction.objectStore('share-inbox').add({
          token, expiresAt: Date.now() - 1,
          items: [{ id: 'expired', revision: 'fixture', title: '已過期', updatedAt: 0, kind: 'text', text: 'expired secret', analysis: { status: 'not-run' }, annotations: [], overrides: [] }],
        });
      });
      return token;
    } finally { database.close(); }
  });
  await page.goto(`/zh-hant/?share=received#share=${token}`);
  await expect(page.getByRole('alert')).toContainText('已逾期或已在另一分頁開啟');
  await expect(page.getByTestId('workspace-empty')).toBeVisible();
  await expect(page.getByTestId('workspace-item')).toHaveCount(0);
  await page.getByTestId('start-text').click();
  const input = page.getByTestId('text-input');
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('');
  expect(await shareStorage(page)).toEqual({ pending: [], saved: 0 });
});
