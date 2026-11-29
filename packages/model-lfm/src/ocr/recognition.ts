import { ModelError } from '../errors';
import type { ImageBox, ImageQuad } from '@veilmetry/privacy-core';
import { enclosingBox, projectStrip, type CropGeometry } from './geometry';
import type { Detection } from './detection';

export interface OcrGlyph {
  readonly start: number;
  readonly end: number;
  readonly quad: ImageQuad;
  readonly box: ImageBox;
  readonly confidence: number;
  /** Horizontal boundaries in the perspective-corrected crop, relative to its width. */
  readonly cropStart: number;
  readonly cropEnd: number;
}

export interface OcrLine {
  readonly text: string;
  readonly region: ImageQuad;
  readonly box: ImageBox;
  readonly crop: CropGeometry;
  readonly glyphs: readonly OcrGlyph[];
  readonly alignment: 'glyphs' | 'line';
  readonly confidence: number;
  readonly detectionConfidence: number;
}

interface Token {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly step: number;
  readonly probability: number;
}

export function decodeCtc(probabilities: Float32Array, steps: number, dictionary: readonly string[]): readonly Token[] {
  const classes = dictionary.length;
  if (probabilities.length !== steps * classes || steps < 1) throw new ModelError('ocr-recognition-output-invalid');
  const runs: { token: number; step: number; probability: number }[] = [];
  let previous = -1;
  for (let step = 0; step < steps; step += 1) {
    const offset = step * classes;
    let best = 0;
    let probability = probabilities[offset]!;
    for (let token = 1; token < classes; token += 1) {
      const candidate = probabilities[offset + token]!;
      if (candidate > probability) {
        best = token;
        probability = candidate;
      }
    }
    if (!Number.isFinite(probability)) throw new ModelError('ocr-recognition-output-invalid');
    if (best !== 0) {
      if (best !== previous) runs.push({ token: best, step, probability });
      else if (probability > runs.at(-1)!.probability) runs[runs.length - 1] = { token: best, step, probability };
    }
    previous = best;
  }
  let offset = 0;
  return runs.map(({ token, step, probability }) => {
    const text = dictionary[token]!;
    const start = offset;
    offset += text.length;
    return { start, end: offset, text, step, probability };
  });
}

export function buildOcrLine(
  detection: Detection, crop: CropGeometry, tokens: readonly Token[], steps: number,
  inputWidth: number, contentWidth: number, contrast: readonly number[],
): OcrLine | undefined {
  const text = tokens.map((token) => token.text).join('');
  if (!text.trim()) return undefined;
  const confidence = tokens.reduce((sum, token) => sum + token.probability, 0) / tokens.length;
  const base = { text, region: detection.region, box: enclosingBox(detection.region.points), crop,
    confidence, detectionConfidence: detection.confidence };
  const stepWidth = inputWidth / steps;
  const centers = tokens.map(({ step }) => (step + 0.5) * stepWidth);
  // CTC emissions are temporal evidence. Refuse a partial cover when confidence is weak,
  // the line uses bidirectional shaping, or a non-space token peaks in recognition padding.
  const alignmentUncertain = confidence < 0.7 || /[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(text)
    || tokens.some(({ text: token, probability }, index) => token.trim()
      && (probability < 0.55 || centers[index]! > contentWidth + stepWidth / 2));
  if (alignmentUncertain) return { ...base, glyphs: [], alignment: 'line' };

  const glyphs: OcrGlyph[] = [];
  // A timestep may still be offset from the visible glyph. Protect an extra timestep
  // beyond adjacent emission midpoints, and widen a boundary that bisects contrasting ink.
  const margin = stepWidth * 1.25;
  for (const [index, token] of tokens.entries()) {
    const center = centers[index]!;
    const left = index === 0 ? 0 : (centers[index - 1]! + center) / 2 - margin;
    const right = index === tokens.length - 1 ? contentWidth : (center + centers[index + 1]!) / 2 + margin;
    const [lo, hi] = expandInk(left, right, contrast, contentWidth, stepWidth);
    if (!(hi > lo)) return { ...base, glyphs: [], alignment: 'line' };
    const cropStart = lo / contentWidth;
    const cropEnd = hi / contentWidth;
    const quad = projectStrip(crop.points, cropStart, cropEnd);
    glyphs.push({ start: token.start, end: token.end, confidence: token.probability,
      quad, box: enclosingBox(quad.points), cropStart, cropEnd });
  }
  return { ...base, glyphs, alignment: 'glyphs' };
}

function expandInk(
  left: number, right: number, contrast: readonly number[], width: number, stepWidth: number,
): [number, number] {
  let lo = Math.max(0, Math.floor(left));
  let hi = Math.min(width, Math.ceil(right));
  const search = Math.max(1, Math.ceil(stepWidth * 1.5));
  const loLimit = Math.max(0, lo - search);
  const hiLimit = Math.min(width, hi + search);
  while (lo > loLimit && (contrast[lo] ?? 0) >= 0.11) lo -= 1;
  while (hi < hiLimit && (contrast[hi - 1] ?? 0) >= 0.11) hi += 1;
  return [lo, hi];
}

/** Projects one contiguous UTF-16 span to a source-image quad. Whole-line review is required when alignment is uncertain. */
export function ocrSpanRegion(line: OcrLine, start: number, end: number): ImageQuad | undefined {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start >= end || end > line.text.length) return undefined;
  if (line.alignment !== 'glyphs') return undefined;
  if (start === 0 && end === line.text.length) return line.region;
  const glyphs = line.glyphs.filter((glyph) => glyph.end > start && glyph.start < end);
  if (glyphs.length === 0 || glyphs[0]!.start > start || glyphs.at(-1)!.end < end) return undefined;
  const lo = Math.min(...glyphs.map(({ cropStart }) => cropStart));
  const hi = Math.max(...glyphs.map(({ cropEnd }) => cropEnd));
  return projectStrip(line.crop.points, lo, hi);
}
