import { LfmBrowserProvider, ModelError, type ImageAnalysisMode } from '../packages/model-lfm/src/index';
import { MODEL_ASSETS, MODEL_ID, MODEL_REVISION, type AssetPath } from '../packages/model-lfm/src/assets';
import type { PrivacyInput } from '../packages/privacy-core/dist/index.js';

type CaseInput =
  | { kind: 'text'; text: string }
  | { kind: 'image'; png: string; width: number; height: number };

const provider = new LfmBrowserProvider();

async function decodeInput(input: CaseInput): Promise<PrivacyInput> {
  if (input.kind === 'text') return input;
  const bytes = Uint8Array.from(atob(input.png), (byte) => byte.charCodeAt(0));
  const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
  try {
    if (bitmap.width !== input.width || bitmap.height !== input.height) throw new Error('Fixture dimensions mismatch.');
    const canvas = new OffscreenCanvas(input.width, input.height);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Benchmark canvas is unavailable.');
    context.drawImage(bitmap, 0, 0);
    return {
      kind: 'image', width: bitmap.width, height: bitmap.height,
      rgba: context.getImageData(0, 0, bitmap.width, bitmap.height).data,
    };
  } finally {
    bitmap.close();
  }
}

async function seedModelCache(): Promise<void> {
  const filesystem = await navigator.storage.getDirectory();
  const directory = await filesystem.getDirectoryHandle(`veilmetry-lfm-${MODEL_REVISION}`, { create: true });
  for (const path of Object.keys(MODEL_ASSETS) as AssetPath[]) {
    const filename = path.slice(path.lastIndexOf('/') + 1);
    const file = await directory.getFileHandle(filename, { create: true });
    const response = await fetch(`/__model_fixture/${path}`, { cache: 'no-store' });
    if (!response.ok || !response.body) throw new Error(`Missing pinned model file ${path}`);
    await response.body.pipeTo(await file.createWritable());
  }
}

export const benchmark = {
  manifest: { model: MODEL_ID, revision: MODEL_REVISION, assets: MODEL_ASSETS },
  async environment() {
    const adapter = await navigator.gpu?.requestAdapter();
    return {
      userAgent: navigator.userAgent,
      platform: navigator.platform,
      hardwareConcurrency: navigator.hardwareConcurrency,
      gpu: adapter ? {
        vendor: adapter.info.vendor,
        architecture: adapter.info.architecture,
        device: adapter.info.device,
        description: adapter.info.description,
        isFallbackAdapter: adapter.info.isFallbackAdapter,
        shaderF16: adapter.features.has('shader-f16'),
        memoryBytes: null,
        memoryUnavailableReason: 'WebGPU exposes limits and adapter information, not device memory size or current GPU memory usage.',
      } : null,
    };
  },
  async prepare(seed: boolean) {
    const capability = await provider.probe();
    if (!capability.supported) throw new ModelError(capability.failure.code, capability.failure.params);
    const seedStart = performance.now();
    if (seed) await seedModelCache();
    const seedMs = seed ? performance.now() - seedStart : null;
    const start = performance.now();
    await provider.prepare();
    return { capability, seedMs, prepareMs: performance.now() - start };
  },
  async analyze(caseInput: CaseInput, imageMode: ImageAnalysisMode = 'legacy') {
    const input = await decodeInput(caseInput);
    const start = performance.now();
    try {
      const result = await provider.analyzeSyntheticBenchmark(input, { synthetic: true, imageMode });
      return { ...result, elapsedMs: performance.now() - start };
    } catch (error) {
      return {
        status: 'runtime-error', annotations: [], issues: [], rawOutput: null,
        error: error instanceof Error ? error.message : String(error), elapsedMs: performance.now() - start,
      };
    }
  },
};

Object.assign(globalThis, { veilmetryBenchmark: benchmark });
