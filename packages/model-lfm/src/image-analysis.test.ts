import { expect, it } from 'vitest';
import type { ImageInput, ImageQuad, PrivacyAnnotation } from '@veilmetry/privacy-core';
import { makeTranscript, projectTextAnnotations, transcriptWindows } from './image-analysis';
import { cropGeometry, projectStrip } from './ocr/geometry';
import type { OcrLine } from './ocr/index';

const image: ImageInput = { kind: 'image', width: 100, height: 80, rgba: new Uint8ClampedArray(32_000) };
const region: ImageQuad = {
  kind: 'image-quad', points: [{ x: 10, y: 10 }, { x: 90, y: 30 }, { x: 90, y: 44 }, { x: 10, y: 24 }],
};
const crop = cropGeometry(region);
const box = { kind: 'image', x: 10, y: 10, width: 80, height: 34 } as const;
function line(text: string, alignment: OcrLine['alignment']): OcrLine {
  const glyphs = alignment === 'line' ? [] : Array.from({ length: text.length }, (_, start) => ({
    start, end: start + 1, quad: projectStrip(crop.points, start / text.length, (start + 1) / text.length), box, confidence: 1,
    cropStart: start / text.length, cropEnd: (start + 1) / text.length,
  }));
  return { text, region, box, alignment, crop, glyphs, confidence: 1, detectionConfidence: 1 };
}

function finding(id: string, start: number, end: number, minimumDisclosure: PrivacyAnnotation['minimumDisclosure']): PrivacyAnnotation {
  return { id, region: { kind: 'text', start, end }, minimumDisclosure };
}

it('maps separate fields on one line to different quads and keeps neighboring line offsets', () => {
  const source = makeTranscript([[line('Label', 'line')], [line('319 Main', 'glyphs')]]);
  const projected = projectTextAnnotations(image, source.entries, [
    finding('door', 0, 3, { location: 1 }),
    finding('street', 4, 8, { location: 2 }),
  ], 6);
  expect(projected.issues).toEqual([]);
  expect(projected.annotations).toEqual([
    { id: 'ocr:1:0:3', region: projectStrip(crop.points, 0, 3 / 8), minimumDisclosure: { location: 1 } },
    { id: 'ocr:1:4:8', region: projectStrip(crop.points, 4 / 8, 1), minimumDisclosure: { location: 2 } },
  ]);
});

it('keeps conservative geometry if alignment is unreliable and merges thresholds for the retained line', () => {
  const source = makeTranscript([[line('319 Main', 'line')]]);
  expect(projectTextAnnotations(image, source.entries, [
    finding('door', 0, 3, { location: 1 }),
    finding('street', 4, 8, { location: 2 }),
  ])).toEqual({
    annotations: [{ id: 'ocr:0:line', region, minimumDisclosure: { location: 1 } }],
    issues: [{ code: 'ocr-alignment', row: 0 }, { code: 'ocr-alignment', row: 1 }],
  });
});

it('windows a long transcript without losing characters or bisecting surrogate pairs', () => {
  const text = `${'甲'.repeat(1199)}🙂\n${'乙'.repeat(1188)}\n${'丙'.repeat(500)}`;
  const windows = [...transcriptWindows(text)];
  expect(windows.length).toBeGreaterThan(2);
  expect(windows.at(-1)!.offset + windows.at(-1)!.text.length).toBe(text.length);
  for (const [index, window] of windows.entries()) {
    expect(window.text.length).toBeLessThanOrEqual(1200);
    expect(window.text).toBe(text.slice(window.offset, window.offset + window.text.length));
    expect(window.text.charCodeAt(0)).not.toBe(0xde42);
    expect(window.text.charCodeAt(window.text.length - 1)).not.toBe(0xd83d);
    if (index) expect(window.offset).toBeLessThanOrEqual(windows[index - 1]!.offset + windows[index - 1]!.text.length);
  }
});


it('projects a phrase spanning two adjacent OCR fragments onto both source regions', () => {
  const source = makeTranscript([[line('Tamsin', 'glyphs'), line('Vale', 'glyphs')], [line('Contents', 'line')]]);
  expect(source.text).toBe('Tamsin Vale\nContents');
  const projected = projectTextAnnotations(image, source.entries, [finding('name', 0, 11, { identity: 2 })]);
  expect(projected.issues).toEqual([]);
  expect(projected.annotations.map(({ id, minimumDisclosure }) => ({ id, minimumDisclosure }))).toEqual([
    { id: 'ocr:0:line', minimumDisclosure: { identity: 2 } },
    { id: 'ocr:1:line', minimumDisclosure: { identity: 2 } },
  ]);
});
