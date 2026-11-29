import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { startStaticServer } from './serve-web.mjs';

const basePath = process.env.VEILMETRY_BASE_PATH ?? '';
const temporary = await mkdtemp(join(tmpdir(), 'veilmetry-release-'));
const directory = join(temporary, 'static');
await cp('apps/web/build', directory, { recursive: true });
const deployed = await startStaticServer({ directory, basePath, applyHeaders: false });
const withHeaders = await startStaticServer({ directory, basePath });
let browser;
try {
  const manifest = await fetch(new URL('manifest.webmanifest', deployed.url)).then((response) => response.json());
  assert.equal(manifest.display, 'standalone');
  assert.equal(new URL(manifest.start_url, deployed.url).href, deployed.url);
  assert.equal(new URL(manifest.share_target.action, deployed.url).pathname, `${basePath}/_share-target`);
  const runtime = await fetch(new URL('model-runtime.json', deployed.url)).then((response) => response.json());
  for (const [path, expected] of [
    ['service-worker.js', "connect-src 'self'"],
    [runtime.worker, 'https://huggingface.co'],
  ]) {
    const header = await fetch(new URL(path, withHeaders.url), { method: 'HEAD' });
    assert.equal(header.ok, true);
    assert.ok(header.headers.get('content-security-policy')?.includes(expected));
    const pages = await fetch(new URL(path, deployed.url), { method: 'HEAD' });
    assert.equal(pages.headers.get('content-security-policy'), null);
  }

  browser = await chromium.launch();
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(deployed.url);
  await expect(page.getByTestId('workspace-empty')).toBeVisible();
  await expect(page.getByTestId('text-input')).toHaveCount(0);
  await page.getByTestId('start-text').click();
  await page.getByTestId('text-input').fill('release draft');
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  await page.getByTestId('text-input').evaluate((editor) => {
    editor.focus();
    editor.setSelectionRange(0, 7);
    editor.dispatchEvent(new Event('select', { bubbles: true }));
  });
  await page.getByTestId('manual-protect').click();
  await page.getByTestId('view-preview').click();
  await expect(page.getByTestId('sanitized-text')).toHaveText('█ draft');

  // Revisit the cached app shell while offline without losing this tab's in-memory source.
  const modelFile = new URL(runtime.wasm, deployed.url).href;
  const initiallyCached = await page.evaluate(async (url) => Boolean(await caches.match(url)), modelFile);
  assert.equal(initiallyCached, false, 'manual-only installation should skip the large Wasm file');
  const wasmMime = await page.evaluate(async (url) => {
    const response = await fetch(url);
    await response.arrayBuffer();
    return response.headers.get('content-type');
  }, modelFile);
  assert.equal(wasmMime, 'application/wasm');
  await expect.poll(() => page.evaluate(async (url) => Boolean(await caches.match(url)), modelFile)).toBe(true);

  const { version } = JSON.parse(await readFile(join(directory, '_app/version.json'), 'utf8'));
  const nextVersion = `${version}-release-check`;
  const workerPath = join(directory, 'service-worker.js');
  const worker = await readFile(workerPath, 'utf8');
  const escapedVersion = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const versionLiteral = new RegExp(`(["'\x60])${escapedVersion}\\1`, 'g');
  const nextWorker = worker.replace(versionLiteral, (_, quote) => `${quote}${nextVersion}${quote}`);
  assert.notEqual(nextWorker, worker, 'built worker should contain its SvelteKit release version');
  await writeFile(workerPath, nextWorker);
  await page.evaluate(async () => { await (await navigator.serviceWorker.ready).update(); });
  await expect(page.getByTestId('pwa-update')).toBeVisible();
  await expect(page.getByTestId('sanitized-text')).toHaveText('█ draft');
  assert.deepEqual(errors, []);

  await context.setOffline(true);
  await page.close();
  const offline = await context.newPage();
  await offline.goto(deployed.url);
  await expect(offline.getByTestId('offline-state')).toBeVisible();
  await expect(offline.getByTestId('start-text')).toBeVisible();
  await expect(offline.getByTestId('text-input')).toHaveCount(0);
  await expect(offline.getByTestId('workspace-item')).toHaveCount(0);
  await expect.poll(() => offline.evaluate(async (prefix) => (await caches.keys()).filter((key) => key.startsWith(prefix)), `veilmetry-app:${basePath}:`))
    .toEqual([`veilmetry-app:${basePath}:${nextVersion}`]);
  const restored = await offline.evaluate(async (url) => {
    const response = await fetch(url);
    return response.ok && response.headers.get('content-type') === 'application/wasm';
  }, modelFile);
  assert.equal(restored, true);
  await context.close();
  console.log(`Static release passed at ${basePath || '/'}: header profiles, manual workflow, waiting update, offline shell and retained Wasm.`);
} finally {
  await browser?.close();
  await Promise.all([deployed, withHeaders].map(({ server }) => new Promise((done) => server.close(done))));
  await rm(temporary, { recursive: true, force: true });
}
