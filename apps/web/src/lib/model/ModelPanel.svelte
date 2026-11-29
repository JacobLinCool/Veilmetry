<script lang="ts">
  import { tick } from 'svelte';
  import { Check, ChevronRight, Cpu, Download, Trash2 } from '@lucide/svelte';
  import { MODEL_BYTES, MODEL_ID, MODEL_REVISION, OCR_BYTES } from '@veilmetry/model-lfm';
  import { describeModelProgress, formatModelBytes, type ModelController } from './controller.svelte';

  let { controller, online }: { controller: ModelController; online: boolean } = $props();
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
      <h2 id="model-heading" bind:this={heading} tabindex="-1">AI 模型</h2>
      <p>在這台裝置上分析內容與辨識圖片文字</p>
    </div>
  </div>

  <div class="model-state" data-testid="model-state" data-status={controller.error ? 'error' : controller.state}>
    <div class="model-status" aria-live="polite">
      {#if controller.state === 'checking'}
        <p>正在確認這台裝置能否使用 AI。</p>
      {:else if controller.state === 'unavailable'}
        <p>這台裝置目前無法使用 AI 分析。你仍可手動遮蔽。</p>
      {:else if controller.state === 'idle'}
        <p>{controller.storage?.complete ? '模型已下載，可離線載入。' : !online ? '下載模型需要連線。離線時可繼續手動遮蔽。' : `模型大小 ${formatModelBytes(MODEL_BYTES)}，下載後就能離線分析。`}</p>
      {:else if controller.state === 'ready' && !controller.analyzing}
        <p class="model-ready"><Check size={14} aria-hidden="true" /> 已就緒，可離線分析</p>
      {:else if controller.state === 'clearing'}
        <p>正在移除模型下載</p>
      {/if}
    </div>
    {#if controller.state === 'loading' || controller.analyzing}
      <div class="model-progress" data-testid={controller.analyzing ? 'model-analysis-progress' : undefined} data-phase={controller.phase?.phase}>
        <p>{describeModelProgress(controller.phase)}</p>
        <progress max="100" value={progressValue} aria-label={controller.analyzing ? '隱私分析進度' : '模型準備進度'}></progress>
      </div>
    {/if}
  </div>

  {#if controller.error}<p class="model-error" role="alert">{controller.error}</p>{/if}

  {#if estimatedShortfall > 0 && controller.state === 'idle'}
    <p class="model-error">瀏覽器估計還需要 {formatModelBytes(estimatedShortfall)} 的空間。</p>
  {/if}

  <div class="model-actions">
    {#if controller.state === 'idle' && (online || controller.storage?.complete)}
      <button type="button" class="button button-primary" data-testid="model-load" onclick={() => void controller.prepare()}>
        <Download size={15} aria-hidden="true" />{controller.storage?.complete ? '載入模型' : '下載模型'}
      </button>
    {:else if controller.state === 'loading' || controller.analyzing}
      <button type="button" class="button" data-testid="model-cancel" onclick={() => controller.cancel()}>
        {controller.analyzing ? '取消分析' : controller.phase?.phase === 'download' ? '取消下載' : '取消載入'}
      </button>
    {/if}
    {#if !confirming && (controller.storage?.cachedBytes ?? 0) > 0}
      <button type="button" class="button" bind:this={clearButton} data-testid="model-clear" disabled={!canClear} onclick={openConfirmation}>
        <Trash2 size={14} aria-hidden="true" /> 移除模型下載
      </button>
    {/if}
  </div>

  {#if confirming}
    <div class="cache-confirm" role="group" aria-label="確認移除模型下載">
      <p>下次使用 AI 時，需要重新下載模型。</p>
      <div class="model-actions">
        <button type="button" class="button" bind:this={cancelButton} onclick={dismissConfirmation}>取消</button>
        <button type="button" class="button button-danger" data-testid="model-clear-confirm" disabled={!canClear} onclick={confirmClear}>移除模型</button>
      </div>
    </div>
  {/if}

  <details class="model-details">
    <summary><span class="detail-chevron" aria-hidden="true"><ChevronRight size={14} /></span> 模型與儲存細節</summary>
    <dl class="storage-details">
      <div><dt>隱私分析</dt><dd>{MODEL_ID.split('/')[1]?.replace('-ONNX', '')}</dd></div>
      <div><dt>圖片 OCR</dt><dd>PP-OCRv6 small · {formatModelBytes(OCR_BYTES)}</dd></div>
      <div><dt>裝置支援</dt><dd>{controller.state === 'checking' ? '檢查中' : controller.capability?.supported ? 'WebGPU · FP16' : '僅手動遮蔽'}</dd></div>
      <div><dt>下載大小</dt><dd title={`${MODEL_BYTES.toLocaleString('zh-TW')} 位元組`}>{formatModelBytes(MODEL_BYTES)}</dd></div>
      <div>
        <dt>已下載</dt>
        <dd data-testid="model-cached-size" data-bytes={controller.storage?.cachedBytes} title={controller.storage?.cachedBytes === undefined ? undefined : `${controller.storage.cachedBytes.toLocaleString('zh-TW')} 位元組`}>
          {controller.storage?.cachedBytes === undefined ? '無法取得' : formatModelBytes(controller.storage.cachedBytes)}
        </dd>
      </div>
      <div>
        <dt>網站用量（估計）</dt>
        <dd>
          {controller.storage?.originUsageBytes === undefined ? '無法取得' : formatModelBytes(controller.storage.originUsageBytes)}
          {#if controller.storage?.originUsageBytes !== undefined && controller.storage.originQuotaBytes !== undefined} / {formatModelBytes(controller.storage.originQuotaBytes)}{/if}
        </dd>
      </div>
    </dl>
    {#if controller.capability?.supported === false}<p class="detail-note">{controller.capability.reason}</p>{/if}
    <a href={licenseUrl} target="_blank" rel="noreferrer">查看模型授權</a>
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
