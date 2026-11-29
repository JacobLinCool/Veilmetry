import { maxImageBytes, validateImageFile } from './image-files';
import { stageWorkspaceShare, type StoredWorkspaceItem } from './workspace';

const maxFiles = 16;
const maxSharedText = 1_000_000;
const maxPayloadBytes = maxImageBytes * 4;

async function readShareForm(request: Request): Promise<FormData> {
  const contentType = request.headers.get('Content-Type');
  if (!contentType?.toLowerCase().startsWith('multipart/form-data;') || !request.body) {
    throw new Error('分享內容必須是 multipart/form-data。');
  }
  const length = Number(request.headers.get('Content-Length'));
  if (length > maxPayloadBytes) throw new Error('分享的檔案總大小超過限制。');

  let bytes = 0;
  const bounded = request.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      bytes += chunk.byteLength;
      if (bytes > maxPayloadBytes) throw new Error('分享的檔案總大小超過限制。');
      controller.enqueue(chunk);
    },
  }));
  return new Response(bounded, { headers: { 'Content-Type': contentType } }).formData();
}

function textField(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === 'string' && value.trim() ? value : '';
}

export function workspaceItemsFromShare(form: FormData, now = Date.now()): StoredWorkspaceItem[] {
  const images = form.getAll('images');
  if (images.length > maxFiles) throw new Error('一次可分享 16 張圖片。');
  const items = images.map((file, index): StoredWorkspaceItem => {
    if (typeof file === 'string') throw new Error('無法讀取分享的圖片。');
    validateImageFile(file);
    return {
      id: crypto.randomUUID(), revision: crypto.randomUUID(), title: file.name || '分享的圖片', updatedAt: now - index,
      kind: 'image', file, analysis: { status: 'not-run' }, annotations: [], overrides: [],
    };
  });

  const title = textField(form, 'title');
  const text = textField(form, 'text');
  const url = textField(form, 'url');
  const content = [text, url && !text.includes(url) ? url : ''].filter(Boolean).join('\n') || title;
  if (content.length > maxSharedText) throw new Error('分享的文字長度超過限制。');
  if (content) {
    items.push({
      id: crypto.randomUUID(), revision: crypto.randomUUID(), title: title.trim().slice(0, 120) || '分享的文字', updatedAt: now - items.length,
      kind: 'text', text: content, analysis: { status: 'not-run' }, annotations: [], overrides: [],
    });
  }
  if (!items.length) throw new Error('分享內容中沒有可匯入的圖片或文字。');
  return items;
}

export async function receiveShare(request: Request, shell: URL, canStage = () => true): Promise<Response> {
  try {
    const form = await readShareForm(request);
    const token = await stageWorkspaceShare(workspaceItemsFromShare(form), canStage);
    shell.searchParams.set('share', 'received');
    shell.hash = `share=${token}`;
  } catch {
    shell.searchParams.set('share', 'error');
  }
  return Response.redirect(shell, 303);
}
