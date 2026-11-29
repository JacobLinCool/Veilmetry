import { verify, type ImageInput, type InputAdapter, type MaskPlan, type PrivacyInput, type TextInput } from '@veilmetry/privacy-core';
import { IMAGE_ACCEPT, validateImageFile } from './platform/image-files';

const maxImagePixels = 12_000_000;
const clipboardImageTypes = IMAGE_ACCEPT.split(',');
export { IMAGE_ACCEPT };

export const textAdapter = {
  adapt(text: string): TextInput {
    return { kind: 'text', text };
  },
} satisfies InputAdapter<string, TextInput>;

export const imageAdapter = {
  async adapt(file: File): Promise<ImageInput> {
    validateImageFile(file);
    let bitmap: ImageBitmap;
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch (cause) {
      const message = file.type === 'image/jpeg'
        ? '瀏覽器無法解碼這張 JPEG。請用裝置的照片工具重新匯出為 JPEG 或 PNG，再匯入。'
        : '瀏覽器無法解碼這張圖片。請重新匯入可開啟的 PNG、JPEG 或 WebP。';
      throw new Error(message, { cause });
    }
    try {
      const { width, height } = bitmap;
      if (!width || !height || width * height > maxImagePixels) {
        throw new Error('圖片像素上限為 1,200 萬，請先縮小圖片。');
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvasContext(canvas);
      context.drawImage(bitmap, 0, 0);
      return { kind: 'image', width, height, rgba: context.getImageData(0, 0, width, height).data };
    } finally {
      bitmap.close();
    }
  },
} satisfies InputAdapter<File, ImageInput>;

export function filesFromClipboard(event: ClipboardEvent): File[] {
  return Array.from(event.clipboardData?.files ?? []).filter((file) => file.type.startsWith('image/'));
}

export async function readClipboardImages(): Promise<File[]> {
  if (!navigator.clipboard?.read) throw new Error('可使用系統貼上指令匯入剪貼簿圖片。');
  const clipboard = await navigator.clipboard.read().catch(() => {
    throw new Error('無法讀取剪貼簿。請允許讀取權限，或使用系統貼上指令。');
  });
  const files: File[] = [];
  for (const item of clipboard) {
    const type = clipboardImageTypes.find((format) => item.types.includes(format));
    if (!type) continue;
    const blob = await item.getType(type);
    files.push(new File([blob], `剪貼簿圖片 ${files.length + 1}.${type.split('/')[1]}`, { type }));
  }
  if (!files.length) throw new Error('剪貼簿中沒有可匯入的圖片。');
  return files;
}

function canvasContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const context = canvas.getContext('2d');
  if (!context) throw new Error('瀏覽器無法建立圖片畫布。');
  return context;
}

export function drawPixels(canvas: HTMLCanvasElement, image: ImageInput): void {
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvasContext(canvas);
  const pixels = context.createImageData(image.width, image.height);
  pixels.data.set(image.rgba);
  context.putImageData(pixels, 0, 0);
}

export async function encodePng(image: ImageInput): Promise<Blob> {
  const canvas = document.createElement('canvas');
  drawPixels(canvas, image);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('無法產生 PNG 檔案。'));
    }, 'image/png');
  });
}

export function downloadLocal(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export type VerifiedOutput =
  | { kind: 'text'; text: string; file: File }
  | { kind: 'image'; file: File };

export async function createVerifiedOutput(input: PrivacyInput, plan: MaskPlan, output: PrivacyInput): Promise<VerifiedOutput> {
  if (!verify(input, plan, output)) throw new Error('遮蔽結果未通過驗證。');
  if (output.kind === 'text') {
    return {
      kind: 'text', text: output.text,
      file: new File([output.text], 'veilmetry-redacted.txt', { type: 'text/plain;charset=utf-8', lastModified: 0 }),
    };
  }
  const png = await encodePng(output);
  return { kind: 'image', file: new File([png], 'veilmetry-redacted.png', { type: 'image/png', lastModified: 0 }) };
}

export function canCopyOutput(kind: VerifiedOutput['kind']): boolean {
  return kind === 'text'
    ? typeof navigator.clipboard?.writeText === 'function'
    : typeof navigator.clipboard?.write === 'function' && typeof ClipboardItem === 'function' &&
      (ClipboardItem.supports?.('image/png') ?? true);
}

export async function copyOutput(output: VerifiedOutput): Promise<void> {
  if (!canCopyOutput(output.kind)) throw new Error('此瀏覽器不支援複製此格式。');
  if (output.kind === 'text') {
    await navigator.clipboard.writeText(output.text);
    return;
  }
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': output.file })]);
}

function shareData(output: VerifiedOutput): ShareData {
  return output.kind === 'text' ? { text: output.text } : { files: [output.file] };
}

export function canShareOutput(output: VerifiedOutput): boolean {
  if (typeof navigator.share !== 'function') return false;
  if (typeof navigator.canShare === 'function') return navigator.canShare(shareData(output));
  return output.kind === 'text';
}

export async function shareOutput(output: VerifiedOutput): Promise<boolean> {
  if (!canShareOutput(output)) throw new Error('此瀏覽器不支援分享此格式。');
  try {
    await navigator.share(shareData(output));
    return true;
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return false;
    throw error;
  }
}

export function downloadOutput(output: VerifiedOutput): void {
  downloadLocal(output.file, output.file.name);
}
