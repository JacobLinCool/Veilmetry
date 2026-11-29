<script lang="ts">
  import { useI18n } from '#lib/i18n/index.js';
  import { Hand, Maximize, Minus, MousePointer2, Plus, SquareDashed } from '@lucide/svelte';
  import { validateRegion, type ImageBox, type ImageInput, type ImageQuad, type ImageRegion } from '@veilmetry/privacy-core';
  import ImageCanvas from '#lib/ImageCanvas.svelte';
  import {
    adjustQuadVertex, clamp, drawBox, imageRegionBounds, moveImageRegion, resizeBox, sameImageRegion,
    type Bounds, type Corner, type MaskState, type Point, type Vertex,
  } from './image-geometry';
  import type { EditorMode, EditorRegion } from './types';

  type ImageEditorRegion = EditorRegion<ImageRegion> & { maskState: MaskState };
  interface Props {
    image: ImageInput;
    mode: EditorMode;
    regions?: readonly ImageEditorRegion[];
    masks?: readonly ImageBox[];
    selectedId?: string | undefined;
    selection?: ImageRegion | undefined;
    onSelect?(id: string | undefined): void;
    onCreate?(region: ImageBox): void;
    onChange?(id: string, region: ImageRegion): void;
    onSelection?(region: ImageBox): void;
  }

  let { image, mode, regions = [], masks = [], selectedId, selection, onSelect, onCreate, onChange, onSelection }: Props = $props();

  type Tool = 'select' | 'draw' | 'pan';
  type Handle = Corner | Vertex;
  interface GestureStart { id: number; start: Point }
  type Gesture =
    | (GestureStart & { kind: 'pan'; origin: Point })
    | (GestureStart & { kind: 'draw'; origin: Point; scale: number })
    | (GestureStart & { kind: 'move'; region: ImageEditorRegion; scale: number })
    | (GestureStart & { kind: 'resize'; region: ImageEditorRegion; handle: Handle; scale: number });
  interface Pinch { gap: number; midpoint: Point; origin: Point; zoom: number }

  const { t, formatNumber } = useI18n();
  const maximumZoom = 8;
  const instructionId = $props.id();
  const instructions: Record<Tool, string> = { draw: 'image.drawHint', select: 'image.selectHint', pan: 'image.panHint' };
  const maskLabels: Record<MaskState, string> = { masked: 'common.outputMasked', partial: 'common.outputPartial', revealed: 'common.outputKept' };
  const corners: readonly Corner[] = ['nw', 'ne', 'sw', 'se'];
  const vertices = [0, 1, 2, 3] as const;

  let viewport: HTMLDivElement | undefined = $state();
  let imageSurface: HTMLDivElement | undefined = $state();
  let size = $state({ width: 0, height: 0 });
  let toolChoice = $state<Tool>();
  let zoom = $state(1);
  let pan = $state<Point>({ x: 0, y: 0 });
  let gesture = $state<Gesture>();
  let draft = $state<ImageRegion>();
  let pinch: Pinch | undefined;
  const touches = new Map<number, Point>();

  const fit = $derived(Math.min(Math.max(1, size.width - 32) / image.width, Math.max(1, size.height - 32) / image.height));
  const editing = $derived(mode === 'edit');
  const tool = $derived(toolChoice ?? (regions.length ? 'select' : 'draw'));
  const maskPath = $derived(masks.map(({ x, y, width, height }) => `M${x} ${y}h${width}v${height}h-${width}Z`).join(''));

  $effect(() => {
    if (!viewport) return;
    const node = viewport;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) size = { width: entry.contentRect.width, height: entry.contentRect.height };
    });
    observer.observe(node);
    node.addEventListener('wheel', wheelZoom, { passive: false });
    return () => {
      observer.disconnect();
      node.removeEventListener('wheel', wheelZoom);
    };
  });

  function imageDimensions() {
    return { width: image.width, height: image.height };
  }

  function constrainPan(position: Point, scale: number): Point {
    const width = image.width * fit * scale;
    const height = image.height * fit * scale;
    const x = Math.max(0, (size.width + width) / 2 - Math.min(width, 56));
    const y = Math.max(0, (size.height + height) / 2 - Math.min(height, 56));
    return { x: clamp(position.x, -x, x), y: clamp(position.y, -y, y) };
  }

  function centered(point: Point): Point {
    const bounds = viewport!.getBoundingClientRect();
    return { x: point.x - bounds.left - bounds.width / 2, y: point.y - bounds.top - bounds.height / 2 };
  }

  function adjustZoom(next: number, anchor: Point = { x: 0, y: 0 }) {
    const adjusted = clamp(next, 1, maximumZoom);
    const ratio = adjusted / zoom;
    pan = constrainPan({ x: anchor.x - (anchor.x - pan.x) * ratio, y: anchor.y - (anchor.y - pan.y) * ratio }, adjusted);
    zoom = adjusted;
  }

  function fitView() {
    zoom = 1;
    pan = { x: 0, y: 0 };
  }

  function wheelZoom(event: WheelEvent) {
    if (!(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    const multiplier = event.deltaY < 0 ? 1.2 : 1 / 1.2;
    adjustZoom(zoom * multiplier, centered({ x: event.clientX, y: event.clientY }));
  }

  function updatePinch() {
    const [first, second] = touches.values();
    if (!first || !second) return;
    const gap = Math.hypot(first.x - second.x, first.y - second.y);
    if (gap < 4) return;
    const midpoint = centered({ x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 });
    pinch ??= { gap, midpoint, origin: pan, zoom };
    const scale = clamp(pinch.zoom * gap / pinch.gap, 1, maximumZoom);
    const ratio = scale / pinch.zoom;
    pan = constrainPan({
      x: midpoint.x - (pinch.midpoint.x - pinch.origin.x) * ratio,
      y: midpoint.y - (pinch.midpoint.y - pinch.origin.y) * ratio,
    }, scale);
    zoom = scale;
  }

  function pointerStart(event: PointerEvent) {
    if (!viewport || !imageSurface || (event.pointerType !== 'touch' && event.button !== 0 && event.button !== 1)) return;
    const start = { x: event.clientX, y: event.clientY };
    const id = event.pointerId;
    if (event.pointerType === 'touch') {
      touches.set(id, start);
      viewport.setPointerCapture(id);
      if (touches.size >= 2) {
        gesture = undefined;
        draft = undefined;
        updatePinch();
        return;
      }
    }
    if (gesture) return;

    const activeTool = editing ? tool : 'pan';
    const bounds = imageSurface.getBoundingClientRect();
    const scale = bounds.width / image.width;
    const origin = { x: (start.x - bounds.left) / scale, y: (start.y - bounds.top) / scale };
    const target = event.target instanceof Element ? event.target : null;
    const targetId = target?.closest<HTMLElement>('[data-box-id]')?.dataset.boxId;
    const region = regions.find((entry) => entry.id === targetId);

    if (activeTool === 'pan' || event.button === 1) {
      gesture = { kind: 'pan', id, start, origin: pan };
    } else if (activeTool === 'draw') {
      if (origin.x < 0 || origin.y < 0 || origin.x >= image.width || origin.y >= image.height) return;
      gesture = { kind: 'draw', id, start, origin, scale };
    } else if (region) {
      const handleData = target?.closest<HTMLElement>('[data-corner], [data-vertex]')?.dataset;
      const handle = handleData?.vertex === undefined ? handleData?.corner as Corner | undefined : Number(handleData.vertex) as Vertex;
      gesture = handle === undefined ? { kind: 'move', id, start, region, scale } : { kind: 'resize', id, start, region, handle, scale };
      onSelect?.(region.id);
    } else {
      onSelect?.(undefined);
    }

    if (gesture) viewport.setPointerCapture(id);
  }

  function pointerUpdate(event: PointerEvent) {
    const point = { x: event.clientX, y: event.clientY };
    if (touches.has(event.pointerId)) {
      touches.set(event.pointerId, point);
      if (touches.size >= 2) {
        updatePinch();
        return;
      }
    }
    if (gesture?.id !== event.pointerId) return;

    const change = { x: point.x - gesture.start.x, y: point.y - gesture.start.y };
    if (gesture.kind === 'pan') {
      pan = constrainPan({ x: gesture.origin.x + change.x, y: gesture.origin.y + change.y }, zoom);
      return;
    }
    const delta = { x: change.x / gesture.scale, y: change.y / gesture.scale };
    switch (gesture.kind) {
      case 'draw':
        draft = Math.abs(change.x) < 3 || Math.abs(change.y) < 3
          ? undefined
          : drawBox(gesture.origin, { x: gesture.origin.x + delta.x, y: gesture.origin.y + delta.y }, imageDimensions());
        break;
      case 'move': draft = moveImageRegion(gesture.region.region, delta, imageDimensions()); break;
      case 'resize': {
        const resized = resizeRegion(gesture.region.region, delta, gesture.handle);
        if (resized) draft = resized;
        break;
      }
    }
  }

  function pointerEnd(event: PointerEvent, cancelled: boolean) {
    if (!cancelled) pointerUpdate(event);
    touches.delete(event.pointerId);
    if (touches.size < 2) pinch = undefined;
    if (gesture?.id !== event.pointerId) return;

    const current = gesture;
    const result = draft;
    gesture = undefined;
    draft = undefined;
    if (cancelled || !result) return;
    if (current.kind === 'draw' && result.kind === 'image') {
      toolChoice = 'select';
      onSelection?.(result);
      onCreate?.(result);
    } else if ((current.kind === 'move' || current.kind === 'resize') && !sameImageRegion(current.region.region, result)) {
      onChange?.(current.region.id, result);
    }
  }

  function resizeRegion(region: ImageRegion, change: Point, handle: Handle): ImageRegion | undefined {
    if (region.kind === 'image') return typeof handle === 'string' ? resizeBox(region, change, handle, imageDimensions()) : undefined;
    if (typeof handle !== 'number') return undefined;
    try {
      const candidate = validateRegion(image, adjustQuadVertex(region, change, handle, imageDimensions()));
      return candidate.kind === 'image-quad' ? candidate : undefined;
    } catch {
      return undefined;
    }
  }

  function keyEdit(event: KeyboardEvent, region: ImageEditorRegion, handle?: Handle) {
    if (tool !== 'select') return;
    const direction: Record<string, Point> = {
      ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 }, ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 },
    };
    const step = direction[event.key];
    if (!step) return;
    event.preventDefault();
    const distance = event.altKey ? 10 : 1;
    const change = { x: step.x * distance, y: step.y * distance };
    const resizeHandle = handle ?? (event.shiftKey ? (region.region.kind === 'image-quad' ? 2 : 'se') : undefined);
    const changed = resizeHandle === undefined ? moveImageRegion(region.region, change, imageDimensions()) : resizeRegion(region.region, change, resizeHandle);
    if (changed && !sameImageRegion(region.region, changed)) onChange?.(region.id, changed);
  }

  function displayedRegion(region: ImageEditorRegion): ImageRegion {
    if (draft && (gesture?.kind === 'move' || gesture?.kind === 'resize') && gesture.region.id === region.id) return draft;
    return region.region;
  }

  function position(box: Bounds): string {
    return `left:${100 * box.x / image.width}%;top:${100 * box.y / image.height}%;width:${100 * box.width / image.width}%;height:${100 * box.height / image.height}%`;
  }

  function clipQuad(quad: ImageQuad, bounds: Bounds): string {
    return `polygon(${quad.points.map(({ x, y }) => `${100 * (x - bounds.x) / bounds.width}% ${100 * (y - bounds.y) / bounds.height}%`).join(',')})`;
  }
</script>

{#snippet quadOutline(quad: ImageQuad, bounds: Bounds)}
  {@const points = quad.points.map(({ x, y }) => `${x - bounds.x},${y - bounds.y}`).join(' ')}
  <svg class="quad-outline" viewBox={`0 0 ${bounds.width} ${bounds.height}`} preserveAspectRatio="none" aria-hidden="true">
    <polygon class="quad-contrast" {points} vector-effect="non-scaling-stroke" />
    <polygon class="quad-edge" {points} vector-effect="non-scaling-stroke" />
  </svg>
{/snippet}

<div class="image-editor">
  <div class="image-controls" aria-label={t('image.tools')} role="group">
    {#if editing}
      <div class="tool-group" aria-label={t('image.regionTools')} role="group">
        <button type="button" class:active={tool === 'select'} aria-pressed={tool === 'select'} data-testid="image-tool-select" title={t('image.select')} onclick={() => (toolChoice = 'select')} aria-label={t('image.select')}><MousePointer2 size={15} /></button>
        <button type="button" class:active={tool === 'draw'} aria-pressed={tool === 'draw'} data-testid="image-tool-draw" title={t('image.draw')} onclick={() => (toolChoice = 'draw')}><SquareDashed size={15} /><span>{t('image.add')}</span></button>
        <button type="button" class:active={tool === 'pan'} aria-pressed={tool === 'pan'} data-testid="image-tool-pan" title={t('image.pan')} onclick={() => (toolChoice = 'pan')} aria-label={t('image.pan')}><Hand size={15} /></button>
      </div>
    {/if}
    <div class="tool-group zoom-controls" aria-label={t('image.zoomControls')} role="group">
      <button type="button" disabled={zoom <= 1} data-testid="image-zoom-out" title={t('image.zoomOut')} aria-label={t('image.zoomOut')} onclick={() => adjustZoom(zoom / 1.25)}><Minus size={15} /></button>
      <output aria-label={t('image.zoom')} data-testid="image-zoom-level">{formatNumber(zoom, { style: 'percent', maximumFractionDigits: 0 })}</output>
      <button type="button" disabled={zoom >= maximumZoom} data-testid="image-zoom-in" title={t('image.zoomIn')} aria-label={t('image.zoomIn')} onclick={() => adjustZoom(zoom * 1.25)}><Plus size={15} /></button>
      <button type="button" data-testid="image-zoom-fit" title={t('image.zoomFit')} aria-label={t('image.zoomFit')} onclick={fitView}><Maximize size={15} /></button>
    </div>
  </div>
  {#if editing}<p class="tool-hint" id={instructionId} aria-live="polite">{t(instructions[tool])}</p>{/if}

  <div
    class="viewport"
    class:drawing={editing && tool === 'draw'}
    class:panning={!editing || tool === 'pan'}
    class:dragging={gesture?.kind === 'pan'}
    bind:this={viewport}
    role="region"
    aria-label={mode === 'preview' ? t('image.redactedView') : t('image.editor')}
    aria-describedby={editing ? instructionId : undefined}
    data-testid="image-viewport"
    onpointerdown={pointerStart}
    onpointermove={pointerUpdate}
    onpointerup={(event) => pointerEnd(event, false)}
    onpointercancel={(event) => pointerEnd(event, true)}
    onlostpointercapture={(event) => pointerEnd(event, true)}
  >
    <div
      class="image-surface"
      bind:this={imageSurface}
      data-testid={mode === 'preview' ? 'preview-image-surface' : 'source-image-surface'}
      style:width={`${image.width * fit * zoom}px`}
      style:left={`calc(50% + ${pan.x}px)`}
      style:top={`calc(50% + ${pan.y}px)`}
    >
      <ImageCanvas {image} label={mode === 'preview' ? t('image.preview') : t('image.original')} {...(mode === 'preview' ? { testId: 'preview-image' } : {})} />
      {#if editing}
        {#if maskPath}
          <svg class="mask-overlay" viewBox={`0 0 ${image.width} ${image.height}`} preserveAspectRatio="none" aria-hidden="true">
            <path d={maskPath} shape-rendering="crispEdges" />
          </svg>
        {/if}
        {#each regions as region (region.id)}
          {@const area = displayedRegion(region)}
          {@const box = imageRegionBounds(area)}
          {@const label = t(area.kind === 'image-quad' ? 'image.quadLabel' : 'image.regionLabel', { region: region.label, status: t(maskLabels[region.maskState]) })}
          <div
            class="box"
            class:quad={area.kind === 'image-quad'}
            class:protected={region.maskState === 'masked'}
            class:partial={region.maskState === 'partial'}
            class:current={region.id === selectedId}
            style={position(box)}
          >
            {#if area.kind === 'image-quad'}{@render quadOutline(area, box)}{/if}
            <button
              type="button"
              class="box-target"
              data-testid="image-region"
              data-box-id={region.id}
              data-region-kind={area.kind}
              data-points={area.kind === 'image-quad' ? JSON.stringify(area.points) : undefined}
              data-x={box.x}
              data-y={box.y}
              data-width={box.width}
              data-height={box.height}
              data-mask-state={region.maskState}
              style:clip-path={area.kind === 'image-quad' ? clipQuad(area, box) : undefined}
              tabindex={tool === 'select' ? 0 : -1}
              aria-label={t('image.regionSource', { label, source: t(region.origin === 'annotation' ? 'common.aiSuggestion' : 'common.manualAdjustment') })}
              aria-pressed={region.id === selectedId}
              title={label}
              onclick={() => { if (tool === 'select') onSelect?.(region.id); }}
              onkeydown={(event) => keyEdit(event, region)}
            ></button>
            <span class="box-label" aria-hidden="true">{label}</span>
            {#if region.id === selectedId && tool === 'select'}
              {#if area.kind === 'image-quad'}
                {#each vertices as vertex (vertex)}
                  {@const point = area.points[vertex]}
                  <button type="button" class="handle vertex" data-testid="image-quad-handle" data-vertex={vertex} data-box-id={region.id}
                    style:left={`${100 * (point.x - box.x) / box.width}%`} style:top={`${100 * (point.y - box.y) / box.height}%`}
                    aria-label={t('image.vertex', { count: vertex + 1 })} title={t('image.vertex', { count: vertex + 1 })} onkeydown={(event) => keyEdit(event, region, vertex)}></button>
                {/each}
              {:else}
                {#each corners as corner (corner)}
                  <button type="button" class={`handle ${corner}`} data-testid="image-box-handle" data-corner={corner} data-box-id={region.id} aria-label={t('image.resize', { corner: t(`image.corner.${corner}`) })} title={t('image.resize', { corner: t(`image.corner.${corner}`) })} onkeydown={(event) => keyEdit(event, region, corner)}></button>
                {/each}
              {/if}
            {/if}
          </div>
        {/each}
        {#if gesture?.kind === 'draw' && draft?.kind === 'image'}
          <div class="draft box" style={position(draft)}></div>
        {:else if selection && !selectedId}
          {@const bounds = imageRegionBounds(selection)}
          <div class="draft box" class:quad={selection.kind === 'image-quad'} style={position(bounds)}>
            {#if selection.kind === 'image-quad'}{@render quadOutline(selection, bounds)}{/if}
          </div>
        {/if}
      {/if}
    </div>
  </div>
</div>

<style>
  .image-editor { min-width: 0; border: 1px solid var(--line); border-radius: var(--radius); background: var(--panel); }
  .image-controls, .tool-group { display: flex; align-items: center; gap: 3px; }
  .image-controls { justify-content: space-between; flex-wrap: wrap; min-height: 41px; gap: 6px; padding: 5px 7px; border-bottom: 1px solid var(--line); }
  .zoom-controls { margin-inline-start: auto; }
  .tool-group button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 30px;
    min-height: 30px;
    gap: 6px;
    padding: 3px 6px;
    border: 1px solid transparent;
    border-radius: 4px;
    color: var(--muted);
    font-size: 0.75rem;
    font-weight: 620;
  }
  .tool-group button:enabled:hover { background: var(--bg); color: var(--text); }
  .tool-group button.active { background: var(--accent-soft); color: var(--accent-ink); }
  .tool-group button:disabled { opacity: 0.45; }
  .tool-hint { margin: 0; padding: 5px 12px; border-bottom: 1px solid var(--line); background: var(--elevated); color: var(--muted); font-size: 0.74rem; }
  output { min-width: 42px; color: var(--text); font-size: 0.75rem; font-variant-numeric: tabular-nums; text-align: center; }
  .viewport {
    position: relative;
    height: clamp(17rem, 62vh, 43rem);
    overflow: hidden;
    background: var(--canvas);
    touch-action: none;
    user-select: none;
  }
  .viewport.drawing { cursor: crosshair; }
  .viewport.panning { cursor: grab; }
  .viewport.dragging { cursor: grabbing; }
  .image-surface { position: absolute; transform: translate(-50%, -50%); outline: 1px solid var(--line); }
  .mask-overlay, .quad-outline { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
  .mask-overlay { fill: color-mix(in srgb, var(--text) 29%, transparent); }
  .box {
    position: absolute;
    z-index: 1;
    border: 2px dashed var(--muted);
    outline: 1px solid color-mix(in srgb, var(--panel) 85%, transparent);
    pointer-events: none;
  }
  .box.protected { border-style: solid; }
  .box.partial { border-style: dotted; }
  .box.current { z-index: 2; border-color: var(--focus); }
  .box.quad { border: 0; outline: none; }
  .quad-outline { overflow: visible; fill: none; }
  .quad-contrast { stroke: color-mix(in srgb, var(--panel) 85%, transparent); stroke-width: 3.5; }
  .quad-edge { stroke: var(--muted); stroke-width: 2; stroke-dasharray: 4 4; }
  .quad.protected .quad-edge { stroke-dasharray: none; }
  .quad.partial .quad-edge, .quad.draft .quad-edge { stroke-dasharray: 1 3; stroke-linecap: round; }
  .quad.current .quad-edge, .quad.draft .quad-edge, .quad:focus-within .quad-edge { stroke: var(--focus); }
  .box-label {
    position: absolute;
    inset: auto auto 100% -2px;
    display: none;
    max-width: min(14rem, 45vw);
    overflow: hidden;
    padding: 2px 5px;
    border: 1px solid var(--line-strong);
    border-radius: 3px 3px 0 0;
    background: var(--panel);
    color: var(--text);
    font-size: 0.69rem;
    font-weight: 620;
    line-height: 1.45;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .box.current .box-label, .box:focus-within .box-label, .box:hover .box-label { display: block; }
  .box.current .box-label { border-color: var(--focus); }
  .box-target { position: absolute; inset: -2px; width: calc(100% + 4px); height: calc(100% + 4px); min-width: 0; min-height: 0; padding: 0; cursor: move; pointer-events: auto; }
  .box-target:hover { background: color-mix(in srgb, var(--panel) 9%, transparent); }
  .quad .box-target { inset: 0; width: 100%; height: 100%; }
  .drawing .box-target, .panning .box-target, .panning .handle { pointer-events: none; }
  .handle {
    position: absolute;
    display: grid;
    place-items: center;
    width: 25px;
    height: 25px;
    padding: 0;
    transform: translate(-50%, -50%);
    pointer-events: auto;
  }
  .handle::before { width: 9px; height: 9px; border: 1px solid var(--accent); border-radius: 1px; background: var(--panel); content: ''; }
  .nw { left: 0; top: 0; cursor: nwse-resize; }
  .ne { left: 100%; top: 0; cursor: nesw-resize; }
  .sw { left: 0; top: 100%; cursor: nesw-resize; }
  .se { left: 100%; top: 100%; cursor: nwse-resize; }
  .vertex { cursor: move; }
  .draft { border-style: dotted; border-color: var(--focus); }
  @media (pointer: coarse) {
    .tool-group button { min-width: 40px; min-height: 40px; }
    .handle { width: 32px; height: 32px; }
  }
</style>
