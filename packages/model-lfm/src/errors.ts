const developerMessages = {
  'worker-unavailable': 'This environment does not provide Web Workers.',
  'insecure-context': 'The local model requires a secure browser context.',
  'webgpu-unavailable': 'The worker does not provide WebGPU.',
  'storage-unavailable': 'Model storage is unavailable in this browser.',
  'offscreen-canvas-unavailable': 'The worker does not provide OffscreenCanvas.',
  'gpu-adapter-unavailable': 'A WebGPU adapter could not be opened.',
  'shader-f16-unavailable': 'The local model requires the WebGPU shader-f16 feature.',
  'worker-start-failed': 'The model worker could not start.',
  'worker-stopped': 'The model worker stopped. Reload the local model.',
  'worker-response-invalid': 'The model worker returned an unexpected response.',
  'worker-progress-failed': 'The model progress handler failed.',
  'worker-send-failed': 'The request could not be sent to the model worker.',
  'model-busy': 'The local model is already handling another request.',
  'model-not-ready': 'Load the local model before using it.',
  'operation-cancelled': 'The local model operation was cancelled.',
  'storage-quota-exceeded': 'There is not enough storage for the model. Free some space and try again.',
  'cache-in-use': 'The model cache is in use. Close other tabs using the model and try again.',
  'cache-clear-failed': 'The model cache could not be cleared.',
  'asset-missing': 'A required model asset is missing.',
  'asset-download-failed': 'A model asset could not be downloaded.',
  'asset-size-exceeded': 'A model asset exceeded its expected size.',
  'asset-download-incomplete': 'A model asset did not have its expected byte length.',
  'asset-integrity-failed': 'A model asset failed SHA-256 verification.',
  'model-load-failed': 'The local model could not be loaded.',
  'model-release-failed': 'The local model could not be released.',
  'model-contract-invalid': 'The decoder cache does not match the configured model contract.',
  'analysis-failed': 'Local model analysis failed.',
  'analysis-incomplete': 'Analysis was incomplete. Review the validated results.',
  'annotation-invalid': 'The annotation does not identify a valid region in the source input.',
  'input-too-long': 'The input exceeds the single-analysis token limit.',
  'image-aspect-ratio': 'The image aspect ratio exceeds the local model preprocessing limit.',
  'image-preprocess-failed': 'An image preprocessing canvas could not be created.',
  'image-features-invalid': 'The vision features do not match the prompt or the expected shape.',
  'inference-output-invalid': 'The decoder produced an invalid score vector.',
  'refinement-failed': 'Local text refinement failed.',
  'refinement-input-unverified': 'Refinement requires verified redacted text.',
  'refinement-input-too-long': 'The redacted text exceeds the single-refinement token limit.',
  'refinement-output-invalid': 'The model returned an invalid refinement format.',
  'refinement-output-incomplete': 'The model did not return a complete text refinement.',
  'refinement-output-limit': 'Refinement exceeded the generated token limit.',
  'benchmark-authorization-required': 'Raw model output requires explicit authorization for a synthetic benchmark fixture.',
  'ocr-dictionary-invalid': 'The official OCR dictionary does not match the recognizer output classes.',
  'ocr-detection-output-invalid': 'The OCR detector returned invalid probabilities or dimensions.',
  'ocr-recognition-output-invalid': 'The OCR recognizer returned invalid probabilities or dimensions.',
  'ocr-output-missing': 'The OCR model did not produce its expected output.',
} as const;

export type ModelErrorCode = keyof typeof developerMessages;

export interface ModelFailure {
  readonly code: ModelErrorCode;
  readonly params?: Readonly<{ file?: string; status?: number }>;
}

export class ModelError extends Error {
  readonly failure: ModelFailure;

  constructor(code: ModelErrorCode, params?: ModelFailure['params']) {
    const details = [params?.file, params?.status === undefined ? undefined : `HTTP ${params.status}`].filter(Boolean);
    super(`${developerMessages[code]}${details.length ? ` (${details.join(', ')})` : ''}`);
    this.name = 'ModelError';
    this.failure = params === undefined ? { code } : { code, params };
  }

  get code(): ModelErrorCode { return this.failure.code; }
  get params(): ModelFailure['params'] { return this.failure.params; }
}

/** Stable, non-content-bearing details for UI translation or a worker response. */
export function getModelFailure(error: unknown, fallback: ModelErrorCode): ModelFailure {
  if (error instanceof ModelError) return error.failure;
  if (error instanceof DOMException) {
    if (error.name === 'QuotaExceededError') return { code: 'storage-quota-exceeded' };
    if (error.name === 'AbortError') return { code: 'operation-cancelled' };
  }
  return { code: fallback };
}
