import { afterEach, describe, expect, it, vi } from 'vitest';
import { getModelFailure, LfmBrowserProvider, ModelError } from './index';
import type { ModelResult } from './protocol';

afterEach(() => vi.unstubAllGlobals());

describe('locale-neutral model failures', () => {
  it('reports capability codes without UI copy', async () => {
    const provider = new LfmBrowserProvider();
    vi.stubGlobal('Worker', undefined);
    await expect(provider.probe()).resolves.toEqual({ supported: false, failure: { code: 'worker-unavailable' } });
    vi.stubGlobal('Worker', class {});
    vi.stubGlobal('isSecureContext', false);
    await expect(provider.probe()).resolves.toEqual({ supported: false, failure: { code: 'insecure-context' } });
  });

  it('reconstructs a worker failure with factual file and status parameters', async () => {
    const failure = { code: 'asset-download-failed', params: { file: 'ocr-rec.onnx', status: 503 } } as const;
    class WorkerWithUnavailableAsset {
      onmessage?: (event: MessageEvent<ModelResult>) => void;
      postMessage() {
        queueMicrotask(() => this.onmessage?.(new MessageEvent('message', { data: { kind: 'error', failure } })));
      }
      terminate() {}
    }
    vi.stubGlobal('Worker', WorkerWithUnavailableAsset);
    const provider = new LfmBrowserProvider();
    const failurePromise = provider.prepare();
    await expect(failurePromise).rejects.toBeInstanceOf(ModelError);
    await expect(failurePromise).rejects.toMatchObject({ code: 'asset-download-failed', failure });
    expect(provider.ready).toBe(false);
  });

  it('converts platform exceptions and discards unknown details', () => {
    expect(getModelFailure(new DOMException('disk detail', 'QuotaExceededError'), 'model-load-failed')).toEqual({ code: 'storage-quota-exceeded' });
    expect(getModelFailure(new DOMException('abort detail', 'AbortError'), 'analysis-failed')).toEqual({ code: 'operation-cancelled' });
    expect(getModelFailure(new Error('potentially private input detail'), 'analysis-failed')).toEqual({ code: 'analysis-failed' });
  });
});
