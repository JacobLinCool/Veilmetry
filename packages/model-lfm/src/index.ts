import { isVerifiedRedactedText, type ModelProvider, type PrivacyAnnotation, type PrivacyInput, type TextInput, type VerifiedRedactedText } from '@veilmetry/privacy-core';
import { clearModelCache, MODEL_ID } from './assets';
import { getModelFailure, ModelError } from './errors';
import type { ImageAnalysisMode, LfmAnalysisReport, LfmSyntheticBenchmarkReport, ModelCapability, ModelCommand, ModelProgress, ModelResult } from './protocol';

export type { ImageAnalysisMode, LfmAnalysisIssue, LfmAnalysisReport, LfmSyntheticBenchmarkReport, ModelCapability, ModelProgress } from './protocol';
export type { ModelStorage } from './assets';
export { lfmAnnotationTool } from './annotations';
export { MODEL_BYTES, MODEL_ID, MODEL_REVISION, OCR_BYTES, readModelStorage } from './assets';
export { getModelFailure, ModelError, type ModelErrorCode, type ModelFailure } from './errors';

export class IncompleteLfmAnalysisError extends ModelError {
  constructor(readonly report: LfmAnalysisReport) {
    super('analysis-incomplete');
    this.name = 'IncompleteLfmAnalysisError';
  }
}

export class LfmBrowserProvider implements ModelProvider {
  readonly id = MODEL_ID;
  #worker: Worker | undefined;
  #pending: { fail: (error: Error) => void } | undefined;
  #ready = false;

  get ready(): boolean {
    return this.#ready;
  }

  async probe(): Promise<ModelCapability> {
    if (typeof Worker === 'undefined') {
      return { supported: false, failure: { code: 'worker-unavailable' } };
    }
    if (!globalThis.isSecureContext) {
      return { supported: false, failure: { code: 'insecure-context' } };
    }
    const result = await this.#request({ kind: 'probe' });
    if (result.kind !== 'capability') throw new ModelError('worker-response-invalid');
    return result.value;
  }

  async prepare(onProgress?: (progress: ModelProgress) => void): Promise<void> {
    const result = await this.#request({ kind: 'prepare' }, onProgress);
    if (result.kind !== 'ready') throw new ModelError('worker-response-invalid');
    this.#ready = true;
  }

  async analyze(input: PrivacyInput, onProgress?: (progress: ModelProgress) => void): Promise<readonly PrivacyAnnotation[]> {
    const report = await this.analyzeReport(input, onProgress);
    if (report.status === 'incomplete') throw new IncompleteLfmAnalysisError(report);
    return report.annotations;
  }

  async analyzeReport(input: PrivacyInput, onProgress?: (progress: ModelProgress) => void): Promise<LfmAnalysisReport> {
    if (!this.#ready) throw new ModelError('model-not-ready');
    const result = await this.#request({ kind: 'analyze', input }, onProgress);
    if (result.kind !== 'analysis') throw new ModelError('worker-response-invalid');
    return result.value;
  }

  /** Opt-in diagnostics for curated synthetic benchmark inputs. Raw model text may echo its input. */
  async analyzeSyntheticBenchmark(
    input: PrivacyInput,
    authorization: { readonly synthetic: true; readonly imageMode?: ImageAnalysisMode },
    onProgress?: (progress: ModelProgress) => void,
  ): Promise<LfmSyntheticBenchmarkReport> {
    if (authorization?.synthetic !== true) throw new ModelError('benchmark-authorization-required');
    if (!this.#ready) throw new ModelError('model-not-ready');
    const result = await this.#request({ kind: 'analyze-synthetic-benchmark', input, imageMode: authorization.imageMode ?? 'legacy' }, onProgress);
    if (result.kind !== 'benchmark-analysis') throw new ModelError('worker-response-invalid');
    return result.value;
  }

  async refineRedacted(sanitized: VerifiedRedactedText, onProgress?: (progress: ModelProgress) => void): Promise<TextInput> {
    if (!isVerifiedRedactedText(sanitized)) throw new ModelError('refinement-input-unverified');
    if (!this.#ready) throw new ModelError('model-not-ready');
    const result = await this.#request({ kind: 'refine', text: sanitized.text }, onProgress);
    if (result.kind !== 'refined') throw new ModelError('worker-response-invalid');
    return result.value;
  }

  async clearCache(): Promise<void> {
    if (this.#pending) throw new ModelError('model-busy');
    if (this.#ready) {
      try {
        const result = await this.#request({ kind: 'release' });
        if (result.kind !== 'released') throw new ModelError('worker-response-invalid');
      } finally {
        this.dispose();
      }
    }
    try {
      await clearModelCache();
    } catch (error) {
      const { code, params } = getModelFailure(error, 'cache-clear-failed');
      throw new ModelError(code, params);
    }
  }

  cancel(): void {
    this.#stop(new DOMException('The local model operation was cancelled.', 'AbortError'));
  }

  dispose(): void {
    this.cancel();
  }

  #stop(error: Error): void {
    this.#ready = false;
    this.#worker?.terminate();
    this.#worker = undefined;
    this.#pending?.fail(error);
  }

  #request(
    command: ModelCommand,
    onProgress?: (progress: ModelProgress) => void,
  ): Promise<Exclude<ModelResult, { kind: 'progress' | 'error' }>> {
    if (this.#pending) return Promise.reject(new ModelError('model-busy'));
    let worker: Worker;
    try {
      worker = this.#worker ??= new Worker(new URL('./lfm.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      return Promise.reject(new ModelError('worker-start-failed'));
    }
    return new Promise((resolve, reject) => {
      const cleanUp = () => {
        worker.onmessage = null;
        worker.onerror = null;
        worker.onmessageerror = null;
        this.#pending = undefined;
      };
      const fail = (error: Error) => {
        cleanUp();
        reject(error);
      };
      this.#pending = { fail };
      worker.onerror = () => this.#stop(new ModelError('worker-stopped'));
      worker.onmessageerror = () => this.#stop(new ModelError('worker-response-invalid'));
      worker.onmessage = ({ data }: MessageEvent<ModelResult>) => {
        if (data.kind === 'progress') {
          try {
            onProgress?.(data.value);
          } catch {
            this.#stop(new ModelError('worker-progress-failed'));
          }
          return;
        }
        if (data.kind === 'error') {
          const error = new ModelError(data.failure.code, data.failure.params);
          if (command.kind === 'prepare') {
            this.#stop(error);
          } else {
            fail(error);
          }
          return;
        }
        cleanUp();
        resolve(data);
      };
      try {
        worker.postMessage(command);
      } catch {
        this.#stop(new ModelError('worker-send-failed'));
      }
    });
  }
}
