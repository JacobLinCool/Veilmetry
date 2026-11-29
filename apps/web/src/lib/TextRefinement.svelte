<script lang="ts">
  import { onDestroy } from 'svelte';
  import { ArrowDownToLine, ChevronRight, Copy, Share2 } from '@lucide/svelte';
  import {
    reviewTextRefinement, verifyRedactedText, type PrivacyAnnotation, type TextInput, type TextMaskPlan,
  } from '@veilmetry/privacy-core';
  import type { LfmAnalysisReport } from '@veilmetry/model-lfm';
  import { canCopyOutput, canShareOutput, copyOutput, downloadOutput, shareOutput, type VerifiedOutput } from '#lib/browser-adapters.ts';
  import { describeModelProgress, type ModelController } from '#lib/model/controller.svelte.ts';
  import { findRefinementRisks } from '#lib/refinement-review.ts';
  import { categoryLabels } from '#lib/workbench.ts';

  let { source, plan, redacted, annotations, model }: {
    source: TextInput;
    plan: TextMaskPlan;
    redacted: TextInput;
    annotations: readonly PrivacyAnnotation[];
    model: ModelController;
  } = $props();

  let working = $state<'refine' | 'review'>();
  let candidate = $state.raw<{ text: TextInput; report: LfmAnalysisReport }>();
  let accepted = $state.raw<VerifiedOutput>();
  let message = $state('');
  let request = 0;

  const findings = $derived(candidate ? findRefinementRisks(source, plan, redacted, annotations, candidate.text, candidate.report.annotations) : []);

  onDestroy(() => {
    request += 1;
    if (working) model.cancel();
  });

  async function start() {
    if (working || model.busy || model.state !== 'ready') return;
    const token = ++request;
    candidate = undefined;
    accepted = undefined;
    message = '';
    working = 'refine';
    try {
      let verified;
      try { verified = verifyRedactedText(source, plan, redacted); }
      catch {
        message = '請檢查同樣的敏感字詞是否還出現在別處，再試一次。';
        return;
      }
      const output = await model.refineRedacted(verified);
      if (token !== request) return;
      const review = reviewTextRefinement(source, plan, verified, output);
      if (!review.accepted) {
        message = review.reason === 'mask-count' ? '潤飾改動了遮蔽符號，請使用原本的遮蔽結果。' : '潤飾結果出現被遮蔽的字詞，請使用原本的遮蔽結果。';
        return;
      }
      working = 'review';
      const report = await model.analyze(output);
      if (token === request) candidate = { text: output, report };
    } catch {
      if (token === request) message = '潤飾未完成，可以重試或使用原本的遮蔽結果。';
    } finally {
      if (token === request) working = undefined;
    }
  }

  function cancel() {
    request += 1;
    model.cancel();
    working = undefined;
    message = '已取消潤飾。';
  }

  function accept() {
    if (!candidate) return;
    const { text } = candidate.text;
    accepted = { kind: 'text', text, file: new File([text], 'veilmetry-refined.txt', { type: 'text/plain;charset=utf-8', lastModified: 0 }) };
  }

  async function deliver(action: 'copy' | 'download' | 'share') {
    if (!accepted) return;
    try {
      if (action === 'copy') await copyOutput(accepted);
      else if (action === 'download') downloadOutput(accepted);
      else if (!await shareOutput(accepted)) return;
      message = '已輸出潤飾版。';
    } catch { message = '輸出失敗，可以改用下載。'; }
  }
</script>

<details class="refinement" data-testid="text-refinement">
  <summary><span class="refinement-chevron" aria-hidden="true"><ChevronRight size={15} /></span> 潤飾文字（選用）</summary>
  <div class="refinement-body">
    {#if !candidate}
      <p class="help-text">確認遮蔽結果後，可用這台裝置上的 AI 產生一份潤飾版。</p>
    {/if}
    <div class="refinement-actions">
      <button type="button" class="button bordered" data-testid="refine-start" disabled={!!working || model.busy || model.state !== 'ready'} onclick={start}>
        {candidate ? '重新潤飾' : '確認並開始潤飾'}
      </button>
      {#if working}<button type="button" class="button" data-testid="refine-cancel" onclick={cancel}>取消</button>{/if}
    </div>
    {#if !working && model.state !== 'ready'}<p class="help-text">先到模型面板下載或載入模型，即可開始潤飾。</p>{/if}
    <p class="help-text" role="status" data-testid="refine-status" data-state={working ?? (candidate ? candidate.report.status : message ? 'notice' : 'idle')}>
      {working === 'review' ? '正在檢查潤飾後的文字。' : working ? describeModelProgress(model.phase, 'refine') : message}
    </p>
    {#if candidate}
      <h2 class="section-title">潤飾後的文字</h2>
      <pre class="refinement-output" data-testid="refined-text">{candidate.text.text}</pre>
      {#if candidate.report.status === 'incomplete'}
        <p class="help-text">AI 複查未完成，請仔細核對潤飾前後的文字。</p>
      {/if}
      {#if findings.length}
        <h3 class="section-title">可能需要再遮蔽</h3>
        <ul class="refinement-findings" data-testid="refine-findings">
          {#each findings as finding}
            <li><strong>{finding.text}</strong> · {finding.categories.map((category) => categoryLabels[category]).join('、')}{finding.introduced ? ' · 潤飾時新增' : ''}</li>
          {/each}
        </ul>
      {:else if candidate.report.status === 'complete'}
        <p class="help-text">這次 AI 複查未發現新的敏感內容。輸出前請再核對一次。</p>
      {/if}
      <div class="refinement-actions">
        {#if accepted}
          {#if canCopyOutput('text')}<button class="button bordered" type="button" onclick={() => deliver('copy')}><Copy size={15} /> 複製潤飾版</button>{/if}
          <button class="button bordered" type="button" data-testid="export-refined" onclick={() => deliver('download')}><ArrowDownToLine size={15} /> 下載潤飾版</button>
          {#if canShareOutput(accepted)}<button class="button bordered" type="button" onclick={() => deliver('share')}><Share2 size={15} /> 分享潤飾版</button>{/if}
        {:else}
          <button class="button bordered" type="button" data-testid="refine-accept" onclick={accept}>確認這份潤飾版</button>
        {/if}
      </div>
    {/if}
  </div>
</details>

<style>
  .refinement { margin-top: .65rem; border-top: 1px solid var(--line); }
  summary { display: flex; align-items: center; gap: .32rem; width: fit-content; min-height: 2.3rem; padding: 0 .42rem; list-style: none; color: var(--muted); font-size: .8rem; font-weight: 660; cursor: pointer; }
  summary::-webkit-details-marker { display: none; }
  summary:hover { color: var(--text); }
  .refinement-chevron { display: flex; }
  .refinement[open] .refinement-chevron { transform: rotate(90deg); }
  .refinement-body { padding: 0 .65rem .55rem; }
  .refinement-actions { display: flex; gap: .38rem; flex-wrap: wrap; margin-top: .5rem; }
  [role='status']:empty { margin: 0; }
  h2, h3 { margin-top: .68rem; }
  .refinement-output { margin: .42rem 0 .58rem; padding: .6rem .7rem; border: 1px solid var(--line); border-radius: var(--radius); color: var(--text); background: var(--panel); font: inherit; line-height: 1.65; white-space: pre-wrap; overflow-wrap: anywhere; }
  .refinement-findings { margin: .4rem 0; padding-left: 1.1rem; color: var(--muted); list-style: disc; overflow-wrap: anywhere; }
  @media (pointer: coarse) { summary { min-height: 42px; } }
</style>
