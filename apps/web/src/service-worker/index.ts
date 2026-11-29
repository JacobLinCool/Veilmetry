import { version } from '$app/env';
import { assets as staticAssets, immutable } from '$app/manifest';
import { resolve } from '$app/paths';
import { self as worker } from '$app/service-worker';
import { clearOfflineMessage, offlineCachePrefix } from '../lib/platform/offline-cache-scope';
import { receiveShare } from '../lib/platform/share-target';
import { purgeExpiredShares } from '../lib/platform/workspace';

const shell = resolve('/');
const base = shell.slice(0, -1);
const prefix = offlineCachePrefix(base);
const cacheName = `${prefix}${version}`;
const assets = new Set<string>([
  ...immutable.map(({ path }) => `${base}/${path}`),
  ...staticAssets.filter(({ path }) => path !== '_headers').map(({ path }) => `${base}/${path}`),
]);
const appShell = [shell, ...[...assets].filter((asset) => !asset.endsWith('.wasm'))];
const workerAssets = `${base}/_app/immutable/workers/`;
const runtimeManifest = `${base}/model-runtime.json`;
const sharePath = `${base}/_share-target`;
let appEnabled = true;

function isModelRuntime(pathname: string): boolean {
  if (!pathname.startsWith(workerAssets)) return false;
  const filename = pathname.slice(workerAssets.length);
  return /^(?:lfm\.worker-[\w-]+\.js|assets\/ort-wasm-simd-threaded\.asyncify-[\w-]+\.wasm)$/.test(filename);
}

async function installRelease(): Promise<void> {
  const response = await fetch(runtimeManifest, { cache: 'reload' });
  if (!response.ok) throw new Error('Offline model runtime manifest is unavailable');
  const manifest: unknown = await response.json();
  if (!manifest || typeof manifest !== 'object' || !('worker' in manifest) || !('wasm' in manifest) ||
    typeof manifest.worker !== 'string' || typeof manifest.wasm !== 'string') {
    throw new Error('Invalid offline model runtime manifest');
  }
  const workerScript = `${base}/${manifest.worker}`;
  const wasm = `${base}/${manifest.wasm}`;
  if (!isModelRuntime(workerScript) || !workerScript.endsWith('.js') || !isModelRuntime(wasm) || !wasm.endsWith('.wasm')) {
    throw new Error('Unexpected offline model runtime paths');
  }
  if (!appEnabled) return;

  const cache = await caches.open(cacheName);
  try {
    const paths = [...new Set([...appShell, workerScript])];
    await cache.addAll(paths.map((path) => new Request(path, { cache: 'reload' })));
    if (!appEnabled) {
      await caches.delete(cacheName);
      return;
    }
    const earlier = (await caches.keys()).filter((name) => name.startsWith(prefix) && name !== cacheName);
    for (const name of earlier) {
      const previous = await caches.open(name);
      const existing = await previous.match(wasm);
      if (existing) {
        await cache.put(wasm, existing);
        return;
      }
      if ((await previous.keys()).some((request) => {
        const { pathname } = new URL(request.url);
        return isModelRuntime(pathname) && pathname.endsWith('.wasm');
      })) {
        // A previously prepared device gets the new runtime before the old cache is retired.
        await cache.add(new Request(wasm, { cache: 'reload' }));
        return;
      }
    }
  } catch (error) {
    await caches.delete(cacheName);
    throw error;
  }
}

worker.addEventListener('install', (event) => {
  event.waitUntil(installRelease());
});

worker.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith(prefix) && name !== cacheName) await caches.delete(name);
    }
    await purgeExpiredShares().catch(() => undefined);
    await worker.clients.claim();
  })());
});

worker.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (url.origin !== worker.location.origin) return;
  if (request.method === 'POST' && url.pathname === sharePath) {
    const landing = new URL(shell, worker.location.origin);
    if (appEnabled) event.respondWith(receiveShare(request, landing, () => appEnabled));
    else {
      landing.searchParams.set('share', 'error');
      event.respondWith(Response.redirect(landing, 303));
    }
    return;
  }
  if (!appEnabled) return;
  if (request.method !== 'GET') return;
  if (request.mode === 'navigate' && url.pathname === shell) {
    event.respondWith((async () => {
      const cached = await (await caches.open(cacheName)).match(shell);
      return cached ?? fetch(new URL(shell, worker.location.origin));
    })());
    return;
  }
  if ((!assets.has(url.pathname) && !isModelRuntime(url.pathname)) || url.search || request.headers.has('range')) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    const cached = await cache.match(request);
    if (cached) return cached;
    const response = await fetch(request);
    if (appEnabled && response.ok) await cache.put(request, response.clone()).catch(() => undefined);
    return response;
  })());
});

worker.addEventListener('message', (event) => {
  if (event.data !== clearOfflineMessage) return;
  appEnabled = false;
  event.ports[0]?.postMessage(null);
});
