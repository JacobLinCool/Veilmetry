import { resolve } from '$app/paths';
import { clearOfflineMessage, offlineCachePrefix } from './offline-cache-scope';

async function stopCaching(worker: ServiceWorker): Promise<void> {
  const channel = new MessageChannel();
  try {
    await new Promise<void>((resolve) => {
      const timeout = window.setTimeout(resolve, 500);
      channel.port1.onmessage = () => {
        window.clearTimeout(timeout);
        resolve();
      };
      try { worker.postMessage(clearOfflineMessage, [channel.port2]); }
      catch {
        window.clearTimeout(timeout);
        resolve();
      }
    });
  } finally { channel.port1.close(); }
}

async function unregisterAppWorker(base: string): Promise<void> {
  if (!navigator.serviceWorker) return;
  const scope = new URL(`${base}/`, window.location.origin).href;
  const script = `${base}/service-worker.js`;
  const registrations = await navigator.serviceWorker.getRegistrations();
  for (const registration of registrations) {
    if (registration.scope !== scope) continue;
    const workers = [registration.installing, registration.waiting, registration.active];
    if (!workers.some((worker) => worker && new URL(worker.scriptURL).pathname === script)) continue;
    if (registration.active) await stopCaching(registration.active);
    await registration.unregister();
  }
}

export async function clearOfflineResources(): Promise<void> {
  const base = resolve('/').slice(0, -1);
  let workerError: unknown;
  try { await unregisterAppWorker(base); }
  catch (error) { workerError = error; }
  if (typeof caches !== 'undefined') {
    const keys = (await caches.keys()).filter((key) => key.startsWith(offlineCachePrefix(base)));
    await Promise.all(keys.map((key) => caches.delete(key)));
  }
  if (workerError) throw workerError;
}
