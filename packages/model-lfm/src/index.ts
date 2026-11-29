import { isVerifiedRedactedText, type ModelProvider, type PrivacyAnnotation, type PrivacyInput, type TextInput, type VerifiedRedactedText } from '@veilmetry/privacy-core';
import { clearModelCache, MODEL_ID } from './assets';
import type { ImageAnalysisMode, LfmAnalysisReport, LfmSyntheticBenchmarkReport, ModelCapability, ModelCommand, ModelProgress, ModelResult } from './protocol';

export type { ImageAnalysisMode, LfmAnalysisIssue, LfmAnalysisReport, LfmSyntheticBenchmarkReport, ModelCapability, ModelProgress } from './protocol';
export type { ModelStorage } from './assets';
export { lfmAnnotationTool } from './annotations';
export { MODEL_BYTES, MODEL_ID, MODEL_REVISION, OCR_BYTES, readModelStorage } from './assets';

export class IncompleteLfmAnalysisError extends Error {
  constructor(readonly report: LfmAnalysisReport) {
    super('模型分析不完整，請人工審閱已驗證的部分。');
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
      return { supported: false, reason: '瀏覽器未提供 Web Worker。' };
    }
    if (!globalThis.isSecureContext) {
      return { supported: false, reason: '需要 HTTPS 或 localhost 才能使用本機模型。' };
    }
    const result = await this.#request({ kind: 'probe' });
    if (result.kind !== 'capability') throw new Error('模型未回傳裝置能力。');
    return result.value;
  }

  async prepare(onProgress?: (progress: ModelProgress) => void): Promise<void> {
    const result = await this.#request({ kind: 'prepare' }, onProgress);
    if (result.kind !== 'ready') throw new Error('模型未完成載入。');
    this.#ready = true;
  }

  async analyze(input: PrivacyInput, onProgress?: (progress: ModelProgress) => void): Promise<readonly PrivacyAnnotation[]> {
    const report = await this.analyzeReport(input, onProgress);
    if (report.status === 'incomplete') throw new IncompleteLfmAnalysisError(report);
    return report.annotations;
  }

  async analyzeReport(input: PrivacyInput, onProgress?: (progress: ModelProgress) => void): Promise<LfmAnalysisReport> {
    if (!this.#ready) throw new Error('請先載入本機模型。');
    const result = await this.#request({ kind: 'analyze', input }, onProgress);
    if (result.kind !== 'analysis') throw new Error('模型未回傳分析結果。');
    return result.value;
  }

  /** Opt-in diagnostics for curated synthetic benchmark inputs. Raw model text may echo its input. */
  async analyzeSyntheticBenchmark(
    input: PrivacyInput,
    authorization: { readonly synthetic: true; readonly imageMode?: ImageAnalysisMode },
    onProgress?: (progress: ModelProgress) => void,
  ): Promise<LfmSyntheticBenchmarkReport> {
    if (authorization?.synthetic !== true) throw new Error('原始模型輸出僅供已確認的合成測試資料使用。');
    if (!this.#ready) throw new Error('請先載入本機模型。');
    const result = await this.#request({ kind: 'analyze-synthetic-benchmark', input, imageMode: authorization.imageMode ?? 'legacy' }, onProgress);
    if (result.kind !== 'benchmark-analysis') throw new Error('模型未回傳合成測試結果。');
    return result.value;
  }

  async refineRedacted(sanitized: VerifiedRedactedText, onProgress?: (progress: ModelProgress) => void): Promise<TextInput> {
    if (!isVerifiedRedactedText(sanitized)) throw new Error('潤飾只能使用已驗證的遮蔽文字。');
    if (!this.#ready) throw new Error('請先載入本機模型。');
    const result = await this.#request({ kind: 'refine', text: sanitized.text }, onProgress);
    if (result.kind !== 'refined') throw new Error('模型未回傳潤飾結果。');
    return result.value;
  }

  async clearCache(): Promise<void> {
    if (this.#pending) throw new Error('請先完成或取消目前的模型作業。');
    if (this.#ready) {
      try {
        const result = await this.#request({ kind: 'release' });
        if (result.kind !== 'released') throw new Error('本機模型尚未釋放。');
      } finally {
        this.dispose();
      }
    }
    await clearModelCache();
  }

  cancel(): void {
    this.#stop(new DOMException('已取消本機模型作業。', 'AbortError'));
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
    if (this.#pending) return Promise.reject(new Error('本機模型正在處理另一項作業。'));
    const worker = this.#worker ??= new Worker(new URL('./lfm.worker.ts', import.meta.url), { type: 'module' });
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
      worker.onerror = () => this.#stop(new Error('本機模型工作程序已停止，請重新載入。'));
      worker.onmessageerror = () => this.#stop(new Error('無法讀取本機模型工作程序回應。'));
      worker.onmessage = ({ data }: MessageEvent<ModelResult>) => {
        if (data.kind === 'progress') {
          try {
            onProgress?.(data.value);
          } catch {
            this.#stop(new Error('無法處理本機模型作業進度。'));
          }
          return;
        }
        if (data.kind === 'error') {
          if (command.kind === 'prepare') {
            this.#stop(new Error(data.message));
          } else {
            fail(new Error(data.message));
          }
          return;
        }
        cleanUp();
        resolve(data);
      };
      try {
        worker.postMessage(command);
      } catch {
        this.#stop(new Error('無法傳送資料至本機模型工作程序。'));
      }
    });
  }
}
