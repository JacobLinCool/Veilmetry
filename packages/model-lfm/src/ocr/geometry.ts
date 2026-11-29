import type { ImageBox, ImagePoint, ImageQuad } from '@veilmetry/privacy-core';

export type QuadPoints = ImageQuad['points'];

export interface RotatedRect {
  readonly angle: number;
  readonly u0: number;
  readonly u1: number;
  readonly v0: number;
  readonly v1: number;
}

function cross(origin: ImagePoint, first: ImagePoint, second: ImagePoint): number {
  return (first.x - origin.x) * (second.y - origin.y) - (first.y - origin.y) * (second.x - origin.x);
}

export function convexHull(points: readonly ImagePoint[]): ImagePoint[] {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (sorted.length <= 2) return sorted;
  const half = (sequence: readonly ImagePoint[]) => {
    const result: ImagePoint[] = [];
    for (const point of sequence) {
      while (result.length >= 2 && cross(result.at(-2)!, result.at(-1)!, point) <= 0) result.pop();
      result.push(point);
    }
    result.pop();
    return result;
  };
  return [...half(sorted), ...half(sorted.reverse())];
}

export function minimumRectangle(points: readonly ImagePoint[]): RotatedRect | undefined {
  const hull = convexHull(points);
  if (hull.length < 3) return undefined;
  let best: RotatedRect | undefined;
  let area = Infinity;
  for (const [index, point] of hull.entries()) {
    const next = hull[(index + 1) % hull.length]!;
    const angle = Math.atan2(next.y - point.y, next.x - point.x);
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const p of hull) {
      const u = p.x * c + p.y * s;
      const v = -p.x * s + p.y * c;
      u0 = Math.min(u0, u);
      u1 = Math.max(u1, u);
      v0 = Math.min(v0, v);
      v1 = Math.max(v1, v);
    }
    const candidate = (u1 - u0) * (v1 - v0);
    if (candidate < area) {
      area = candidate;
      best = { angle, u0, u1, v0, v1 };
    }
  }
  return best;
}

export function rectanglePoints(rect: RotatedRect, margin = 0): QuadPoints {
  const c = Math.cos(rect.angle);
  const s = Math.sin(rect.angle);
  const point = (u: number, v: number): ImagePoint => ({ x: u * c - v * s, y: u * s + v * c });
  const corners = [
    point(rect.u0 - margin, rect.v0 - margin), point(rect.u1 + margin, rect.v0 - margin),
    point(rect.u1 + margin, rect.v1 + margin), point(rect.u0 - margin, rect.v1 + margin),
  ].sort((a, b) => a.x - b.x || a.y - b.y);
  const left = corners.slice(0, 2).sort((a, b) => a.y - b.y);
  const right = corners.slice(2).sort((a, b) => a.y - b.y);
  return [left[0]!, right[0]!, right[1]!, left[1]!];
}

export function boundedQuad(points: QuadPoints, width: number, height: number): ImageQuad | undefined {
  const clamp = ({ x, y }: ImagePoint): ImagePoint => ({ x: Math.min(width, Math.max(0, x)), y: Math.min(height, Math.max(0, y)) });
  const bounded: QuadPoints = [clamp(points[0]), clamp(points[1]), clamp(points[2]), clamp(points[3])];
  const turns = bounded.map((point, i) => cross(point, bounded[(i + 1) % 4]!, bounded[(i + 2) % 4]!));
  if (turns.every((turn) => turn > 0) || turns.every((turn) => turn < 0)) return { kind: 'image-quad', points: bounded };
  // Image-edge clipping can collapse two corners. Cover the visible extent conservatively.
  const { x, y, width: w, height: h } = enclosingBox(bounded);
  if (w <= 0 || h <= 0) return undefined;
  return { kind: 'image-quad', points: [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }] };
}

export function enclosingBox(points: QuadPoints): ImageBox {
  const left = Math.floor(Math.min(...points.map(({ x }) => x)));
  const right = Math.ceil(Math.max(...points.map(({ x }) => x)));
  const top = Math.floor(Math.min(...points.map(({ y }) => y)));
  const bottom = Math.ceil(Math.max(...points.map(({ y }) => y)));
  return { kind: 'image', x: left, y: top, width: right - left, height: bottom - top };
}

export interface CropGeometry {
  readonly points: QuadPoints;
  readonly width: number;
  readonly height: number;
}

export function cropGeometry(region: ImageQuad): CropGeometry {
  const [a, b, c, d] = region.points;
  const length = (start: ImagePoint, end: ImagePoint) => Math.hypot(end.x - start.x, end.y - start.y);
  const width = Math.max(length(a, b), length(c, d));
  const height = Math.max(length(a, d), length(b, c));
  // Same orientation normalization as PaddleOCR's get_rotate_crop_image.
  return height >= width * 1.5
    ? { points: [b, c, d, a], width: height, height: width }
    : { points: region.points, width, height };
}

export function squareProjection([a, b, c, d]: QuadPoints): (x: number, y: number) => ImagePoint {
  const dx1 = b.x - c.x, dy1 = b.y - c.y;
  const dx2 = d.x - c.x, dy2 = d.y - c.y;
  const dx3 = a.x - b.x + c.x - d.x, dy3 = a.y - b.y + c.y - d.y;
  const determinant = dx1 * dy2 - dx2 * dy1;
  const g = (dx3 * dy2 - dx2 * dy3) / determinant;
  const h = (dx1 * dy3 - dx3 * dy1) / determinant;
  const xa = b.x - a.x + g * b.x, xb = d.x - a.x + h * d.x;
  const ya = b.y - a.y + g * b.y, yb = d.y - a.y + h * d.y;
  return (x, y) => {
    const w = g * x + h * y + 1;
    return { x: (xa * x + xb * y + a.x) / w, y: (ya * x + yb * y + a.y) / w };
  };
}

export function projectStrip(points: QuadPoints, start: number, end: number): ImageQuad {
  const project = squareProjection(points);
  const projectInside = (x: number, y: number) => {
    const point = project(x, y);
    // Convex projection stays within the parent quad. Clamp only floating-point drift.
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    return {
      x: Math.min(Math.max(...xs), Math.max(Math.min(...xs), point.x)),
      y: Math.min(Math.max(...ys), Math.max(Math.min(...ys), point.y)),
    };
  };
  return { kind: 'image-quad', points: [projectInside(start, 0), projectInside(end, 0), projectInside(end, 1), projectInside(start, 1)] };
}
