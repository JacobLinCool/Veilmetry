import { ModelError } from '../errors';
import type { ImagePoint, ImageQuad } from '@veilmetry/privacy-core';
import { boundedQuad, enclosingBox, minimumRectangle, rectanglePoints, type QuadPoints, type RotatedRect } from './geometry';
import { orderOcrLines } from './reading-order';

export interface Detection {
  readonly region: ImageQuad;
  readonly confidence: number;
}

// Values from PaddlePaddle's pinned PP-OCRv6_small_det inference.yml and PaddleX DBPostProcess.
const THRESHOLD = 0.2;
const BOX_THRESHOLD = 0.45;
const UNCLIP_RATIO = 1.4;
const MAX_CANDIDATES = 3_000;
const MIN_SIDE = 3;

export function detectText(
  probabilities: Float32Array, mapWidth: number, mapHeight: number, sourceWidth: number, sourceHeight: number,
): { detections: readonly Detection[]; limitHit: boolean } {
  const binary = new Uint8Array(probabilities.length);
  for (let index = 0; index < binary.length; index += 1) {
    const score = probabilities[index]!;
    if (!Number.isFinite(score)) throw new ModelError('ocr-detection-output-invalid');
    binary[index] = Number(score > THRESHOLD);
  }
  const queue = new Int32Array(binary.length);
  const output: Detection[] = [];
  let candidates = 0;
  let limitHit = false;
  for (let index = 0; index < binary.length; index += 1) {
    if (binary[index] !== 1) continue;
    if (candidates === MAX_CANDIDATES) {
      limitHit = true;
      break;
    }
    candidates += 1;
    const contour = connectedBoundary(binary, queue, index, mapWidth, mapHeight);
    const rectangle = minimumRectangle(contour);
    if (!rectangle) continue;
    const width = rectangle.u1 - rectangle.u0;
    const height = rectangle.v1 - rectangle.v0;
    if (Math.min(width, height) < MIN_SIDE) continue;
    const confidence = scoreRectangle(probabilities, mapWidth, mapHeight, rectangle);
    if (confidence < BOX_THRESHOLD) continue;
    const margin = (width * height * UNCLIP_RATIO) / (2 * (width + height));
    if (Math.min(width, height) + 2 * margin < MIN_SIDE + 2) continue;
    const [a, b, c, d] = rectanglePoints(rectangle, margin + 0.5);
    const scale = ({ x, y }: ImagePoint) => ({
      x: x * sourceWidth / mapWidth,
      y: y * sourceHeight / mapHeight,
    });
    const inSource: QuadPoints = [scale(a), scale(b), scale(c), scale(d)];
    const region = boundedQuad(inSource, sourceWidth, sourceHeight);
    if (region) output.push({ region, confidence });
  }
  return { detections: orderOcrLines(output).flat(), limitHit };
}

function connectedBoundary(
  binary: Uint8Array, queue: Int32Array, start: number, width: number, height: number,
): ImagePoint[] {
  let tail = 1;
  queue[0] = start;
  binary[start] = 2;
  const boundary: ImagePoint[] = [];
  for (let head = 0; head < tail; head += 1) {
    const offset = queue[head]!;
    const x = offset % width;
    const y = Math.floor(offset / width);
    let edge = false;
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        if (dx === 0 && dy === 0) continue;
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || nx >= width || ny < 0 || ny >= height) {
          edge = true;
          continue;
        }
        const candidate = ny * width + nx;
        if (binary[candidate] === 0) edge = true;
        if (binary[candidate] === 1) {
          binary[candidate] = 2;
          queue[tail++] = candidate;
        }
      }
    }
    if (edge) boundary.push({ x: x + 0.5, y: y + 0.5 });
  }
  return boundary;
}

function scoreRectangle(data: Float32Array, width: number, height: number, rectangle: RotatedRect): number {
  const extent = enclosingBox(rectanglePoints(rectangle));
  const c = Math.cos(rectangle.angle);
  const s = Math.sin(rectangle.angle);
  let sum = 0, count = 0;
  for (let y = Math.max(0, extent.y); y < Math.min(height, extent.y + extent.height); y += 1) {
    for (let x = Math.max(0, extent.x); x < Math.min(width, extent.x + extent.width); x += 1) {
      const px = x + 0.5, py = y + 0.5;
      const u = px * c + py * s;
      const v = -px * s + py * c;
      if (u >= rectangle.u0 && u <= rectangle.u1 && v >= rectangle.v0 && v <= rectangle.v1) {
        sum += data[y * width + x]!;
        count += 1;
      }
    }
  }
  return count ? sum / count : 0;
}
