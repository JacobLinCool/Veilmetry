import { describe, expect, it } from 'vitest';
import { detectText } from './detection';
import { cropGeometry, projectStrip, squareProjection, type QuadPoints } from './geometry';
import { buildOcrLine, decodeCtc, ocrSpanRegion } from './recognition';
import { orderOcrLines } from './reading-order';

const rotated: QuadPoints = [{ x: 10, y: 30 }, { x: 94, y: 10 }, { x: 98, y: 32 }, { x: 15, y: 55 }];

function probabilities(path: readonly number[], classes: number, confidence = 0.99): Float32Array {
  const values = new Float32Array(path.length * classes).fill((1 - confidence) / (classes - 1));
  path.forEach((token, step) => { values[step * classes + token] = confidence; });
  return values;
}

describe('Paddle OCR detector and alignment geometry', () => {
  it('fits a rotated rectangle to connected DB probabilities and keeps source coordinates', () => {
    const width = 95, height = 68;
    const data = new Float32Array(width * height);
    for (let y = 8; y < height - 8; y += 1) {
      for (let x = 8; x < width - 8; x += 1) {
        if (x > 10 && x < 80 && Math.abs(y - (55 - x * 0.4)) < 5) data[y * width + x] = 0.94;
      }
    }
    const { detections, limitHit } = detectText(data, width, height, width * 2, height * 2);
    expect(limitHit).toBe(false);
    expect(detections).toHaveLength(1);
    const [a, b] = detections[0]!.region.points;
    expect(a.y - b.y).toBeGreaterThan(20);
    expect(detections[0]!.confidence).toBeGreaterThan(0.7);
  });

  it('normalizes a vertical crop and preserves projective corners', () => {
    const [a, b, c, d] = rotated;
    const project = squareProjection(rotated);
    expect(project(0, 0)).toEqual(a);
    expect(project(1, 0).x).toBeCloseTo(b.x);
    expect(project(1, 1).y).toBeCloseTo(c.y);
    expect(project(0, 1).y).toBeCloseTo(d.y);
    const vertical: QuadPoints = [{ x: 0, y: 0 }, { x: 15, y: 0 }, { x: 15, y: 115 }, { x: 0, y: 115 }];
    const crop = cropGeometry({ kind: 'image-quad', points: vertical });
    expect(crop).toEqual({ width: 115, height: 15, points: [vertical[1], vertical[2], vertical[3], vertical[0]] });
  });

  it('collapses CTC repetitions but keeps repeats separated by blanks and UTF-16 spans', () => {
    const path = [0, 1, 1, 0, 1, 0, 2, 2, 0];
    const tokens = decodeCtc(probabilities(path, 3), path.length, ['', 'A', '🙂']);
    expect(tokens.map(({ start, end, text }) => ({ start, end, text }))).toEqual([
      { start: 0, end: 1, text: 'A' }, { start: 1, end: 2, text: 'A' }, { start: 2, end: 4, text: '🙂' },
    ]);
  });

  it('projects one conservative strip for a text span and refuses low-confidence alignment', () => {
    const region = { kind: 'image-quad', points: rotated } as const;
    const detection = { region, confidence: 0.99 };
    const crop = cropGeometry(region);
    const path = [0, 1, 1, 0, 0, 2, 2, 0, 0, 3, 3, 0];
    const dict = ['', '路', '名', '🙂'];
    const width = 96;
    const trusted = decodeCtc(probabilities(path, dict.length), path.length, dict);
    const line = buildOcrLine(detection, crop, trusted, path.length, width, width, Array<number>(width).fill(0))!;
    expect(line.alignment).toBe('glyphs');
    const glyph = line.glyphs[1]!;
    expect(ocrSpanRegion(line, 1, 2)).toEqual(projectStrip(crop.points, glyph.cropStart, glyph.cropEnd));
    expect(ocrSpanRegion(line, 1, 2)?.points).not.toEqual(region.points);
    expect(ocrSpanRegion(line, 0, 4)).toBe(region);
    const low = decodeCtc(probabilities(path, dict.length, 0.65), path.length, dict);
    const uncertain = buildOcrLine(detection, crop, low, path.length, width, width, [])!;
    expect(uncertain.alignment).toBe('line');
    expect(ocrSpanRegion(uncertain, 1, 2)).toBeUndefined();
  });

  it('uses the projected baseline for rotating rows and joins only nearby row fragments', () => {
    const angle = -22 * Math.PI / 180;
    const c = Math.cos(angle), s = Math.sin(angle);
    const item = (text: string, left: number, top: number, width: number) => {
      const point = (u: number, v: number) => ({ x: 200 + u * c - v * s, y: 200 + u * s + v * c });
      const points: QuadPoints = [point(left, top), point(left + width, top), point(left + width, top + 15), point(left, top + 15)];
      return { text, region: { kind: 'image-quad' as const, points } };
    };
    const items = [item('separate column', 450, 1, 100), item('date', 65, 47, 270),
      item('name', 62, 0, 70), item('on', 45, 49, 18), item('label:', 0, 3, 52), item('Valid', 0, 47, 43)];
    expect(orderOcrLines(items).map((row) => row.map(({ text }) => text))).toEqual([
      ['label:', 'name'], ['separate column'], ['Valid', 'on', 'date'],
    ]);
  });
});
