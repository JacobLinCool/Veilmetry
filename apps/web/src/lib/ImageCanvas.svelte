<script lang="ts">
  import type { ImageInput } from '@veilmetry/privacy-core';
  import { drawPixels } from './browser-adapters';

  let { image, label, testId }: { image: ImageInput; label: string; testId?: string } = $props();
  let canvas: HTMLCanvasElement | undefined = $state();

  $effect(() => {
    if (canvas) drawPixels(canvas, image);
  });
</script>

<div role="img" aria-label={label}>
  <canvas bind:this={canvas} width={image.width} height={image.height} aria-hidden="true" data-testid={testId}></canvas>
</div>

<style>
  canvas {
    display: block;
    width: 100%;
    height: auto;
  }
</style>
