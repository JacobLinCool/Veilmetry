import type { PrivacyAnnotation, PrivacyInput, TextInput } from '@veilmetry/privacy-core';
import type { OcrRecognition } from './ocr/index';
import type { ModelFailure } from './errors';

export type ModelCapability = { supported: true } | { supported: false; failure: ModelFailure };

export type ModelProgress =
  | { phase: 'download' | 'verify-cache' | 'load' | 'prefill'; loaded: number; total: number }
  | { phase: 'preprocess' | 'ocr' | 'text-analysis' | 'visual-analysis' | 'generate' | 'validate'; loaded: number; total?: undefined };

export type LfmAnalysisIssue = Readonly<{
  code: 'invalid-json' | 'truncated-array' | 'limit-exceeded' | 'invalid-row' | 'invalid-region' | 'ocr-failed' | 'ocr-unreadable' | 'ocr-alignment' | 'ocr-structure' | 'ocr-text-analysis' | 'visual-analysis';
  row?: number;
}>;

export interface LfmAnalysisReport {
  readonly status: 'complete' | 'incomplete';
  readonly annotations: readonly PrivacyAnnotation[];
  readonly issues: readonly LfmAnalysisIssue[];
}

export type ImageAnalysisMode = 'legacy' | 'ocr';

export interface OcrBenchmarkDetails {
  readonly recognition: OcrRecognition | null;
  readonly text: readonly { readonly offset: number; readonly length: number; readonly rawOutput: string | null; readonly elapsedMs: number }[];
  readonly visual: { readonly rawOutput: string | null; readonly elapsedMs: number };
}

export interface LfmSyntheticBenchmarkReport extends LfmAnalysisReport {
  readonly rawOutput: string;
  readonly ocr?: OcrBenchmarkDetails;
}

export type ModelCommand =
  | { kind: 'probe' }
  | { kind: 'prepare' }
  | { kind: 'release' }
  | { kind: 'analyze'; input: PrivacyInput }
  | { kind: 'analyze-synthetic-benchmark'; input: PrivacyInput; imageMode: ImageAnalysisMode }
  | { kind: 'refine'; text: string };

export type ModelResult =
  | { kind: 'capability'; value: ModelCapability }
  | { kind: 'progress'; value: ModelProgress }
  | { kind: 'ready' }
  | { kind: 'released' }
  | { kind: 'analysis'; value: LfmAnalysisReport }
  | { kind: 'benchmark-analysis'; value: LfmSyntheticBenchmarkReport }
  | { kind: 'refined'; value: TextInput }
  | { kind: 'error'; failure: ModelFailure };
