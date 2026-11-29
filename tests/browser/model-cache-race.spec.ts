import { expect, test } from '@playwright/test';

const modelRevision = '66c9ffac70c3d986fe762cb59fb82372c58e97a9';

test('model cache clear waits for its own pending storage measurement', async ({ page }) => {
  await page.goto('/zh-hant/');
  await page.evaluate(async (revision) => {
    const root = await navigator.storage.getDirectory();
    const cache = await root.getDirectoryHandle(`veilmetry-lfm-${revision}`, { create: true });
    const config = await cache.getFileHandle('config.json', { create: true });
    const writer = await config.createWritable();
    await writer.write('x');
    await writer.close();
  }, modelRevision);
  await page.getByTestId('open-settings').click();
  const modelSettings = page.getByTestId('model-settings');
  await modelSettings.locator(':scope > summary').click();
  await expect(modelSettings).toHaveJSProperty('open', true);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByTestId('model-cached-size')).toHaveAttribute('data-bytes', '1');
  await page.getByTestId('model-clear').click();

  await page.evaluate((revision) => {
    const acquire = navigator.locks.request.bind(navigator.locks);
    const target = `veilmetry:lfm-cache:${revision}`;
    const hold = Promise.withResolvers<void>();
    const recorded = { reading: false, exclusiveRequests: 0, release: hold.resolve };
    Object.assign(window, { recordedCacheLock: recorded });
    navigator.locks.request = ((name: string, options: LockOptions, callback: LockGrantedCallback) => {
      if (name === target) {
        if (options.mode === 'shared' && !recorded.reading) {
          return acquire(name, options, async (lock) => {
            recorded.reading = true;
            await hold.promise;
            return callback(lock);
          });
        }
        if (options.ifAvailable) recorded.exclusiveRequests += 1;
      }
      return acquire(name, options, callback);
    }) as typeof navigator.locks.request;
    window.dispatchEvent(new Event('focus'));
  }, modelRevision);

  type LockProbe = Window & { recordedCacheLock: { reading: boolean; exclusiveRequests: number; release(): void } };
  await expect.poll(() => page.evaluate(() => (window as unknown as LockProbe).recordedCacheLock.reading)).toBe(true);
  try {
    await page.getByTestId('model-clear-confirm').click();
    await expect(page.getByTestId('model-state')).toHaveAttribute('data-status', 'clearing');
    expect(await page.evaluate(() => (window as unknown as LockProbe).recordedCacheLock.exclusiveRequests)).toBe(0);
  } finally {
    await page.evaluate(() => (window as unknown as LockProbe).recordedCacheLock.release());
  }
  await expect(page.getByTestId('model-cached-size')).toHaveAttribute('data-bytes', '0');
  expect(await page.evaluate(() => (window as unknown as LockProbe).recordedCacheLock.exclusiveRequests)).toBe(1);
});

test('clearing local data during startup restarts the capability check', async ({ page }) => {
  await page.addInitScript(() => {
    const probeCounter = { count: 0 };
    Object.defineProperty(window, 'probeCounter', { value: probeCounter });
    const original = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message: unknown, options?: Transferable[] | StructuredSerializeOptions) {
      if (message && typeof message === 'object' && 'kind' in message && message.kind === 'probe') {
        probeCounter.count++;
        if (probeCounter.count === 1) return;
      }
      Reflect.apply(original, this, options === undefined ? [message] : [message, options]);
    };
  });

  await page.goto('/zh-hant/');
  const probeCount = () => page.evaluate(() => Reflect.get(window, 'probeCounter').count as number);
  await expect.poll(probeCount).toBe(1);
  await page.getByTestId('open-settings').click();
  await page.getByTestId('model-settings').locator(':scope > summary').click();
  await expect(page.getByTestId('model-state')).toHaveAttribute('data-status', 'checking');
  await page.getByTestId('clear-device-data').click();
  await page.getByTestId('confirm-clear-device-data').click();
  await expect(page.getByText('已清除此應用程式的本機資料。')).toBeVisible();
  await expect.poll(probeCount).toBe(2);
  await page.getByTestId('open-settings').click();
  await page.getByTestId('model-settings').locator(':scope > summary').click();
  await expect(page.getByTestId('model-state')).toHaveAttribute('data-status', /^(idle|unavailable)$/);
});
