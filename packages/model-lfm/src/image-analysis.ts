import {
  createMaskPlan, DEFAULT_PRIVACY_POLICY, sanitize, validateRegion, type ImageInput, type ImageQuad, type PrivacyAnnotation, type PrivacyInput,
} from '@veilmetry/privacy-core';
import type { PromptMode } from './annotations';
import { ocrSpanRegion, orderOcrLines, type OcrLine, type OcrRecognition, type PpOcrV6Small } from './ocr/index';
import type { LfmAnalysisIssue, LfmSyntheticBenchmarkReport, ModelProgress, OcrBenchmarkDetails } from './protocol';

type Analyze = (input: PrivacyInput, report: (progress: ModelProgress) => void, mode?: PromptMode)
  => Promise<LfmSyntheticBenchmarkReport>;
type ReportProgress = (progress: ModelProgress) => void;

// Keep each OCR window comfortably below the decoder token limit, including JSON escaping and the prompt.
const WINDOW_UNITS = 1_200;
const WINDOW_OVERLAP = 120;

interface TranscriptLine {
  line: OcrLine;
  start: number;
  end: number;
  index: number;
}

export function makeTranscript(rows: readonly (readonly OcrLine[])[]): { text: string; entries: TranscriptLine[] } {
  let text = '';
  const entries: TranscriptLine[] = [];
  for (const row of rows) {
    if (!row.length) continue;
    if (entries.length) text += '\n';
    for (const [index, line] of row.entries()) {
      if (index) text += ' ';
      const start = text.length;
      text += line.text;
      entries.push({ line, start, end: text.length, index: entries.length });
    }
  }
  return { text, entries };
}

export function* transcriptWindows(text: string): Iterable<{ offset: number; text: string }> {
  function codePointBoundary(offset: number): number {
    const unit = text.charCodeAt(offset);
    return unit >= 0xdc00 && unit <= 0xdfff ? offset - 1 : offset;
  }
  let offset = 0;
  while (offset < text.length) {
    const limit = Math.min(text.length, offset + WINDOW_UNITS);
    const newline = text.lastIndexOf('\n', limit);
    const end = limit === text.length ? limit : newline >= limit - WINDOW_OVERLAP ? newline : codePointBoundary(limit);
    const window = text.slice(offset, end);
    if (window.trim()) yield { offset, text: window };
    if (end === text.length) break;
    // Re-read a short boundary so a semantic phrase near the cutoff can survive either window.
    const nextLine = text.indexOf('\n', end - WINDOW_OVERLAP);
    offset = nextLine >= end - WINDOW_OVERLAP && nextLine < end ? nextLine + 1 : codePointBoundary(end - WINDOW_OVERLAP);
  }
}

export function projectTextAnnotations(
  image: ImageInput,
  entries: readonly TranscriptLine[],
  annotations: readonly PrivacyAnnotation[],
  offset = 0,
): { annotations: PrivacyAnnotation[]; issues: LfmAnalysisIssue[] } {
  const projected: PrivacyAnnotation[] = [];
  const issues: LfmAnalysisIssue[] = [];
  for (const [row, annotation] of annotations.entries()) {
    if (annotation.region.kind !== 'text') continue;
    const start = annotation.region.start + offset;
    const end = annotation.region.end + offset;
    let mapped = false;
    for (const entry of entries) {
      if (entry.end <= start) continue;
      if (entry.start >= end) break;
      const lo = Math.max(start, entry.start) - entry.start;
      const hi = Math.min(end, entry.end) - entry.start;
      if (!entry.line.text.slice(lo, hi).trim()) continue;
      const wholeLine = lo === 0 && hi === entry.line.text.length;
      const precise = wholeLine ? entry.line.region : ocrSpanRegion(entry.line, lo, hi);
      const validated = checkedQuad(image, precise);
      const region = validated ?? checkedQuad(image, entry.line.region);
      if (!validated) issues.push({ code: 'ocr-alignment', row });
      if (!region) continue;
      mapped = true;
      const id = validated && !wholeLine ? `ocr:${entry.index}:${lo}:${hi}` : `ocr:${entry.index}:line`;
      projected.push({ id, region, minimumDisclosure: annotation.minimumDisclosure });
    }
    if (!mapped) issues.push({ code: 'invalid-region', row });
  }
  return { annotations: mergeFindings(projected), issues };
}

function checkedQuad(image: ImageInput, quad: ImageQuad | undefined): ImageQuad | undefined {
  if (!quad) return;
  try {
    const region = validateRegion(image, quad);
    if (region.kind === 'image-quad') return region;
  } catch {
    // Invalid character geometry can still be safely covered by the strictly validated line.
  }
}

function mergeFindings(annotations: readonly PrivacyAnnotation[]): PrivacyAnnotation[] {
  const merged = new Map<string, PrivacyAnnotation>();
  for (const annotation of annotations) {
    const previous = merged.get(annotation.id);
    if (!previous) {
      merged.set(annotation.id, annotation);
      continue;
    }
    const minimumDisclosure = { ...previous.minimumDisclosure };
    for (const category of ['identity', 'location', 'time'] as const) {
      const next = annotation.minimumDisclosure[category];
      const current = minimumDisclosure[category];
      if (next !== undefined && (current === undefined || next < current)) minimumDisclosure[category] = next;
    }
    merged.set(annotation.id, { ...previous, minimumDisclosure });
  }
  return [...merged.values()];
}

export async function analyzeOcrImage(
  input: ImageInput, ocr: PpOcrV6Small, analyze: Analyze, report: ReportProgress, benchmark: boolean,
): Promise<LfmSyntheticBenchmarkReport> {
  const issues: LfmAnalysisIssue[] = [];
  const annotations: PrivacyAnnotation[] = [];
  const rawText: OcrBenchmarkDetails['text'][number][] = [];
  let recognition: OcrRecognition | null = null;
  report({ phase: 'ocr', loaded: 0 });
  try {
    recognition = await ocr.recognize(input);
    if (recognition.skippedLines) issues.push({ code: 'ocr-unreadable' });
  } catch {
    issues.push({ code: 'ocr-failed' });
  }

  if (recognition?.lines.length) {
    const { text, entries } = makeTranscript(orderOcrLines(recognition.lines));
    for (const window of transcriptWindows(text)) {
      report({ phase: 'text-analysis', loaded: 0 });
      const start = performance.now();
      let rawOutput: string | null = null;
      try {
        const result = await analyze({ kind: 'text', text: window.text }, (progress) => {
          if (progress.phase === 'generate') report({ phase: 'text-analysis', loaded: progress.loaded });
        }, 'ocr-text');
        rawOutput = result.rawOutput;
        const projected = projectTextAnnotations(input, entries, result.annotations, window.offset);
        annotations.push(...projected.annotations);
        issues.push(...result.issues, ...projected.issues);
      } catch {
        issues.push({ code: 'ocr-text-analysis' });
      }
      if (benchmark) rawText.push({ offset: window.offset, length: window.text.length, rawOutput, elapsedMs: performance.now() - start });
    }
  }

  let rawVisual: string | null = null;
  report({ phase: 'visual-analysis', loaded: 0 });
  const visualStart = performance.now();
  try {
    // Remove the known text from the visual model's input while preserving its image coordinates.
    const lines = recognition?.lines ?? [];
    const visualInput = lines.length ? sanitize(input, createMaskPlan(input, [], DEFAULT_PRIVACY_POLICY,
      lines.map(({ region }, index) => ({ id: `ocr-cover:${index}`, region, mode: 'force-protect' })),
    )) : input;
    const result = await analyze(visualInput, (progress) => {
      if (progress.phase === 'generate') report({ phase: 'visual-analysis', loaded: progress.loaded });
    }, 'visual');
    rawVisual = result.rawOutput;
    annotations.push(...result.annotations);
    issues.push(...result.issues);
  } catch {
    issues.push({ code: 'visual-analysis' });
  }
  return {
    status: issues.length ? 'incomplete' : 'complete',
    annotations: mergeFindings(annotations),
    issues,
    rawOutput: rawVisual ?? '',
    ...(benchmark && { ocr: { recognition, text: rawText, visual: { rawOutput: rawVisual, elapsedMs: performance.now() - visualStart } } }),
  };
}
