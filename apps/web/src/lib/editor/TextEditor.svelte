<script lang="ts">
  import { useI18n } from '#lib/i18n/index.js';
  import { validateRegion, type TextSpan } from '@veilmetry/privacy-core';
  import type { EditorRegion } from './types';

  interface Props {
    value: string;
    mode: 'original' | 'edit';
    regions: readonly EditorRegion<TextSpan>[];
    masks?: readonly TextSpan[];
    selectedId?: string | undefined;
    selectedSpan?: TextSpan | undefined;
    onInput(value: string): void;
    onSelection(region: TextSpan | undefined): void;
    onActivate(id: string): void;
  }

  const { t } = useI18n();
  let { value, mode, regions, masks = [], selectedId, selectedSpan, onInput, onSelection, onActivate }: Props = $props();
  let editSurface: HTMLElement | undefined = $state();

  const segments = $derived.by(() => {
    const boundaries = new Set([0, value.length]);
    for (const { start, end } of [...regions.map(({ region }) => region), ...masks]) {
      boundaries.add(start);
      boundaries.add(end);
    }
    const offsets = [...boundaries].sort((a, b) => a - b);
    const tabbable = new Set<string>();
    return offsets.slice(0, -1).map((start, index) => {
      const end = offsets[index + 1]!;
      const matched = regions.filter(({ region }) => region.start <= start && end <= region.end);
      const match = matched.find(({ id }) => id === selectedId)
        ?? matched.findLast(({ origin }) => origin === 'override')
        ?? matched[0];
      const first = !!match && !tabbable.has(match.id);
      if (match) tabbable.add(match.id);
      const masked = masks.some((mask) => mask.start <= start && end <= mask.end);
      return { start, end, match, masked, first };
    });
  });

  function publish(start: number, end: number) {
    try {
      const region = validateRegion({ kind: 'text', text: value }, { kind: 'text', start, end });
      onSelection(region.kind === 'text' ? region : undefined);
    } catch {
      onSelection(undefined);
    }
  }

  function captureEditorSelection() {
    if (mode !== 'edit' || !editSurface) return;
    const selection = document.getSelection();
    if (!selection?.rangeCount || selection.isCollapsed) return;
    const range = selection.getRangeAt(0);
    if (!editSurface.contains(range.startContainer) || !editSurface.contains(range.endContainer)) return;

    const prefix = document.createRange();
    prefix.selectNodeContents(editSurface);
    prefix.setEnd(range.startContainer, range.startOffset);
    const start = prefix.toString().length;
    publish(start, start + range.toString().length);
  }

  function activate(event: MouseEvent, id: string) {
    const selection = document.getSelection();
    if (event.detail && selection && !selection.isCollapsed && editSurface?.contains(selection.anchorNode)) return;
    onActivate(id);
  }

  function activateWithKey(event: KeyboardEvent, id: string) {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    onActivate(id);
  }
</script>

<svelte:document onselectionchange={captureEditorSelection} />

{#if mode === 'original'}
  <textarea
    class="document source"
    data-testid="text-input"
    aria-label={t('text.original')}
    placeholder={t('text.placeholder')}
    spellcheck="false"
    autocorrect="off"
    autocomplete="off"
    value={value}
    oninput={(event) => onInput(event.currentTarget.value)}
    onselect={(event) => publish(event.currentTarget.selectionStart, event.currentTarget.selectionEnd)}
  ></textarea>
{:else}
  <div class="document edit" data-testid="text-edit-surface">
    <div class="document-text" bind:this={editSurface}>{#each segments as chunk (chunk.start)}{@const { match, masked } = chunk}{#if match}{@const status = masked ? t('common.outputMasked') : t('common.outputKept')}<span
      class="region"
      class:masked
      class:current={match.id === selectedId}
      role="button"
      tabindex={chunk.first ? 0 : -1}
      title={status}
      aria-pressed={match.id === selectedId}
      aria-label={t('text.regionDescription', { text: value.slice(chunk.start, chunk.end), source: t(match.origin === 'annotation' ? 'common.aiSuggestion' : 'common.manualAdjustment'), status })}
      data-testid="text-region"
      data-region-id={match.id}
      data-mask-state={masked ? 'masked' : 'revealed'}
      onclick={(event) => activate(event, match.id)}
      onkeydown={(event) => activateWithKey(event, match.id)}
    >{value.slice(chunk.start, chunk.end)}</span>{:else}<span class:masked class:selection={selectedSpan && selectedSpan.start <= chunk.start && chunk.end <= selectedSpan.end}>{value.slice(chunk.start, chunk.end)}</span>{/if}{/each}</div>
    {#if !value}<p class="empty">{t('text.empty')}</p>{/if}
  </div>
{/if}

<style>
  .document {
    display: block;
    box-sizing: border-box;
    width: 100%;
    min-height: clamp(13rem, 49svh, 37rem);
    margin: 0;
    padding: clamp(1rem, 4vw, 3.4rem);
    border: 0;
    border-radius: 0;
    background: var(--panel);
    color: var(--text);
    font-family: inherit;
    font-size: 0.97rem;
    line-height: 1.9;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }
  .source { resize: vertical; }
  .source:focus-visible { outline-offset: -2px; }
  .source::placeholder, .empty { color: var(--muted); }
  .empty { margin: 0; }
  .edit { user-select: text; }
  .region {
    border-radius: 2px;
    box-decoration-break: clone;
    text-decoration: underline dashed var(--muted) 1px;
    text-underline-offset: 0.2em;
    cursor: pointer;
  }
  .masked { color: var(--redaction-ink); background: var(--redaction-fill); }
  .region.masked { text-decoration: none; }
  .region:hover:not(.masked), .region.current:not(.masked) { background: var(--accent-soft); }
  .region.current { outline: 2px solid var(--focus); outline-offset: 2px; }
  .region.current:focus-visible { outline-width: 2px; }
  .selection { background: var(--accent-soft); }
  @media (max-width: 39rem) {
    .document { min-height: clamp(12rem, 39svh, 24rem); }
  }
</style>
