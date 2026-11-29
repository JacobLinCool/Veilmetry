import type { ModelCapability, ModelCommand, ModelProgress, ModelResult } from './protocol';
import { acquireCacheLease, prepareModelAssets, supportsModelStorage, type CacheLease } from './assets';
import { loadRuntime } from './runtime';
import { analyzeOcrImage } from './image-analysis';
import { PpOcrV6Small } from './ocr/index';
import { getModelFailure, ModelError, type ModelErrorCode } from './errors';

const worker = self as unknown as DedicatedWorkerGlobalScope;
let runtime: Awaited<ReturnType<typeof loadRuntime>> | undefined;
let ocr: PpOcrV6Small | undefined;
let cacheLease: CacheLease | undefined;
let adapter: GPUAdapter | undefined;
let busy = false;

const defaultFailure: Record<ModelCommand['kind'], ModelErrorCode> = {
  probe: 'worker-start-failed',
  prepare: 'model-load-failed',
  release: 'model-release-failed',
  analyze: 'analysis-failed',
  'analyze-synthetic-benchmark': 'analysis-failed',
  refine: 'refinement-failed',
};

function send(response: ModelResult): void {
  worker.postMessage(response);
}

async function probe(): Promise<ModelCapability> {
  if (!navigator.gpu) return { supported: false, failure: { code: 'webgpu-unavailable' } };
  if (!supportsModelStorage() || typeof FileSystemFileHandle === 'undefined'
    || typeof FileSystemFileHandle.prototype.createWritable !== 'function') {
    return { supported: false, failure: { code: 'storage-unavailable' } };
  }
  if (typeof OffscreenCanvas === 'undefined') return { supported: false, failure: { code: 'offscreen-canvas-unavailable' } };
  try {
    adapter ??= await navigator.gpu.requestAdapter() ?? undefined;
  } catch {
    return { supported: false, failure: { code: 'gpu-adapter-unavailable' } };
  }
  if (!adapter) return { supported: false, failure: { code: 'gpu-adapter-unavailable' } };
  if (!adapter.features.has('shader-f16')) {
    return { supported: false, failure: { code: 'shader-f16-unavailable' } };
  }
  return { supported: true };
}

worker.onmessage = async ({ data }: MessageEvent<ModelCommand>) => {
  if (busy) {
    send({ kind: 'error', failure: { code: 'model-busy' } });
    return;
  }
  busy = true;
  try {
    switch (data.kind) {
      case 'probe':
        send({ kind: 'capability', value: await probe() });
        break;
      case 'prepare': {
        const capability = await probe();
        if (!capability.supported) throw new ModelError(capability.failure.code, capability.failure.params);
        if (!runtime) {
          const lease = await acquireCacheLease();
          try {
            const progress = (value: ModelProgress) => send({ kind: 'progress', value });
            const files = await prepareModelAssets(progress);
            const loaded = await loadRuntime(adapter!, files, progress);
            try {
              ocr = await PpOcrV6Small.prepare(files);
              progress({ phase: 'load', loaded: 4, total: 4 });
              runtime = loaded;
              cacheLease = lease;
            } catch (error) {
              await loaded.dispose();
              throw error;
            }
          } catch (error) {
            await lease.release();
            throw error;
          }
        }
        send({ kind: 'ready' });
        break;
      }
      case 'release': {
        try {
          try { await ocr?.release(); }
          finally { await runtime?.dispose(); }
        } finally {
          ocr = undefined;
          runtime = undefined;
          await cacheLease?.release();
          cacheLease = undefined;
        }
        send({ kind: 'released' });
        break;
      }
      case 'analyze':
      case 'analyze-synthetic-benchmark': {
        if (!runtime || !ocr) throw new ModelError('model-not-ready');
        const benchmark = data.kind === 'analyze-synthetic-benchmark';
        const progress = (value: ModelProgress) => send({ kind: 'progress', value });
        const analyze = runtime.analyze.bind(runtime);
        const result = data.input.kind === 'image' && (!benchmark || data.imageMode === 'ocr')
          ? await analyzeOcrImage(data.input, ocr, analyze, progress, benchmark)
          : await analyze(data.input, progress);
        if (benchmark) {
          send({ kind: 'benchmark-analysis', value: result });
        } else {
          const { status, annotations, issues } = result;
          send({ kind: 'analysis', value: { status, annotations, issues } });
        }
        break;
      }
      case 'refine': {
        if (!runtime) throw new ModelError('model-not-ready');
        const value = await runtime.refineRedacted(data.text, (progress) => send({ kind: 'progress', value: progress }));
        send({ kind: 'refined', value });
        break;
      }
    }
  } catch (error) {
    send({ kind: 'error', failure: getModelFailure(error, defaultFailure[data.kind]) });
  } finally {
    busy = false;
  }
};
