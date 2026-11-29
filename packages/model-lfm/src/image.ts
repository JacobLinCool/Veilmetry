import { ModelError } from './errors';
import type { ImageInput } from '@veilmetry/privacy-core';

export interface ImageProcessorConfig {
  image_mean: readonly number[];
  image_std: readonly number[];
  merge_size: number;
  patch_size: number;
  rescale_factor: number;
  size: { shortest_edge: number; longest_edge: number };
  temporal_patch_size: number;
}

// The browser uses the official resize/patch layout with a bounded vision-token budget.
const MAX_IMAGE_TOKENS = 512;

export function imageDimensions(width: number, height: number, config: ImageProcessorConfig): [number, number] {
  if (Math.max(width, height) / Math.min(width, height) > 200) {
    throw new ModelError('image-aspect-ratio');
  }
  const factor = config.patch_size * config.merge_size;
  const minPixels = config.size.shortest_edge;
  const maxPixels = Math.min(config.size.longest_edge, MAX_IMAGE_TOKENS * factor ** 2);
  let targetWidth = roundEven(width / factor) * factor;
  let targetHeight = roundEven(height / factor) * factor;
  if (targetWidth * targetHeight > maxPixels) {
    const scale = Math.sqrt(maxPixels / (width * height));
    targetWidth = Math.max(factor, Math.floor(width * scale / factor) * factor);
    targetHeight = Math.max(factor, Math.floor(height * scale / factor) * factor);
  } else if (targetWidth * targetHeight < minPixels) {
    const scale = Math.sqrt(minPixels / (width * height));
    targetWidth = Math.ceil(width * scale / factor) * factor;
    targetHeight = Math.ceil(height * scale / factor) * factor;
  }
  return [targetWidth, targetHeight];
}

function roundEven(value: number): number {
  const whole = Math.floor(value);
  return value - whole === 0.5 ? whole + whole % 2 : Math.round(value);
}

export function preprocessImage(input: ImageInput, config: ImageProcessorConfig) {
  const [width, height] = imageDimensions(input.width, input.height, config);
  // Composite on white so invisible alpha-channel RGB never becomes a model-visible feature.
  const source = new OffscreenCanvas(input.width, input.height);
  const sourceContext = source.getContext('2d');
  const output = new OffscreenCanvas(width, height);
  const context = output.getContext('2d', { willReadFrequently: true, alpha: false });
  if (!sourceContext || !context) throw new ModelError('image-preprocess-failed');
  sourceContext.putImageData(new ImageData(new Uint8ClampedArray(input.rgba), input.width, input.height), 0, 0);
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, height);
  context.imageSmoothingQuality = 'high';
  context.drawImage(source, 0, 0, width, height);
  const resized = context.getImageData(0, 0, width, height);
  return patchify(resized.data, width, height, config);
}

export function patchify(rgba: Uint8ClampedArray, width: number, height: number, config: ImageProcessorConfig) {
  const { patch_size: patch, merge_size: merge, temporal_patch_size: temporal } = config;
  const block = patch * merge;
  const patchDepth = 3 * temporal * patch ** 2;
  const blockRows = height / block;
  const blockColumns = width / block;
  const dims = [blockRows, blockColumns, merge, merge, patchDepth];
  const data = new Float32Array(blockRows * blockColumns * merge ** 2 * patchDepth);
  let offset = 0;
  for (let blockY = 0; blockY < blockRows; blockY += 1) {
    for (let blockX = 0; blockX < blockColumns; blockX += 1) {
      for (let patchY = 0; patchY < merge; patchY += 1) {
        for (let patchX = 0; patchX < merge; patchX += 1) {
          const y = blockY * block + patchY * patch;
          const x = blockX * block + patchX * patch;
          for (let channel = 0; channel < 3; channel += 1) {
            const channelOffset = offset;
            for (let row = 0; row < patch; row += 1) {
              for (let col = 0; col < patch; col += 1) {
                const pixel = rgba[((y + row) * width + x + col) * 4 + channel]!;
                data[offset++] = (pixel * config.rescale_factor - config.image_mean[channel]!) / config.image_std[channel]!;
              }
            }
            for (let frame = 1; frame < temporal; frame += 1) {
              data.copyWithin(offset, channelOffset, channelOffset + patch ** 2);
              offset += patch ** 2;
            }
          }
        }
      }
    }
  }
  return { data, dims };
}
