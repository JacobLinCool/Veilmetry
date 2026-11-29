import type { ModelProgress } from './protocol';
import { matchesAsset, verifyAssetStream, type AssetIntegrity } from './integrity';
import { OCR_ASSETS } from './ocr/assets';
import { ModelError } from './errors';

export const MODEL_ID = 'LiquidAI/LFM3-VL-2B-ONNX';
export const MODEL_REVISION = '66c9ffac70c3d986fe762cb59fb82372c58e97a9';
const CACHE_DIRECTORY = `veilmetry-lfm-${MODEL_REVISION}`;
const CACHE_LOCK = `veilmetry:lfm-cache:${MODEL_REVISION}`;
export const LFM_ASSETS = {
  // The pinned repository supplies SHA-256 values for LFS files. Small configs were retrieved
  // from the same revision and matched to their Git blob IDs before computing SHA-256.
  'config.json': { bytes: 2_905, sha256: '18a02e8b5963e38c98683e2c948705ea45220d75f017e9b4bdd9cf54692e6dc3' },
  'processor_config.json': { bytes: 1_535, sha256: 'd3d5c3f9dc3d3f25c3177ba8bb05938b53c51799244af1ca6406cde78924b84e' },
  'tokenizer.json': { bytes: 17_908_258, sha256: 'a39eed58008cbcbc09e5b629b81338a654269c64cd13348aaa6090f4db75c7e7' },
  'tokenizer_config.json': { bytes: 1_759, sha256: '0117c195c81c937dbef42e384fa2850aebd066d14b7ea8345cabfbb5c05e584c' },
  'onnx/decoder_q4f16.onnx': { bytes: 273_090, sha256: '4c4612fbbef959f6ef7a931901bf0356072227e0ec588cc6ccfb115005237210' },
  'onnx/decoder_q4f16.onnx_data': { bytes: 1_314_248_704, sha256: 'e23b0f5975449165b52b2fb7f16c53cfe90d2574aa86d4f14f8dd2765ca44c26' },
  'onnx/vision_encoder_q8.onnx': { bytes: 126_353, sha256: 'ea9421f2a7fa8bc401bee96b1077be522b8d448e82e46c9117f2bc90eb01caac' },
  'onnx/vision_encoder_q8.onnx_data': { bytes: 196_153_344, sha256: '0339112e074698c5e895b53114467fbfe17f0f0ee6577c316b02ccbcd44694f4' },
} as const satisfies Record<string, AssetIntegrity>;
export const MODEL_ASSETS = { ...LFM_ASSETS, ...OCR_ASSETS };
export const OCR_BYTES = Object.values(OCR_ASSETS).reduce<number>((total, asset) => total + asset.bytes, 0);
export const MODEL_BYTES = Object.values(MODEL_ASSETS).reduce<number>((total, asset) => total + asset.bytes, 0);
export type AssetPath = keyof typeof MODEL_ASSETS;
const ASSET_PATHS = Object.keys(MODEL_ASSETS) as AssetPath[];

export interface ModelStorage {
  readonly expectedBytes: number;
  readonly cachedBytes: number | undefined;
  /** All expected byte lengths are present. Model preparation verifies the bytes. */
  readonly complete: boolean;
  readonly originUsageBytes: number | undefined;
  readonly originQuotaBytes: number | undefined;
}

export interface CacheLease {
  release(): Promise<void>;
}

export function supportsModelStorage(): boolean {
  return typeof navigator.storage?.getDirectory === 'function' && typeof navigator.locks?.request === 'function';
}

export async function acquireCacheLease(): Promise<CacheLease> {
  const { promise, resolve, reject } = Promise.withResolvers<CacheLease>();
  const released = Promise.withResolvers<void>();
  const lock = navigator.locks.request(CACHE_LOCK, { mode: 'shared' }, () => {
    resolve({ async release() {
      released.resolve();
      await lock;
    } });
    return released.promise;
  });
  void lock.catch(reject);
  return promise;
}

export async function readModelStorage(): Promise<ModelStorage> {
  const estimate = navigator.storage?.estimate?.().catch(() => undefined);
  let cachedBytes: number | undefined;
  let complete = false;
  if (supportsModelStorage()) {
    ({ cachedBytes, complete } = await navigator.locks.request(CACHE_LOCK, { mode: 'shared' }, async () => {
      const root = await navigator.storage.getDirectory();
      try {
        const cache = await root.getDirectoryHandle(CACHE_DIRECTORY);
        const sizes = await Promise.all(ASSET_PATHS.map(async (path) => {
          try {
            const handle = await cache.getFileHandle(fileName(path));
            return (await handle.getFile()).size;
          } catch (error) {
            if (!entryMissing(error)) throw error;
            return 0;
          }
        }));
        return {
          cachedBytes: sizes.reduce((total, size) => total + size, 0),
          complete: ASSET_PATHS.every((path, index) => sizes[index] === MODEL_ASSETS[path].bytes),
        };
      } catch (error) {
        if (!entryMissing(error)) throw error;
        return { cachedBytes: 0, complete: false };
      }
    }));
  }
  const origin = await estimate;
  return {
    cachedBytes, complete, expectedBytes: MODEL_BYTES,
    originUsageBytes: origin?.usage,
    originQuotaBytes: origin?.quota,
  };
}

export async function clearModelCache(): Promise<void> {
  if (!supportsModelStorage()) throw new ModelError('storage-unavailable');
  await navigator.locks.request(CACHE_LOCK, { ifAvailable: true }, async (lock) => {
    if (!lock) throw new ModelError('cache-in-use');
    const root = await navigator.storage.getDirectory();
    try {
      await root.removeEntry(CACHE_DIRECTORY, { recursive: true });
    } catch (error) {
      if (!entryMissing(error)) throw error;
    }
  });
}

function entryMissing(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'NotFoundError';
}

function fileName(path: AssetPath): string {
  return path.split('/').at(-1)!;
}

export async function prepareModelAssets(report: (progress: ModelProgress) => void): Promise<Map<AssetPath, File>> {
  const root = await navigator.storage.getDirectory();
  const cache = await root.getDirectoryHandle(CACHE_DIRECTORY, { create: true });
  const files = new Map<AssetPath, File>();
  let bytesComplete = 0;
  let lastReport = -Infinity;
  const notify = (phase: 'download' | 'verify-cache', loaded: number) => report({ phase, loaded, total: MODEL_BYTES });
  const progress = (phase: 'download' | 'verify-cache') => (received: number) => {
    const now = performance.now();
    if (now - lastReport >= 100) {
      lastReport = now;
      notify(phase, bytesComplete + received);
    }
  };

  for (const path of ASSET_PATHS) {
    const expected = MODEL_ASSETS[path];
    const name = fileName(path);
    // Tabs share this cache. Verify and publish with the same per-asset lock.
    const [file, phase] = await navigator.locks.request(`veilmetry:${MODEL_REVISION}:${name}`, async () => {
      try {
        const existing = await cache.getFileHandle(name);
        const cached = await existing.getFile();
        if (cached.size === expected.bytes) {
          notify('verify-cache', bytesComplete);
          if (await matchesAsset(cached, expected, name, progress('verify-cache'))) return [cached, 'verify-cache'] as const;
        }
        await cache.removeEntry(name);
      } catch (error) {
        if (!entryMissing(error)) throw error;
      }

      notify('download', bytesComplete);
      const url = 'url' in expected ? expected.url : `https://huggingface.co/${MODEL_ID}/resolve/${MODEL_REVISION}/${path}`;
      const response = await fetch(url, {
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        cache: 'no-store',
      }).catch(() => {
        throw new ModelError('asset-download-failed', { file: name });
      });
      if (!response.ok || !response.body) {
        throw new ModelError('asset-download-failed', { file: name, status: response.status });
      }
      const handle = await cache.getFileHandle(name, { create: true });
      const target = await handle.createWritable();
      // Integrity failure aborts the writable before the browser commits the file.
      await response.body.pipeThrough(verifyAssetStream(expected, name, progress('download'))).pipeTo(target);
      return [await handle.getFile(), 'download'] as const;
    });
    files.set(path, file);
    bytesComplete += expected.bytes;
    notify(phase, bytesComplete);
  }
  return files;
}
