import { rasterizeImageRegion, type ImageBox, type ImagePoint, type ImageQuad, type ImageRegion } from '@veilmetry/privacy-core';

export interface Point { x: number; y: number }
export interface Size { width: number; height: number }
export interface Bounds extends Size, Point {}
export type Corner = 'nw' | 'ne' | 'sw' | 'se';
export type Vertex = 0 | 1 | 2 | 3;
export type MaskState = 'masked' | 'partial' | 'revealed';

export function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, value));
}

export function drawBox(first: Point, second: Point, size: Size): ImageBox | undefined {
  const left = clamp(Math.floor(Math.min(first.x, second.x)), 0, size.width);
  const right = clamp(Math.ceil(Math.max(first.x, second.x)), 0, size.width);
  const top = clamp(Math.floor(Math.min(first.y, second.y)), 0, size.height);
  const bottom = clamp(Math.ceil(Math.max(first.y, second.y)), 0, size.height);
  if (left >= right || top >= bottom) return undefined;
  return { kind: 'image', x: left, y: top, width: right - left, height: bottom - top };
}

export function moveBox(box: ImageBox, change: Point, size: Size): ImageBox {
  return {
    ...box,
    x: clamp(Math.round(box.x + change.x), 0, size.width - box.width),
    y: clamp(Math.round(box.y + change.y), 0, size.height - box.height),
  };
}

export function resizeBox(box: ImageBox, change: Point, corner: Corner, size: Size): ImageBox {
  let { x: left, y: top } = box;
  let right = left + box.width;
  let bottom = top + box.height;
  if (corner.endsWith('w')) left = clamp(Math.round(left + change.x), 0, right - 1);
  else right = clamp(Math.round(right + change.x), left + 1, size.width);
  if (corner.startsWith('n')) top = clamp(Math.round(top + change.y), 0, bottom - 1);
  else bottom = clamp(Math.round(bottom + change.y), top + 1, size.height);
  return { kind: 'image', x: left, y: top, width: right - left, height: bottom - top };
}

export function imageRegionBounds(region: ImageRegion): Bounds {
  if (region.kind === 'image') return region;
  const xs = region.points.map(({ x }) => x);
  const ys = region.points.map(({ y }) => y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

function mapPoints(region: ImageQuad, map: (point: ImagePoint, index: Vertex) => ImagePoint): ImageQuad {
  const [a, b, c, d] = region.points;
  return { kind: 'image-quad', points: [map(a, 0), map(b, 1), map(c, 2), map(d, 3)] };
}

export function moveImageRegion(region: ImageRegion, change: Point, size: Size): ImageRegion {
  if (region.kind === 'image') return moveBox(region, change, size);
  const bounds = imageRegionBounds(region);
  const right = Math.max(...region.points.map(({ x }) => x));
  const bottom = Math.max(...region.points.map(({ y }) => y));
  const dx = clamp(Math.round(change.x), -bounds.x, size.width - right);
  const dy = clamp(Math.round(change.y), -bounds.y, size.height - bottom);
  if (!dx && !dy) return region;
  return mapPoints(region, ({ x, y }) => ({ x: x + dx, y: y + dy }));
}

export function adjustQuadVertex(region: ImageQuad, change: Point, vertex: Vertex, size: Size): ImageQuad {
  return mapPoints(region, (point, index) => index === vertex ? {
    x: clamp(point.x + Math.round(change.x), 0, size.width),
    y: clamp(point.y + Math.round(change.y), 0, size.height),
  } : point);
}

export function sameImageRegion(a: ImageRegion, b: ImageRegion): boolean {
  if (a.kind === 'image' && b.kind === 'image') {
    return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
  }
  return a.kind === 'image-quad' && b.kind === 'image-quad' && a.points.every(({ x, y }, index) =>
    x === b.points[index]?.x && y === b.points[index]?.y);
}

export function imageMaskState(size: Size, region: ImageRegion, masks: readonly ImageBox[]): MaskState {
  if (!masks.length) return 'revealed';
  const rows = rasterizeImageRegion(size, region);
  const firstRow = rows[0];
  const lastRow = rows.at(-1);
  if (!firstRow || !lastRow) return 'revealed';
  let left = firstRow.x;
  let right = firstRow.x + firstRow.width;
  let pixels = 0;
  for (const row of rows) {
    left = Math.min(left, row.x);
    right = Math.max(right, row.x + row.width);
    pixels += row.width * row.height;
  }
  let covered = 0;
  for (const mask of masks) {
    const bottom = mask.y + mask.height;
    if (bottom <= firstRow.y || mask.y >= lastRow.y + lastRow.height || mask.x + mask.width <= left || mask.x >= right) continue;
    // A convex region has a single scanline span per row, ordered by y.
    let first = 0;
    let last = rows.length;
    while (first < last) {
      const middle = first + Math.floor((last - first) / 2);
      const run = rows[middle]!;
      if (run.y + run.height <= mask.y) first = middle + 1;
      else last = middle;
    }

    for (let index = first; index < rows.length; index += 1) {
      const run = rows[index]!;
      if (run.y >= bottom) break;
      const width = Math.min(run.x + run.width, mask.x + mask.width) - Math.max(run.x, mask.x);
      if (width <= 0) continue;
      const height = Math.min(run.y + run.height, bottom) - Math.max(run.y, mask.y);
      covered += width * height;
    }
    // Composite mask rectangles are disjoint.
    if (covered === pixels) return 'masked';
  }
  return covered ? 'partial' : 'revealed';
}
