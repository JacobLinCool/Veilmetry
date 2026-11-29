import type { ImageQuad } from '@veilmetry/privacy-core';
import { cropGeometry } from './geometry';

interface TextRegion { readonly region: ImageQuad }

interface LineFrame<Line> {
  readonly line: Line;
  readonly angle: number;
  readonly width: number;
  readonly height: number;
}

interface Projected<Line> extends LineFrame<Line> {
  readonly start: number;
  readonly end: number;
  readonly across: number;
}

interface TextRow<Line> {
  across: number;
  height: number;
  segments: Projected<Line>[];
}

/** Returns nearby fragments grouped by row, ordered in the dominant text direction. */
export function orderOcrLines<Line extends TextRegion>(lines: readonly Line[]): readonly (readonly Line[])[] {
  if (lines.length === 0) return [];
  const frames = lines.map(lineFrame);
  const angle = medianOrientation(frames);
  const c = Math.cos(angle), s = Math.sin(angle);
  const projected: Projected<Line>[] = frames.map((frame) => {
    const { points } = frame.line.region;
    const along = points.map(({ x, y }) => x * c + y * s);
    const across = points.reduce((total, { x, y }) => total - x * s + y * c, 0) / 4;
    return { ...frame, start: Math.min(...along), end: Math.max(...along), across };
  });
  projected.sort((a, b) => a.across - b.across || a.start - b.start);

  const rows: TextRow<Line>[] = [];
  for (const segment of projected) {
    let best: TextRow<Line> | undefined;
    let closest = Infinity;
    for (const row of rows) {
      const first = row.segments[0]!;
      if (hasDirection(first) && hasDirection(segment) && Math.abs(axialAngle(first.angle - segment.angle)) > Math.PI / 8) continue;
      const distance = Math.abs(row.across - segment.across);
      // Compare centerlines in the common rectified frame, not the axis-aligned box tops.
      if (distance <= 0.55 * Math.min(row.height, segment.height) && distance < closest) {
        best = row;
        closest = distance;
      }
    }
    if (best) {
      const count = best.segments.length;
      best.across = (best.across * count + segment.across) / (count + 1);
      best.height = (best.height * count + segment.height) / (count + 1);
      best.segments.push(segment);
    } else {
      rows.push({ across: segment.across, height: segment.height, segments: [segment] });
    }
  }

  rows.sort((a, b) => a.across - b.across);
  const groups: Line[][] = [];
  for (const row of rows) {
    row.segments.sort((a, b) => a.start - b.start || a.across - b.across);
    let group: Line[] = [];
    let end = -Infinity;
    for (const segment of row.segments) {
      if (group.length && segment.start - end > 1.8 * Math.max(segment.height, row.height)) {
        groups.push(group);
        group = [];
        end = -Infinity;
      }
      group.push(segment.line);
      end = Math.max(end, segment.end);
    }
    groups.push(group);
  }
  return groups;
}

function lineFrame<Line extends TextRegion>(line: Line): LineFrame<Line> {
  const { width, height, points: [a, b, c, d] } = cropGeometry(line.region);
  const angle = axialAngle(Math.atan2((b.y - a.y) + (c.y - d.y), (b.x - a.x) + (c.x - d.x)));
  return { line, angle, width, height };
}

function axialAngle(angle: number): number {
  return ((angle + Math.PI * 1.5) % Math.PI) - Math.PI / 2;
}

function medianOrientation(frames: readonly LineFrame<unknown>[]): number {
  // Near-square fragments have poorly defined text directions. Longer fragments get more weight.
  const angles = frames.filter(hasDirection)
    .map(({ angle, width, height }) => ({ angle, weight: Math.sqrt(width / height) }));
  if (angles.length === 0) return 0;
  let x = 0, y = 0, total = 0;
  for (const { angle, weight } of angles) {
    x += Math.cos(2 * angle) * weight;
    y += Math.sin(2 * angle) * weight;
    total += weight;
  }
  if (Math.hypot(x, y) < total * 0.45) return 0;
  const center = Math.atan2(y, x) / 2;
  const offsets = angles.map(({ angle, weight }) => ({ offset: axialAngle(angle - center), weight }));
  offsets.sort((a, b) => a.offset - b.offset);
  let sum = 0;
  for (const { offset, weight } of offsets) {
    sum += weight;
    if (sum >= total / 2) return axialAngle(center + offset);
  }
  return center;
}

function hasDirection({ width, height }: LineFrame<unknown>): boolean {
  return width >= 1.6 * height;
}
