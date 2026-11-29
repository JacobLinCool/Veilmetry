import type { ModelCapability, ModelCommand, ModelProgress, ModelResult } from './protocol';
import { acquireCacheLease, prepareModelAssets, supportsModelStorage, type CacheLease } from './assets';
import { loadRuntime } from './runtime';
import { analyzeOcrImage } from './image-analysis';
import { PpOcrV6Small } from './ocr/index';

const worker = self as unknown as DedicatedWorkerGlobalScope;
let runtime: Awaited<ReturnType<typeof loadRuntime>> | undefined;
let ocr: PpOcrV6Small | undefined;
let cacheLease: CacheLease | undefined;
let adapter: GPUAdapter | undefined;
let busy = false;

function send(response: ModelResult): void {
  worker.postMessage(response);
}

async function probe(): Promise<ModelCapability> {
  if (!navigator.gpu) return { supported: false, reason: '此瀏覽器的工作程序無法使用 WebGPU。' };
  if (!supportsModelStorage() || typeof FileSystemFileHandle === 'undefined'
    || typeof FileSystemFileHandle.prototype.createWritable !== 'function') {
    return { supported: false, reason: '此瀏覽器無法使用本機模型檔案快取。' };
  }
  if (typeof OffscreenCanvas === 'undefined') return { supported: false, reason: '此瀏覽器無法在背景處理圖片。' };
  try {
    adapter ??= await navigator.gpu.requestAdapter() ?? undefined;
  } catch {
    return { supported: false, reason: '無法開啟 WebGPU 裝置。' };
  }
  if (!adapter?.features.has('shader-f16')) {
    return { supported: false, reason: '本機模型需要支援 16 位元浮點的 WebGPU 裝置。' };
  }
  return { supported: true };
}

worker.onmessage = async ({ data }: MessageEvent<ModelCommand>) => {
  if (busy) {
    send({ kind: 'error', message: '本機模型正在處理另一項作業。' });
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
        if (!capability.supported) throw new Error(capability.reason);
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
        if (!runtime || !ocr) throw new Error('請先載入本機模型。');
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
        if (!runtime) throw new Error('請先載入本機模型。');
        const value = await runtime.refineRedacted(data.text, (progress) => send({ kind: 'progress', value: progress }));
        send({ kind: 'refined', value });
        break;
      }
    }
  } catch (error) {
    const message = error instanceof DOMException && error.name === 'QuotaExceededError'
      ? '裝置儲存容量不足。請釋出空間後重試。'
      : error instanceof Error ? error.message : '本機模型作業失敗。';
    send({ kind: 'error', message });
  } finally {
    busy = false;
  }
};
