import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from '@playwright/test';

async function bind(listener: RequestListener) {
  const server = createServer(listener);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

test('the deployed policy permits the empty workspace and model settings to open', async ({ page }) => {
  const violations: string[] = [];
  await page.exposeFunction('recordPolicyViolation', (directive: string) => { violations.push(directive); });
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      const { recordPolicyViolation } = window as Window & { recordPolicyViolation?: (directive: string) => void };
      recordPolicyViolation?.(event.effectiveDirective);
    });
  });
  await page.goto('/zh-hant/');
  await expect(page.getByTestId('workspace-empty')).toBeVisible();
  await expect(page.getByTestId('start-text')).toBeVisible();
  await expect(page.getByTestId('text-input')).toHaveCount(0);

  await page.getByTestId('open-settings').click();
  const settings = page.getByRole('dialog', { name: '應用程式設定' });
  await expect(settings).toBeVisible();
  const modelSettings = settings.getByTestId('model-settings');
  await expect(modelSettings).toHaveJSProperty('open', false);
  await modelSettings.locator(':scope > summary').click();
  await expect(modelSettings.getByTestId('model-state')).toHaveAttribute('data-status', /^(idle|unavailable)$/);
  expect(violations).toEqual([]);
});

test('document meta limits the document; URL workers need their own response policy', async ({ page }) => {
  const received: string[] = [];
  const otherOrigin = await bind((request, response) => {
    received.push(request.url ?? '');
    response.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }).end('fixture');
  });
  const worker = `self.addEventListener('message', (event) => {
    const job = fetch(event.data, { mode: 'no-cors' }).then(
      () => event.ports[0].postMessage('reached'),
      () => event.ports[0].postMessage('blocked'),
    );
    if (typeof event.waitUntil === 'function') event.waitUntil(job);
  });`;
  const fixture = await bind((request, response) => {
    if (request.url === '/') {
      return response.writeHead(200, { 'Content-Type': 'text/html' }).end(
        `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="connect-src 'self'; worker-src 'self'"><title>CSP fixture</title>`,
      );
    }
    const allowedPaths = ['/meta-only/worker.js', '/headers/worker.js', '/meta-only/sw.js', '/headers/sw.js'];
    if (!allowedPaths.includes(request.url ?? '')) return response.writeHead(404).end();
    const headers: Record<string, string> = { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' };
    if (request.url?.startsWith('/headers/')) headers['Content-Security-Policy'] = "connect-src 'self'";
    response.writeHead(200, headers).end(worker);
  });

  try {
    await page.goto(fixture.url);
    const result = await page.evaluate(async (outside) => {
      async function probe(worker: Worker | ServiceWorker, target: string): Promise<string> {
        const { port1, port2 } = new MessageChannel();
        try {
          return await new Promise((resolve, reject) => {
            const timeout = setTimeout(() => reject(new Error('Worker probe did not reply')), 5_000);
            port1.onmessage = (event) => { clearTimeout(timeout); resolve(event.data); };
            worker.postMessage(target, [port2]);
          });
        } finally { port1.close(); }
      }
      async function serviceWorker(scope: string) {
        const registration = await navigator.serviceWorker.register(`/${scope}/sw.js`);
        const candidate = registration.active ?? registration.installing ?? registration.waiting;
        if (!candidate) throw new Error('No registered worker');
        if (candidate.state !== 'activated') await new Promise<void>((resolve, reject) => {
          candidate.addEventListener('statechange', () => {
            if (candidate.state === 'activated') resolve();
            if (candidate.state === 'redundant') reject(new Error('Worker registration failed'));
          });
        });
        try { return await probe(candidate, `${outside}/service-${scope}`); }
        finally { await registration.unregister(); }
      }

      const document = await fetch(`${outside}/document`, { mode: 'no-cors' }).then(() => 'reached', () => 'blocked');
      async function dedicated(scope: string) {
        const instance = new Worker(`/${scope}/worker.js`);
        try { return await probe(instance, `${outside}/dedicated-${scope}`); }
        finally { instance.terminate(); }
      }
      return {
        document, dedicatedMeta: await dedicated('meta-only'), dedicatedHeader: await dedicated('headers'),
        serviceMeta: await serviceWorker('meta-only'), serviceHeader: await serviceWorker('headers'),
      };
    }, otherOrigin.url);

    expect(result).toEqual({
      document: 'blocked', dedicatedMeta: 'reached', dedicatedHeader: 'blocked',
      serviceMeta: 'reached', serviceHeader: 'blocked',
    });
    expect(received.sort()).toEqual(['/dedicated-meta-only', '/service-meta-only']);
  } finally {
    await Promise.all([fixture.close(), otherOrigin.close()]);
  }
});
