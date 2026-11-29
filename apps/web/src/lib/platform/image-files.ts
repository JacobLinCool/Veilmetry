const supportedRasterTypes = new Set(['image/png', 'image/jpeg', 'image/webp']);

export const IMAGE_ACCEPT = [...supportedRasterTypes].join(',');
export const maxImageBytes = 32_000_000;

export function validateImageFile(file: File): void {
  if (!supportedRasterTypes.has(file.type)) throw new Error('請選擇 PNG、JPEG 或 WebP 圖片。');
  if (!file.size) throw new Error('無法讀取空白的圖片檔案。');
  if (file.size > maxImageBytes) throw new Error('檔案大小上限為 32 MB。');
}
