import { describe, expect, it } from 'vitest';
import { localize } from '../i18n';
import { workspaceTitle } from '../workbench';
import { workspaceItemsFromShare } from './share-target';

describe('inbound sharing', () => {
  it('keeps distinct files in order and retains original note and URL as text', () => {
    const form = new FormData();
    form.append('images', new File(['bytes'], 'first.png', { type: 'image/png' }));
    form.append('images', new File(['bytes'], 'second.jpg', { type: 'image/jpeg' }));
    form.set('title', '有圖片的筆記');
    form.set('text', '  這是一段文字。 ');
    form.set('url', 'https://example.org/');
    const items = workspaceItemsFromShare(form, 100);

    expect(items.map(({ title, updatedAt, kind }) => ({ title, updatedAt, kind }))).toEqual([
      { title: 'first.png', updatedAt: 100, kind: 'image' },
      { title: 'second.jpg', updatedAt: 99, kind: 'image' },
      { title: '有圖片的筆記', updatedAt: 98, kind: 'text' },
    ]);
    expect(items[2]).toMatchObject({ text: '  這是一段文字。 \nhttps://example.org/', annotations: [], overrides: [] });
    expect(new Set(items.map(({ id }) => id)).size).toBe(items.length);
    expect(items.every(({ revision }) => typeof revision === 'string' && revision.length > 0)).toBe(true);
  });

  it('avoids duplicating a link already shared in text and accepts a title as content', () => {
    const form = new FormData();
    form.set('text', '請看 https://example.org/');
    form.set('url', 'https://example.org/');
    expect(workspaceItemsFromShare(form)[0]).toMatchObject({ text: '請看 https://example.org/' });
    form.delete('text');
    form.delete('url');
    form.set('title', '只有標題的分享');
    expect(workspaceItemsFromShare(form)[0]).toMatchObject({ text: '只有標題的分享' });
  });

  it('localizes generated shared titles and preserves an explicitly shared title', () => {
    const form = new FormData();
    form.set('text', 'Share this note.');
    let locale = 'zh-hant';
    const i18n = localize(() => locale);
    const [generated] = workspaceItemsFromShare(form);
    expect(workspaceTitle(i18n, generated!)).toBe('分享的文字');

    form.set('title', '分享的文字');
    const [named] = workspaceItemsFromShare(form);
    locale = 'en';
    expect(workspaceTitle(i18n, generated!)).toBe('Shared text');
    expect(workspaceTitle(i18n, named!)).toBe('分享的文字');
  });

  it('rejects invalid files and an empty share before any storage', () => {
    const form = new FormData();
    expect(() => workspaceItemsFromShare(form)).toThrow(/no importable/);
    form.set('images', new File(['bytes'], 'clip.gif', { type: 'image/gif' }));
    expect(() => workspaceItemsFromShare(form)).toThrow(/image-type/);
    form.set('images', new File([], 'photo.png', { type: 'image/png' }));
    expect(() => workspaceItemsFromShare(form)).toThrow(/image-empty/);
  });
});
