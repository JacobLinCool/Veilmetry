import {
  getModelFailure, LfmBrowserProvider, ModelError, readModelStorage,
  type LfmAnalysisReport, type ModelCapability, type ModelErrorCode, type ModelFailure, type ModelProgress, type ModelStorage,
} from '@veilmetry/model-lfm';
import { validateAnnotations, validateInput, type PrivacyInput, type TextInput, type VerifiedRedactedText } from '@veilmetry/privacy-core';

import type { I18n } from '#lib/i18n/index.js';

type ModelState = 'checking' | 'unavailable' | 'idle' | 'loading' | 'ready' | 'clearing';

export class ModelController {
  readonly #provider = new LfmBrowserProvider();
  #operation = 0;
  #measurement = 0;
  #storageRefresh: Promise<void> = Promise.resolve();
  state = $state<ModelState>('checking');
  capability = $state<ModelCapability>();
  storage = $state<ModelStorage>();
  phase = $state<ModelProgress>();
  error = $state<{ operation: 'prepare' | 'clear'; failure: ModelFailure }>();
  #inference = $state<'analyze' | 'refine'>();

  get analyzing(): boolean {
    return this.#inference === 'analyze';
  }

  get refining(): boolean {
    return this.#inference === 'refine';
  }

  get busy(): boolean {
    return this.#inference !== undefined || this.state === 'loading' || this.state === 'clearing';
  }

  async initialize(): Promise<void> {
    const operation = ++this.#operation;
    void this.refreshStorage();
    try {
      const capability = await this.#provider.probe();
      if (operation !== this.#operation) return;
      this.capability = capability;
    } catch {
      if (operation !== this.#operation) return;
      this.capability = { supported: false, failure: { code: 'worker-start-failed' } };
    } finally {
      if (operation === this.#operation) {
        this.#provider.dispose();
        this.state = this.capability?.supported ? 'idle' : 'unavailable';
      }
    }
  }

  refreshStorage(): Promise<void> {
    if (this.state === 'clearing') return this.#storageRefresh;
    const measurement = ++this.#measurement;
    this.#storageRefresh = this.#storageRefresh.then(async () => {
      if (measurement !== this.#measurement) return;
      try {
        const storage = await readModelStorage();
        if (measurement === this.#measurement) this.storage = storage;
      } catch {
        if (measurement === this.#measurement) this.storage = undefined;
      }
    });
    return this.#storageRefresh;
  }

  async prepare(): Promise<void> {
    if (this.state !== 'idle') return;
    const operation = ++this.#operation;
    this.state = 'loading';
    this.error = undefined;
    try {
      await this.#provider.prepare((progress) => {
        if (operation === this.#operation) this.phase = progress;
      });
      if (operation === this.#operation) this.state = 'ready';
    } catch (error) {
      if (operation !== this.#operation) return;
      this.state = 'idle';
      this.error = { operation: 'prepare', failure: getModelFailure(error, 'model-load-failed') };
    } finally {
      if (operation === this.#operation) {
        this.phase = undefined;
        void this.refreshStorage();
      }
    }
  }

  async analyze(input: PrivacyInput): Promise<LfmAnalysisReport> {
    const source = validateInput(input);
    const report = await this.#infer('analyze', (progress) => this.#provider.analyzeReport(source, progress));
    return { ...report, annotations: validateAnnotations(source, report.annotations) };
  }

  async refineRedacted(sanitized: VerifiedRedactedText): Promise<TextInput> {
    return this.#infer('refine', (progress) => this.#provider.refineRedacted(sanitized, progress));
  }

  async #infer<Result>(
    kind: 'analyze' | 'refine',
    run: (progress: (value: ModelProgress) => void) => Promise<Result>,
  ): Promise<Result> {
    if (this.busy) throw new ModelError('model-busy');
    if (this.state !== 'ready') throw new ModelError('model-not-ready');
    const operation = ++this.#operation;
    this.#inference = kind;
    this.error = undefined;
    try {
      return await run((progress) => {
        if (operation === this.#operation) this.phase = progress;
      });
    } finally {
      if (operation === this.#operation) {
        if (!this.#provider.ready) this.state = 'idle';
        this.#inference = undefined;
        this.phase = undefined;
      }
    }
  }

  cancel(): void {
    if (this.state !== 'loading' && this.#inference === undefined) return;
    this.#operation += 1;
    this.#provider.cancel();
    this.state = 'idle';
    this.#inference = undefined;
    this.phase = undefined;
    this.error = undefined;
    void this.refreshStorage();
  }

  async clear(): Promise<boolean> {
    if (this.busy || this.state === 'checking') return false;
    const operation = ++this.#operation;
    this.#measurement += 1;
    this.state = 'clearing';
    this.error = undefined;
    try {
      // An in-flight OPFS measurement holds a shared cache lock.
      await this.#storageRefresh;
      if (operation !== this.#operation) return false;
      await this.#provider.clearCache();
      return operation === this.#operation;
    } catch (error) {
      if (operation !== this.#operation) return false;
      this.error = { operation: 'clear', failure: getModelFailure(error, 'cache-clear-failed') };
      return false;
    } finally {
      if (operation === this.#operation) {
        this.state = this.capability?.supported ? 'idle' : 'unavailable';
        void this.refreshStorage();
      }
    }
  }

  release(): void {
    this.#operation += 1;
    this.#measurement += 1;
    this.#provider.dispose();
    this.#inference = undefined;
    this.state = this.capability?.supported ? 'idle' : 'unavailable';
    this.phase = undefined;
    this.error = undefined;
  }

  dispose(): void {
    this.#operation += 1;
    this.#measurement += 1;
    this.#provider.dispose();
  }
}

const userFacingFailures = new Set<ModelErrorCode>([
  'worker-unavailable', 'insecure-context', 'webgpu-unavailable', 'storage-unavailable', 'offscreen-canvas-unavailable',
  'gpu-adapter-unavailable', 'shader-f16-unavailable', 'worker-start-failed', 'worker-stopped', 'storage-quota-exceeded',
  'cache-in-use', 'asset-missing', 'asset-download-failed', 'asset-size-exceeded', 'asset-download-incomplete',
  'asset-integrity-failed', 'model-load-failed', 'operation-cancelled',
]);

export function describeModelFailure({ t }: I18n, { code, params }: ModelFailure): string {
  const message = t(userFacingFailures.has(code) ? `model.failure.${code}` : 'model.failure.generic');
  if (params?.file && params.status !== undefined) return t('model.failure.fileStatus', { message, ...params });
  if (params?.file) return t('model.failure.file', { message, file: params.file });
  if (params?.status !== undefined) return t('model.failure.status', { message, status: params.status });
  return message;
}

export function describeModelProgress({ t, formatBytes }: I18n, progress: ModelProgress | undefined, task: 'analyze' | 'refine' = 'analyze'): string {
  if (!progress) return t('model.progress.preparing');
  switch (progress.phase) {
    case 'download':
    case 'verify-cache':
      return t(`model.progress.${progress.phase}`, { loaded: formatBytes(progress.loaded), total: formatBytes(progress.total) });
    case 'load':
    case 'prefill':
      return t(`model.progress.${progress.phase}`, { loaded: progress.loaded, total: progress.total });
    case 'generate': {
      const label = t(task === 'refine' ? 'model.progress.generateRefine' : 'model.progress.generateAnalyze');
      const count = progress.loaded;
      return count ? t(count === 1 ? 'model.progress.generateOne' : 'model.progress.generateCount', { label, count }) : label;
    }
    case 'validate':
      return t(task === 'refine' ? 'model.progress.validateRefine' : 'model.progress.validateAnalyze');
    default:
      return t(`model.progress.${progress.phase}`);
  }
}
