import {
  LfmBrowserProvider, readModelStorage,
  type LfmAnalysisReport, type ModelCapability, type ModelProgress, type ModelStorage,
} from '@veilmetry/model-lfm';
import { validateAnnotations, validateInput, type PrivacyInput, type TextInput, type VerifiedRedactedText } from '@veilmetry/privacy-core';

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
  error = $state('');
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
      this.capability = { supported: false, reason: '瀏覽器無法啟動本機模型工作程序。' };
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
    this.error = '';
    try {
      await this.#provider.prepare((progress) => {
        if (operation === this.#operation) this.phase = progress;
      });
      if (operation === this.#operation) this.state = 'ready';
    } catch (error) {
      if (operation !== this.#operation) return;
      this.state = 'idle';
      this.error = error instanceof Error && error.message
        ? `無法準備模型。${error.message}`
        : '無法準備模型。請檢查網路連線和裝置空間。';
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
    if (this.state !== 'ready' || this.busy) throw new Error('請先準備本機模型。');
    const operation = ++this.#operation;
    this.#inference = kind;
    this.error = '';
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
    this.error = '';
    void this.refreshStorage();
  }

  async clear(): Promise<boolean> {
    if (this.busy || this.state === 'checking') return false;
    const operation = ++this.#operation;
    this.#measurement += 1;
    this.state = 'clearing';
    this.error = '';
    try {
      // An in-flight OPFS measurement holds a shared cache lock.
      await this.#storageRefresh;
      if (operation !== this.#operation) return false;
      await this.#provider.clearCache();
      return operation === this.#operation;
    } catch (error) {
      if (operation !== this.#operation) return false;
      this.error = error instanceof Error && error.message
        ? `無法清除模型。${error.message}`
        : '無法清除模型。請稍後再試。';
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
    this.error = '';
  }

  dispose(): void {
    this.#operation += 1;
    this.#measurement += 1;
    this.#provider.dispose();
  }
}

export function formatModelBytes(bytes: number): string {
  if (bytes >= 1_000_000_000) return `${(bytes / 1_000_000_000).toFixed(2)} GB`;
  if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
  if (bytes >= 1_000) return `${(bytes / 1_000).toFixed(1)} KB`;
  return `${bytes.toLocaleString('zh-TW')} B`;
}

export function describeModelProgress(progress: ModelProgress | undefined, task: 'analyze' | 'refine' = 'analyze'): string {
  if (!progress) return '正在準備本機 AI';
  switch (progress.phase) {
    case 'download': return `正在下載 · ${formatModelBytes(progress.loaded)} / ${formatModelBytes(progress.total)}`;
    case 'verify-cache': return `正在檢查裝置上的模型 · ${formatModelBytes(progress.loaded)} / ${formatModelBytes(progress.total)}`;
    case 'load': return `正在載入模型 · ${progress.loaded} / ${progress.total}`;
    case 'preprocess': return '正在準備內容';
    case 'ocr': return '正在辨識圖片中的文字';
    case 'text-analysis': return '正在找圖片文字中的敏感資訊';
    case 'visual-analysis': return '正在檢查人臉與地標';
    case 'prefill': return `正在讀取內容 · ${progress.loaded} / ${progress.total}`;
    case 'generate': {
      const label = task === 'refine' ? '正在潤飾已遮蔽文字' : '正在辨識敏感區域';
      return progress.loaded ? `${label} · ${progress.loaded} 步` : label;
    }
    case 'validate': return task === 'refine' ? '正在檢查潤飾格式' : '正在核對辨識結果';
  }
}
