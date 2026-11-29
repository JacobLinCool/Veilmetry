import assert from 'node:assert/strict';
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { startStaticServer } from './serve-web.mjs';

const basePath = process.env.VEILMETRY_BASE_PATH ?? '';
const origin = new URL(process.env.VEILMETRY_SITE_ORIGIN ?? 'https://jacoblincool.github.io').origin;
const publicUrl = (path) => `${origin}${basePath}/${path}`;
const temporary = await mkdtemp(join(tmpdir(), 'veilmetry-release-'));
const directory = join(temporary, 'static');
await cp('apps/web/build', directory, { recursive: true });
const deployed = await startStaticServer({ directory, basePath, applyHeaders: false });
const withHeaders = await startStaticServer({ directory, basePath });
let browser;
try {
  const localeDirectory = new URL('../apps/web/src/lib/i18n/locales/', import.meta.url);
  const localeFiles = (await readdir(localeDirectory)).filter((file) => file.endsWith('.json'));
  const locales = await Promise.all(localeFiles.map(async (file) => {
    const { languageTag, meta } = JSON.parse(await readFile(new URL(file, localeDirectory), 'utf8'));
    return { path: file === 'en.json' ? '' : `${file.slice(0, -5)}/`, tag: languageTag, meta };
  }));
  const escapeText = (value) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const escapeAttribute = (value) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  assert.ok(locales.some(({ path, tag }) => path === '' && tag === 'en'));
  for (const { path, tag, meta } of locales) {
    const manifestResponse = await fetch(new URL(`${path}manifest.webmanifest`, deployed.url));
    assert.equal(manifestResponse.headers.get('content-type'), 'application/manifest+json');
    const manifest = await manifestResponse.json();
    assert.equal(manifest.display, 'standalone');
    assert.equal(manifest.lang, tag);
    assert.equal(manifest.name, meta.manifestName);
    assert.equal(manifest.description, meta.manifestDescription);
    assert.equal(manifest.id, `${basePath}/`);
    assert.equal(manifest.scope, `${basePath}/`);
    assert.equal(new URL(manifest.start_url, deployed.url).href, new URL(path, deployed.url).href);
    assert.equal(manifest.share_target.action, `${basePath}/${path}_share-target`);

    const shell = await fetch(new URL(path, deployed.url));
    assert.equal(shell.status, 200);
    const html = await shell.text();
    assert.ok(html.includes(`<html lang="${tag}">`));
    assert.ok(html.includes(`<title>${escapeText(meta.title)}</title>`));
    assert.ok(html.includes(`name="description" content="${escapeAttribute(meta.description)}"`));
    assert.ok(html.includes(`rel="manifest" href="${basePath}/${path}manifest.webmanifest"`));
    assert.ok(html.includes(`rel="canonical" href="${publicUrl(path)}"`));
    for (const alternate of [...locales, { path: '', tag: 'x-default' }]) {
      assert.ok(html.includes(`hreflang="${alternate.tag}" href="${publicUrl(alternate.path)}"`));
    }
    assert.ok(html.includes(`property="og:url" content="${publicUrl(path)}"`));
    assert.ok(html.includes(`property="og:image" content="${publicUrl('social-preview.png')}"`));
    assert.ok(html.includes('name="twitter:card" content="summary_large_image"'));
    assert.ok(html.includes(`name="twitter:image" content="${publicUrl('social-preview.png')}"`));
    const structuredData = JSON.parse(html.match(/<script type="application\/ld\+json">([^<]+)<\/script>/)?.[1] ?? 'null');
    assert.equal(structuredData?.inLanguage, tag);
    assert.equal(structuredData?.url, publicUrl(path));
  }
  const robots = await fetch(new URL('robots.txt', deployed.url)).then((response) => response.text());
  assert.ok(robots.includes(`Sitemap: ${publicUrl('sitemap.xml')}`));
  const sitemap = await fetch(new URL('sitemap.xml', deployed.url));
  assert.match(sitemap.headers.get('content-type'), /^application\/xml/);
  const xml = await sitemap.text();
  for (const { path, tag } of locales) {
    assert.ok(xml.includes(`<loc>${publicUrl(path)}</loc>`));
    const alternate = `hreflang="${tag}" href="${publicUrl(path)}"`;
    assert.equal(xml.split(alternate).length, locales.length + 1);
  }
  const preview = await fetch(new URL('social-preview.png', deployed.url));
  assert.equal(preview.headers.get('content-type'), 'image/png');
  const png = Buffer.from(await preview.arrayBuffer());
  assert.equal(png.readUInt32BE(16), 1200);
  assert.equal(png.readUInt32BE(20), 630);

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
  for (const { path, tag } of locales) {
    await offline.goto(new URL(path, deployed.url).href);
    await expect(offline.locator('html')).toHaveAttribute('lang', tag);
    await expect(offline.getByTestId('offline-state')).toBeVisible();
    const manifestLang = await offline.evaluate(async (relative) => {
      const response = await fetch(relative);
      return (await response.json()).lang;
    }, new URL(`${path}manifest.webmanifest`, deployed.url).href);
    assert.equal(manifestLang, tag);
  }
  await expect.poll(() => offline.evaluate(async (prefix) => (await caches.keys()).filter((key) => key.startsWith(prefix)), `veilmetry-app:${basePath}:`))
    .toEqual([`veilmetry-app:${basePath}:${nextVersion}`]);
  const restored = await offline.evaluate(async (url) => {
    const response = await fetch(url);
    return response.ok && response.headers.get('content-type') === 'application/wasm';
  }, modelFile);
  assert.equal(restored, true);
  await context.close();
  console.log(`Static release passed at ${basePath || '/'}: localized metadata and manifests, header profiles, manual workflow, waiting update, offline shells and retained Wasm.`);
} finally {
  await browser?.close();
  await Promise.all([deployed, withHeaders].map(({ server }) => new Promise((done) => server.close(done))));
  await rm(temporary, { recursive: true, force: true });
}
