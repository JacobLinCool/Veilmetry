<script lang="ts">
  import { useI18n } from '#lib/i18n/index.js';
  import { tick } from 'svelte';
  import { Check, ChevronRight, Cpu, Download, Trash2 } from '@lucide/svelte';
  import { MODEL_BYTES, MODEL_ID, MODEL_REVISION, OCR_BYTES } from '@veilmetry/model-lfm';
  import { describeModelFailure, describeModelProgress, type ModelController } from './controller.svelte';

  let { controller, online }: { controller: ModelController; online: boolean } = $props();
  const i18n = useI18n();
  const { t, formatBytes } = i18n;
  let confirming = $state(false);
  let heading = $state<HTMLHeadingElement>();
  let clearButton = $state<HTMLButtonElement>();
  let cancelButton = $state<HTMLButtonElement>();
  const canClear = $derived((controller.storage?.cachedBytes ?? 0) > 0 && !controller.busy && controller.state !== 'checking');
  const licenseUrl = `https://huggingface.co/${MODEL_ID}/resolve/${MODEL_REVISION}/LICENSE`;
  const estimatedShortfall = $derived.by(() => {
    const { cachedBytes, originUsageBytes, originQuotaBytes } = controller.storage ?? {};
    if (cachedBytes === undefined || originUsageBytes === undefined || originQuotaBytes === undefined) return 0;
    const remaining = Math.max(0, MODEL_BYTES - cachedBytes);
    const available = Math.max(0, originQuotaBytes - originUsageBytes);
    return Math.max(0, remaining - available);
  });
  const progressValue = $derived(controller.phase?.total
    ? Math.round((controller.phase.loaded / controller.phase.total) * 100)
    : undefined);

  async function openConfirmation() {
    confirming = true;
    await tick();
    cancelButton?.focus();
  }

  async function dismissConfirmation() {
    confirming = false;
    await tick();
    clearButton?.focus();
  }

  function confirmClear() {
    confirming = false;
    heading?.focus();
    void controller.clear();
  }
</script>

<svelte:window onfocus={() => void controller.refreshStorage()} />

<section class="model-manager" aria-labelledby="model-heading">
  <div class="model-heading">
    <div class="model-icon" aria-hidden="true"><Cpu size={17} /></div>
    <div>
      <h2 id="model-heading" bind:this={heading} tabindex="-1">{t('model.panel.title')}</h2>
      <p>{t('model.panel.subtitle')}</p>
    </div>
  </div>

  <div class="model-state" data-testid="model-state" data-status={controller.error ? 'error' : controller.state}>
    <div class="model-status" aria-live="polite">
      {#if controller.state === 'checking'}
        <p>{t('model.panel.checking')}</p>
      {:else if controller.state === 'unavailable'}
        <p>{t('model.panel.unavailable')}</p>
      {:else if controller.state === 'idle'}
        <p>{controller.storage?.complete ? t('model.panel.cached') : !online ? t('model.panel.offline') : t('model.panel.downloadSizeHint', { size: formatBytes(MODEL_BYTES) })}</p>
      {:else if controller.state === 'ready' && !controller.analyzing}
        <p class="model-ready"><Check size={14} aria-hidden="true" /> {t('model.panel.ready')}</p>
      {:else if controller.state === 'clearing'}
        <p>{t('model.panel.clearing')}</p>
      {/if}
    </div>
    {#if controller.state === 'loading' || controller.analyzing}
      <div class="model-progress" data-testid={controller.analyzing ? 'model-analysis-progress' : undefined} data-phase={controller.phase?.phase}>
        <p>{describeModelProgress(i18n, controller.phase)}</p>
        <progress max="100" value={progressValue} aria-label={controller.analyzing ? t('model.panel.analysisProgress') : t('model.panel.prepareProgress')}></progress>
      </div>
    {/if}
  </div>

  {#if controller.error}<p class="model-error" role="alert">{t('model.error.detail', { operation: t(`model.error.${controller.error.operation}`), reason: describeModelFailure(i18n, controller.error.failure) })}</p>{/if}

  {#if estimatedShortfall > 0 && controller.state === 'idle'}
    <p class="model-error">{t('model.panel.shortfall', { size: formatBytes(estimatedShortfall) })}</p>
  {/if}

  <div class="model-actions">
    {#if controller.state === 'idle' && (online || controller.storage?.complete)}
      <button type="button" class="button button-primary" data-testid="model-load" onclick={() => void controller.prepare()}>
        <Download size={15} aria-hidden="true" />{controller.storage?.complete ? t('model.panel.load') : t('model.panel.download')}
      </button>
    {:else if controller.state === 'loading' || controller.analyzing}
      <button type="button" class="button" data-testid="model-cancel" onclick={() => controller.cancel()}>
        {controller.analyzing ? t('common.cancelAnalysis') : controller.phase?.phase === 'download' ? t('model.panel.cancelDownload') : t('model.panel.cancelLoad')}
      </button>
    {/if}
    {#if !confirming && (controller.storage?.cachedBytes ?? 0) > 0}
      <button type="button" class="button" bind:this={clearButton} data-testid="model-clear" disabled={!canClear} onclick={openConfirmation}>
        <Trash2 size={14} aria-hidden="true" /> {t('model.panel.removeDownloads')}
      </button>
    {/if}
  </div>

  {#if confirming}
    <div class="cache-confirm" role="group" aria-label={t('model.panel.removeConfirmation')}>
      <p>{t('model.panel.removeHelp')}</p>
      <div class="model-actions">
        <button type="button" class="button" bind:this={cancelButton} onclick={dismissConfirmation}>{t('common.cancel')}</button>
        <button type="button" class="button button-danger" data-testid="model-clear-confirm" disabled={!canClear} onclick={confirmClear}>{t('model.panel.remove')}</button>
      </div>
    </div>
  {/if}

  <details class="model-details">
    <summary><span class="detail-chevron" aria-hidden="true"><ChevronRight size={14} /></span> {t('model.panel.details')}</summary>
    <dl class="storage-details">
      <div><dt>{t('model.panel.analysis')}</dt><dd>{MODEL_ID.split('/')[1]?.replace('-ONNX', '')}</dd></div>
      <div><dt>{t('model.panel.ocr')}</dt><dd>PP-OCRv6 small · {formatBytes(OCR_BYTES)}</dd></div>
      <div><dt>{t('model.panel.device')}</dt><dd>{controller.state === 'checking' ? t('model.panel.deviceChecking') : controller.capability?.supported ? 'WebGPU · FP16' : t('model.panel.deviceManual')}</dd></div>
      <div><dt>{t('model.panel.downloadSize')}</dt><dd title={t('model.panel.bytes', { count: MODEL_BYTES })}>{formatBytes(MODEL_BYTES)}</dd></div>
      <div>
        <dt>{t('model.panel.downloaded')}</dt>
        <dd data-testid="model-cached-size" data-bytes={controller.storage?.cachedBytes} title={controller.storage?.cachedBytes === undefined ? undefined : t(controller.storage.cachedBytes === 1 ? 'model.panel.byte' : 'model.panel.bytes', { count: controller.storage.cachedBytes })}>
          {controller.storage?.cachedBytes === undefined ? t('model.panel.unknown') : formatBytes(controller.storage.cachedBytes)}
        </dd>
      </div>
      <div>
        <dt>{t('model.panel.usage')}</dt>
        <dd>
          {controller.storage?.originUsageBytes === undefined ? t('model.panel.unknown') : formatBytes(controller.storage.originUsageBytes)}
          {#if controller.storage?.originUsageBytes !== undefined && controller.storage.originQuotaBytes !== undefined} / {formatBytes(controller.storage.originQuotaBytes)}{/if}
        </dd>
      </div>
    </dl>
    {#if controller.capability?.supported === false}<p class="detail-note">{describeModelFailure(i18n, controller.capability.failure)}</p>{/if}
    <a href={licenseUrl} target="_blank" rel="noreferrer">{t('model.panel.license')}</a>
  </details>
</section>

<style>
  .model-manager { display: grid; gap: 12px; min-width: 0; }
  .model-manager :where(h2, p, dl, dd) { margin: 0; }
  .model-heading { display: flex; gap: 9px; align-items: center; }
  .model-heading h2 { font-size: 13px; font-weight: 660; line-height: 1.3; }
  .model-heading p, .model-status, .model-progress, .model-details, .cache-confirm, .model-error { font-size: .75rem; line-height: 1.5; }
  .model-heading p, .model-status, .model-progress, .storage-details dt, .detail-note, .cache-confirm { color: var(--muted); }
  .model-icon { display: grid; width: 32px; height: 32px; flex: none; place-items: center; border: 1px solid var(--line); border-radius: 6px; color: var(--muted); }
  .model-ready { display: flex; align-items: center; gap: 5px; color: var(--text); font-weight: 620; }
  .model-progress { display: grid; gap: 5px; }
  progress { width: 100%; height: 7px; accent-color: var(--accent); }
  .model-details { border-top: 1px solid var(--line); }
  summary { display: flex; align-items: center; gap: .28rem; width: fit-content; min-height: 2rem; list-style: none; color: var(--muted); cursor: pointer; }
  summary::-webkit-details-marker { display: none; }
  summary:hover { color: var(--text); }
  .detail-chevron { display: flex; }
  .model-details[open] .detail-chevron { transform: rotate(90deg); }
  .storage-details { display: grid; gap: .34rem; padding-block: .2rem .5rem; }
  .detail-note { padding-bottom: .45rem; }
  .model-details a { color: var(--text); text-decoration: underline; text-underline-offset: 2px; }
  .storage-details div { display: flex; justify-content: space-between; gap: 8px; align-items: baseline; }
  dd { text-align: end; color: var(--text); font-variant-numeric: tabular-nums; }
  .model-actions { display: flex; flex-wrap: wrap; gap: 6px; }
  .model-actions:empty { display: none; }
  .model-actions button { display: inline-flex; gap: 6px; align-items: center; }
  .model-error { color: var(--error); }
  .cache-confirm { display: grid; gap: .4rem; padding: .55rem; border: 1px solid var(--line); border-radius: var(--radius); }
  @media (pointer: coarse) {
    .model-actions button, summary { min-height: 42px; }
  }
</style>
