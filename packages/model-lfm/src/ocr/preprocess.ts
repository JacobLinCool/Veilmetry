import type { ImageInput } from '@veilmetry/privacy-core';
import { squareProjection, type CropGeometry } from './geometry';

const RECOGNITION_HEIGHT = 48;
const DETECTION_MAX_SIDE = 1_280;

function alphaChannel(rgba: Uint8ClampedArray, offset: number, channel: number): number {
  const alpha = rgba[offset + 3]! / 255;
  return 255 + (rgba[offset + channel]! - 255) * alpha;
}

function sample(image: ImageInput, x: number, y: number, consume: (channel: number, value: number) => void): void {
  const px = Math.min(image.width - 1, Math.max(0, x - 0.5));
  const py = Math.min(image.height - 1, Math.max(0, y - 0.5));
  const x0 = Math.floor(px), y0 = Math.floor(py);
  const x1 = Math.min(image.width - 1, x0 + 1), y1 = Math.min(image.height - 1, y0 + 1);
  const dx = px - x0, dy = py - y0;
  const offsets = [y0 * image.width + x0, y0 * image.width + x1, y1 * image.width + x0, y1 * image.width + x1];
  for (let channel = 0; channel < 3; channel += 1) {
    const bgr = 2 - channel;
    const upper = alphaChannel(image.rgba, offsets[0]! * 4, bgr) * (1 - dx) + alphaChannel(image.rgba, offsets[1]! * 4, bgr) * dx;
    const lower = alphaChannel(image.rgba, offsets[2]! * 4, bgr) * (1 - dx) + alphaChannel(image.rgba, offsets[3]! * 4, bgr) * dx;
    consume(channel, Math.round(upper * (1 - dy) + lower * dy));
  }
}

export function detectionInput(image: ImageInput): { data: Float32Array; width: number; height: number } {
  // PaddleX uses 32-pixel alignment. The browser's 1280-pixel cap retains smaller tilted text.
  const ratio = Math.min(1, DETECTION_MAX_SIDE / Math.max(image.width, image.height));
  const aligned = (length: number) => Math.max(32, roundEven(Math.floor(length * ratio) / 32) * 32);
  const width = aligned(image.width), height = aligned(image.height);
  const plane = width * height;
  const data = new Float32Array(plane * 3);
  const mean = [0.485, 0.456, 0.406];
  const std = [0.229, 0.224, 0.225];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      sample(image, (x + 0.5) * image.width / width, (y + 0.5) * image.height / height, (channel, value) => {
        data[channel * plane + y * width + x] = (value / 255 - mean[channel]!) / std[channel]!;
      });
    }
  }
  return { data, width, height };
}

function roundEven(value: number): number {
  const floor = Math.floor(value);
  return value - floor === 0.5 ? floor + floor % 2 : Math.round(value);
}

export function recognitionInput(image: ImageInput, crop: CropGeometry): {
  data: Float32Array; width: number; height: number; contentWidth: number; columns: readonly number[];
} {
  const height = RECOGNITION_HEIGHT;
  const exact = height * crop.width / crop.height;
  const width = Math.min(3_200, Math.max(320, Math.floor(exact)));
  const contentWidth = Math.min(width, Math.ceil(exact));
  const plane = width * height;
  const data = new Float32Array(plane * 3);
  const tones = new Float32Array(contentWidth * height);
  const project = squareProjection(crop.points);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < contentWidth; x += 1) {
      const point = project((x + 0.5) / contentWidth, (y + 0.5) / height);
      sample(image, point.x, point.y, (channel, value) => {
        data[channel * plane + y * width + x] = value / 127.5 - 1;
        tones[y * contentWidth + x]! += value * [0.114, 0.587, 0.299][channel]!;
      });
    }
  }
  const columns = contrastColumns(tones, contentWidth, height);
  return { data, width, height, contentWidth, columns };
}

function contrastColumns(tones: Float32Array, width: number, height: number): number[] {
  const row = Math.max(2, Math.floor(height / 8));
  const boundary = [...tones.slice(0, row * width), ...tones.slice((height - row) * width)].sort((a, b) => a - b);
  const background = boundary[Math.floor(boundary.length / 2)] ?? 0;
  const columns = new Array<number>(width).fill(0);
  for (let x = 0; x < width; x += 1) {
    let contrast = 0;
    for (let y = row; y < height - row; y += 1) {
      if (Math.abs(tones[y * width + x]! - background) > 36) contrast += 1;
    }
    columns[x] = contrast / (height - 2 * row);
  }
  return columns;
}
