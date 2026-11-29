import { PlatformError } from './errors';

const supportedRasterTypes = new Set(['image/png', 'image/jpeg', 'image/webp']);

export const IMAGE_ACCEPT = [...supportedRasterTypes].join(',');
export const maxImageBytes = 32_000_000;

export function validateImageFile(file: File): void {
  if (!supportedRasterTypes.has(file.type)) throw new PlatformError('image-type');
  if (!file.size) throw new PlatformError('image-empty');
  if (file.size > maxImageBytes) throw new PlatformError('image-byte-limit', { limit: { kind: 'bytes', value: maxImageBytes } });
}
