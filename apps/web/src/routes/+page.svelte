<script lang="ts">
  import { onMount, tick } from 'svelte';
  import type { LfmAnalysisReport } from '@veilmetry/model-lfm';
  import {
    ArrowDownToLine, ArrowRight, Check, ChevronDown, ChevronLeft, Clipboard, Copy, Cpu, Eye, FileText, Image as ImageIcon,
    ListFilter, Menu, Moon, PanelLeftClose, PanelLeftOpen, Pencil, Plus, Redo2,
    RotateCcw, ScanLine, Settings, Share2, Sun, Trash2, Undo2, X,
  } from '@lucide/svelte';
  import {
    createMaskPlan, DEFAULT_PRIVACY_POLICY, PRIVACY_CATEGORIES, sanitize, validatePolicy, validateRegion,
    type DisclosureLevel, type ImageBox, type ImageInput, type ImageRegion, type OverrideMode, type PrivacyCategory,
    type PrivacyInput, type PrivacyPolicy, type Region, type TextMaskPlan, type TextSpan,
  } from '@veilmetry/privacy-core';
  import { annotationsForPlan, annotationLabels, buildReviewRegions, sameRegion, setReviewOverride, type ReviewRegion } from '#lib/review.ts';
  import {
    IMAGE_ACCEPT, canCopyOutput, canShareOutput, copyOutput, createVerifiedOutput, downloadOutput,
    filesFromClipboard, imageAdapter, readClipboardImages, shareOutput, textAdapter, type VerifiedOutput,
  } from '#lib/browser-adapters.ts';
  import ImageEditor from '#lib/editor/ImageEditor.svelte';
  import TextEditor from '#lib/editor/TextEditor.svelte';
  import type { EditorMode } from '#lib/editor/types.ts';
  import ModelPanel from '#lib/model/ModelPanel.svelte';
  import { ModelController, describeModelProgress } from '#lib/model/controller.svelte.ts';
  import PolicyControls from '#lib/PolicyControls.svelte';
  import TextRefinement from '#lib/TextRefinement.svelte';
  import { watchWaitingUpdate } from '#lib/platform/pwa-state.ts';
  import { clearShareArrival, getShareArrival, watchInstallation, type InstallStatus } from '#lib/platform/install.ts';
  import { validateImageFile } from '#lib/platform/image-files.ts';
  import { clearOfflineResources } from '#lib/platform/offline-cleanup.ts';
  import { countInvisibleFormatting, removeInvisibleFormatting } from '#lib/platform/text-format.ts';
  import { loadWorkspacePreference, saveWorkspacePreference, type StoredWorkspaceItem, type WorkspaceAnalysis } from '#lib/platform/workspace.ts';
  import { WorkspaceSession } from '#lib/workspace-session.svelte.ts';
  import {
    equalPolicies, exampleText, maxDisclosureLevel,
    uniformPolicy, type PrivacyProfile,
  } from '#lib/workbench.ts';

  type Analysis = { id: string; status: 'running' | 'error' | 'cancelled' };
  type Theme = 'light' | 'dark' | 'system';
  type AnalysisIssueCode = LfmAnalysisReport['issues'][number]['code'];
  const analysisIssues: Record<AnalysisIssueCode, string> = {
    'invalid-json': 'AI 回覆的格式無法讀取',
    'truncated-array': 'AI 回覆中途截斷',
    'limit-exceeded': 'AI 回覆超過處理上限',
    'invalid-row': '部分建議缺少必要資訊',
    'invalid-region': '部分建議對不上原文或圖片範圍',
    'ocr-failed': '圖片文字辨識失敗',
    'ocr-unreadable': '有偵測到的文字行無法讀取',
    'ocr-alignment': '部分文字無法精準對位，已採用整行範圍',
    'ocr-structure': '有地址或日期無法可靠拆分，已保留完整範圍',
    'ocr-text-analysis': '部分辨識到的文字未完成隱私分析',
    'visual-analysis': '人臉與地標分析未完成',
  };
  const profiles: readonly PrivacyProfile[] = [
    { id: 'balanced', name: '平衡保護', policy: DEFAULT_PRIVACY_POLICY },
    { id: 'maximum', name: '最高保護', policy: uniformPolicy(maxDisclosureLevel) },
  ];
  const workspace = new WorkspaceSession();
  const model = new ModelController();
  const preferenceKeys = { policy: 'privacy-policy', profiles: 'privacy-profiles', selectedProfile: 'active-privacy-profile', theme: 'app-theme' } as const;
  let customProfiles = $state.raw<readonly PrivacyProfile[]>([]);
  let policy = $state.raw<PrivacyPolicy>(DEFAULT_PRIVACY_POLICY);
  let chosenProfile = $state('balanced');
  let theme = $state<Theme>('system');
  let systemDark = $state(false);
  let stage = $state<EditorMode>('original');
  let returnMode = $state<'original' | 'edit'>('original');
  let compact = $state(false);
  let touch = $state(false);
  let railCollapsed = $state(false);
  let railOpen = $state(false);
  let inspectorOpen = $state(false);
  let rename = $state(false);
  let titleValue = $state('');
  let selection = $state.raw<Region>();
  let selectedId = $state<string>();
  let activeAnalysis = $state.raw<Analysis>();
  let decoded = $state.raw<{ file: File; image: ImageInput }>();
  let imageError = $state('');
  let imageStatus = $state<'idle' | 'loading' | 'ready' | 'error'>('idle');
  let prepared = $state.raw<{ result: PrivacyInput; output: VerifiedOutput }>();
  let preparingOutput = $state(false);
  let outputError = $state(false);
  let actionBusy = $state(false);
  let notification = $state('');
  let exportFeedback = $state<{ text: string; failed?: boolean }>();
  let error = $state('');
  let fileInput = $state<HTMLInputElement>();
  let editorSurface = $state<HTMLElement>();
  let settingsDialog = $state<HTMLDialogElement>();
  let settingsTrigger: HTMLElement | undefined;
  let panelTrigger: HTMLElement | undefined;
  let sourceMenu = $state<HTMLDetailsElement>();
  let modelOpen = $state(false);
  let refinementPlan = $state.raw<TextMaskPlan>();
  let sourceList = $state<HTMLElement>();
  let inspectorSurface = $state<HTMLElement>();
  let dialog = $state<HTMLDialogElement>();
  let clearDialog = $state<HTMLDialogElement>();
  let deletingId = $state<string>();
  let clearingData = $state(false);
  let dragOver = $state(false);
  let install = $state<InstallStatus>({ installed: false, canPrompt: false, platform: 'other' });
  let installControl: ReturnType<typeof watchInstallation> | undefined;
  let installHelp = $state(false);
  let connected = $state(true);
  let waitingUpdate = $state(false);
  let first = $state<number | undefined>(0);
  let second = $state<number | undefined>(0);
  let third = $state<number>();
  let fourth = $state<number>();
  let activeToken = 0;
  let preferencesToken = 0;

  const active = $derived(workspace.active);
  const sourceFile = $derived(active?.kind === 'image' ? active.file : undefined);
  const image = $derived(decoded?.file === sourceFile ? decoded?.image : undefined);
  const input = $derived<PrivacyInput | undefined>(active?.kind === 'text' ? textAdapter.adapt(active.text) : image);
  const plan = $derived(active && input ? createMaskPlan(input, annotationsForPlan(active.annotations, active.overrides), policy, active.overrides) : undefined);
  const review = $derived(active && input && plan ? buildReviewRegions(input, active.annotations, active.overrides, plan) : []);
  const textRegions = $derived(review.filter((entry): entry is ReviewRegion<TextSpan> => entry.region.kind === 'text'));
  const imageRegions = $derived(review.filter((entry): entry is ReviewRegion<ImageRegion> => entry.region.kind !== 'text'));
  const selected = $derived(review.find(({ id }) => id === selectedId));
  const selectedRegion = $derived(selected?.region);
  const numericRegion = $derived(input ? readCoordinates(input) : undefined);
  const target = $derived(selection ?? selectedRegion);
  const textPreview = $derived(input?.kind === 'text' && plan?.kind === 'text' ? sanitize(input, plan) : undefined);
  const imagePreview = $derived(stage === 'preview' && image && plan?.kind === 'image' ? sanitize(image, plan) : undefined);
  const activeOutput = $derived(stage === 'preview' ? (textPreview?.text ? textPreview : imagePreview) : undefined);
  const preparedOutput = $derived(prepared?.result === activeOutput ? prepared?.output : undefined);
  const outputReady = $derived(!!preparedOutput && !clearingData && !workspace.pending && !workspace.syncingActive);
  const canAnalyze = $derived(model.state === 'ready' && !model.busy && !!input && (input.kind === 'image' || !!input.text.trim()));
  const analysisStatus = $derived(activeAnalysis?.id === active?.id ? activeAnalysis?.status ?? 'not-run' : active?.analysis.status ?? 'not-run');
  const hasContent = $derived(!!(active?.kind === 'text' ? active.text : image));
  const canPrepare = $derived(model.state === 'idle' && (connected || model.storage?.complete));
  const activeIssueCodes = $derived(active?.analysis.status === 'incomplete' ? active.analysis.issueCodes : undefined);
  const analysisReason = $derived(activeIssueCodes?.map((code) => analysisIssues[code]).filter(Boolean).join('、'));
  const invisibleCount = $derived(active?.kind === 'text' ? countInvisibleFormatting(active.text) : 0);
  const currentProfile = $derived([...customProfiles, ...profiles].find((profile) => profile.id === chosenProfile && equalPolicies(policy, profile.policy))?.id ?? '');
  const effectiveTheme = $derived(theme === 'system' ? systemDark ? 'dark' : 'light' : theme);
  const canCopy = $derived(!!preparedOutput && canCopyOutput(preparedOutput.kind));
  const canShare = $derived(!!preparedOutput && canShareOutput(preparedOutput));
  const editorInert = $derived(compact && (railOpen || inspectorOpen));
  const imageSelection = $derived(selection?.kind !== 'text' ? selection : undefined);

  onMount(() => {
    const small = window.matchMedia('(max-width: 68rem)');
    const pointer = window.matchMedia('(pointer: coarse)');
    const syncPointer = () => { touch = pointer.matches; };
    syncPointer();
    pointer.addEventListener('change', syncPointer);
    const dark = window.matchMedia('(prefers-color-scheme: dark)');
    const syncSize = () => {
      compact = small.matches;
      if (!compact) { railOpen = false; inspectorOpen = false; }
    };
    const syncTheme = () => { systemDark = dark.matches; };
    syncSize();
    syncTheme();
    small.addEventListener('change', syncSize);
    dark.addEventListener('change', syncTheme);
    installControl = watchInstallation((status) => { install = status; });
    connected = navigator.onLine;
    const disposeUpdate = watchWaitingUpdate((waiting) => (waitingUpdate = waiting));
    void model.initialize();
    const arrival = getShareArrival();
    let stopWatching: (() => void) | undefined;
    let mounted = true;
    void workspace.open(arrival?.status === 'received' ? arrival.token : undefined).then(({ shared, migrated }) => {
      if (!mounted) return;
      stopWatching = workspace.watch(handleWorkspaceChange, () => {
        if (model.state !== 'checking') model.release();
        resetLocalView();
      });
      if (arrival) clearShareArrival();
      resetView(workspace.active?.kind === 'image' ? 'edit' : 'original');
      if (shared) notification = '已匯入分享的內容，此工作階段結束後會移除未儲存的項目。';
      else if (arrival?.status === 'received') error = '分享內容已逾期或已在另一分頁開啟。';
      else if (arrival?.status === 'error') error = '無法匯入分享的內容。請確認檔案格式與大小。';
      if (migrated) notification = `${migrated} 筆舊版資料已移入目前工作階段，請選擇要儲存的項目。`;
    });
    void restorePreferences();
    return () => {
      mounted = false;
      stopWatching?.();
      small.removeEventListener('change', syncSize);
      pointer.removeEventListener('change', syncPointer);
      dark.removeEventListener('change', syncTheme);
      installControl?.dispose();
      disposeUpdate();
      model.dispose();
    };
  });

  $effect(() => {
    document.documentElement.dataset.theme = effectiveTheme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', effectiveTheme === 'dark' ? '#191817' : '#ffffff');
  });

  $effect(() => {
    const file = sourceFile;
    decoded = undefined;
    imageStatus = file ? 'loading' : 'idle';
    imageError = '';
    if (!file) return;
    let current = true;
    void imageAdapter.adapt(file).then((pixels) => {
      if (!current) return;
      decoded = { file, image: pixels };
      imageStatus = 'ready';
    }).catch((cause: unknown) => {
      if (!current) return;
      imageStatus = 'error';
      imageError = cause instanceof Error ? cause.message : '無法開啟圖片。請重新匯入。';
    });
    return () => { current = false; };
  });

  $effect(() => {
    const source = input;
    const currentPlan = plan;
    const result = activeOutput;
    prepared = undefined;
    outputError = false;
    preparingOutput = !!source && !!currentPlan && !!result;
    if (!source || !currentPlan || !result) return;
    let current = true;
    void createVerifiedOutput(source, currentPlan, result).then((output) => {
      if (current) prepared = { result, output };
    }).catch(() => { if (current) outputError = true; }).finally(() => {
      if (current) preparingOutput = false;
    });
    return () => { current = false; };
  });

  $effect(() => {
    if (stage !== 'preview') refinementPlan = undefined;
    else if (model.state === 'ready' && plan?.kind === 'text') refinementPlan = plan;
  });

  $effect(() => {
    const region = selectedRegion;
    if (region?.kind === 'text') { first = region.start; second = region.end; }
    if (region?.kind === 'image') { first = region.x; second = region.y; third = region.width; fourth = region.height; }
  });

  async function restorePreferences() {
    const request = ++preferencesToken;
    const [savedPolicy, savedProfiles, savedProfileId, savedTheme] = await Promise.allSettled([
      loadWorkspacePreference<PrivacyPolicy>(preferenceKeys.policy),
      loadWorkspacePreference<readonly PrivacyProfile[]>(preferenceKeys.profiles),
      loadWorkspacePreference<string>(preferenceKeys.selectedProfile),
      loadWorkspacePreference<Theme>(preferenceKeys.theme),
    ]);
    if (request !== preferencesToken) return;
    try {
      if (savedPolicy.status === 'fulfilled' && savedPolicy.value) policy = validatePolicy(savedPolicy.value);
      if (savedProfiles.status === 'fulfilled' && Array.isArray(savedProfiles.value)) {
        customProfiles = savedProfiles.value.filter((entry) => typeof entry.id === 'string' && typeof entry.name === 'string')
          .map((entry) => ({ ...entry, policy: validatePolicy(entry.policy) }));
      }
      if (savedProfileId.status === 'fulfilled' && typeof savedProfileId.value === 'string') chosenProfile = savedProfileId.value;
      if (savedTheme.status === 'fulfilled' && (savedTheme.value === 'dark' || savedTheme.value === 'light')) theme = savedTheme.value;
    } catch { workspace.storageError = true; }
  }

  function preference(key: string, value: unknown) {
    void saveWorkspacePreference(key, value).catch(() => { workspace.storageError = true; });
  }

  function applyPolicy(next: PrivacyPolicy, profileId = '') {
    policy = next;
    chosenProfile = profileId;
    preference(preferenceKeys.policy, next);
    preference(preferenceKeys.selectedProfile, profileId);
  }

  function updateLevel(category: PrivacyCategory, level: DisclosureLevel) {
    if (policy[category] !== level) applyPolicy({ ...policy, [category]: level });
  }

  function switchProfile(id: string) {
    const profile = [...profiles, ...customProfiles].find((entry) => entry.id === id);
    if (profile) applyPolicy(profile.policy, profile.id);
  }

  function saveProfile(name: string) {
    const id = customProfiles.find((item) => item.name === name)?.id ?? crypto.randomUUID();
    customProfiles = [{ id, name, policy }, ...customProfiles.filter((item) => item.id !== id)];
    chosenProfile = id;
    preference(preferenceKeys.profiles, customProfiles);
    preference(preferenceKeys.selectedProfile, id);

  }

  function removeProfile(id: string) {
    customProfiles = customProfiles.filter((profile) => profile.id !== id);
    chosenProfile = '';
    preference(preferenceKeys.profiles, customProfiles);
    preference(preferenceKeys.selectedProfile, '');
  }

  function toggleTheme() {
    theme = effectiveTheme === 'dark' ? 'light' : 'dark';
    preference(preferenceKeys.theme, theme);
  }

  function resetView(next: EditorMode) {
    stage = next;
    returnMode = next === 'edit' ? 'edit' : 'original';
    exportFeedback = undefined;
    selectedId = undefined;
    selection = undefined;
    first = 0;
    second = 0;
    third = undefined;
    fourth = undefined;
    rename = false;
  }

  function changeView(next: EditorMode) {
    if (next === 'preview') {
      if (stage !== 'preview') returnMode = stage;
      workspace.synchronizeActive();
      exportFeedback = undefined;
    }
    stage = next;
    void tick().then(() => editorSurface?.querySelector<HTMLElement>(next === 'preview' ? '#preview-title' : '#edit-title')?.focus());
  }

  function switchSource(item: StoredWorkspaceItem) {
    workspace.select(item.id);
    resetView(item.kind === 'image' || item.annotations.length || item.overrides.length ? 'edit' : 'original');
    railOpen = false;
    error = '';
    if (compact) void tick().then(() => editorSurface?.focus());
  }

  function newText(value = '', title?: string) {
    const blank = !value && !title && workspace.items.find((item) =>
      item.kind === 'text' && !item.text && !workspace.savedIds.has(item.id));
    if (blank) workspace.select(blank.id);
    else workspace.addText(value, title);
    resetView('original');
    railOpen = false;
    error = '';
    void tick().then(() => editorSurface?.querySelector('textarea')?.focus());
  }

  function editText(value: string) {
    if (active?.kind !== 'text' || active.text === value) return;
    if (activeAnalysis?.id === active.id) {
      if (activeAnalysis.status === 'running') model.cancel();
      activeToken += 1;
      activeAnalysis = undefined;
    }
    workspace.changeText(value);
    selection = undefined;
    selectedId = undefined;
  }

  function removeInvisibleCharacters() {
    if (active?.kind !== 'text' || !invisibleCount) return;
    editText(removeInvisibleFormatting(active.text));
    stage = 'original';
    notification = '已移除隱藏字元，分析與遮蔽已重設。';
  }

  function handleWorkspaceChange(before: StoredWorkspaceItem, after: StoredWorkspaceItem | undefined) {
    const newText = before.kind === 'text' && after?.kind === 'text' && before.text !== after.text;
    if (!after || newText) {
      if (activeAnalysis?.id === before.id) {
        if (activeAnalysis.status === 'running') model.cancel();
        activeToken += 1;
        activeAnalysis = undefined;
      }
      resetView(workspace.active?.kind === 'image' ? 'edit' : 'original');
    }
  }

  function importImages(files: readonly File[]) {
    if (!workspace.loaded || !files.length) return;
    const accepted: File[] = [];
    error = '';
    for (const file of files) {
      try { validateImageFile(file); accepted.push(file); }
      catch (cause) { error = cause instanceof Error ? cause.message : '無法讀取匯入的檔案。'; }
    }
    if (!accepted.length) return;
    workspace.addImages(accepted);
    resetView('edit');
    railOpen = false;
    notification = `已匯入 ${accepted.length} 張圖片。`;
  }

  async function pasteImages() {
    try { importImages(await readClipboardImages()); }
    catch (cause) { error = cause instanceof Error ? cause.message : '剪貼簿無法讀取，請使用系統貼上指令。'; }
  }

  function onPaste(event: ClipboardEvent) {
    const files = filesFromClipboard(event);
    if (!files.length) return;
    event.preventDefault();
    importImages(files);
  }

  function onDragOver(event: DragEvent) {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    dragOver = true;
  }

  function onDrop(event: DragEvent) {
    dragOver = false;
    if (!event.dataTransfer?.files.length) return;
    event.preventDefault();
    importImages(Array.from(event.dataTransfer.files));
  }

  function selectRegion(id: string | undefined) {
    selectedId = id;
    selection = undefined;
  }

  function selectText(region: TextSpan | undefined) {
    selection = region;
    if (region) selectedId = undefined;
    if (region) { first = region.start; second = region.end; }
  }

  function selectImage(region: ImageBox | undefined) {
    selection = region;
    if (region) selectedId = undefined;
    if (region) { first = region.x; second = region.y; third = region.width; fourth = region.height; }
  }

  function readCoordinates(source: PrivacyInput): Region | undefined {
    if (first === undefined || second === undefined) return;
    try {
      if (source.kind === 'text') return validateRegion(source, { kind: 'text', start: first, end: second });
      if (third !== undefined && fourth !== undefined) {
        return validateRegion(source, { kind: 'image', x: first, y: second, width: third, height: fourth });
      }
    } catch { return undefined; }
  }

  function saveRegion(region: Region, mode: OverrideMode, entry?: ReviewRegion) {
    if (!active || !input) return;
    try {
      const valid = validateRegion(input, region);
      if (entry?.annotation && mode === 'auto') {
        const edits = active.overrides.filter(({ id }) => id !== entry.id);
        if (edits.length < active.overrides.length) workspace.edit(edits);
      } else {
        const id = entry?.id ?? `manual:${crypto.randomUUID()}`;
        workspace.edit(setReviewOverride(active.overrides, { id, region: valid, mode }));
        selectedId = id;
      }
      selection = undefined;
      error = '';
    } catch { error = '選取範圍超出原始內容。'; }
  }

  function applyMode(mode: OverrideMode) {
    if (!target) return;
    saveRegion(target, mode, selection ? undefined : selected);
    if (stage === 'original') stage = 'edit';
    void tick().then(() => {
      editorSurface?.querySelector<HTMLElement>('.mask-tools [aria-pressed="true"]')?.focus();
    });
  }

  function pickReviewRegion(id: string) {
    selectRegion(id);
    stage = 'edit';
    if (compact) closePanel();
    void tick().then(() => editorSurface?.querySelector<HTMLElement>('.mask-tools button')?.focus());
  }

  function reshape(id: string, region: Region) {
    const entry = review.find((candidate) => candidate.id === id);
    if (!entry || sameRegion(entry.region, region)) return;
    saveRegion(region, entry.override?.mode === 'force-reveal' ? 'force-reveal' : 'force-protect', entry);
  }

  function updateCoordinates() {
    if (!numericRegion) return;
    if (selected) reshape(selected.id, numericRegion);
    else if (numericRegion.kind === 'image') selectImage(numericRegion);
    else if (numericRegion.kind === 'text') selectText(numericRegion);
  }

  function removeRegion() {
    if (!active || !selected || selected.annotation) return;
    workspace.edit(active.overrides.filter(({ id }) => id !== selectedId));
    selectRegion(undefined);
    void tick().then(() => editorSurface?.querySelector<HTMLElement>('#edit-title')?.focus());
  }

  function undo() { workspace.undo(); selectRegion(undefined); }
  function redo() { workspace.redo(); selectRegion(undefined); }
  function resetMasks() {
    if (active?.overrides.length) workspace.edit([]);
    selectRegion(undefined);
  }

  async function analyze() {
    if (!input || !active || !canAnalyze) return;
    const id = active.id;
    const source = active;
    const token = ++activeToken;
    activeAnalysis = { id, status: 'running' };
    error = '';
    try {
      const report = await model.analyze(input);
      if (token !== activeToken) return;
      const analysis: WorkspaceAnalysis = report.status === 'complete'
        ? { status: 'complete' }
        : { status: 'incomplete', issueCount: report.issues.length, issueCodes: [...new Set(report.issues.map(({ code }) => code))] };
      if (!workspace.applyAnalysis(source, report.annotations, analysis)) {
        activeAnalysis = { id, status: 'cancelled' };
        return;
      }
      activeAnalysis = undefined;
      if (workspace.activeId === id && stage !== 'preview') stage = 'edit';
    } catch (cause) {
      if (token !== activeToken) return;
      activeAnalysis = { id, status: cause instanceof DOMException && cause.name === 'AbortError' ? 'cancelled' : 'error' };
    }
  }

  async function exportContent(action: 'copy' | 'share' | 'download') {
    const output = preparedOutput;
    if (!output || !outputReady || stage !== 'preview' || actionBusy) return;
    actionBusy = true;
    exportFeedback = undefined;
    try {
      if (action === 'share') {
        if (await shareOutput(output)) exportFeedback = { text: '已將副本交給系統分享。' };
      } else if (action === 'copy') {
        await copyOutput(output);
        exportFeedback = { text: '已複製遮蔽結果。' };
      } else {
        downloadOutput(output);
        exportFeedback = { text: '已下載副本。' };
      }
    } catch { exportFeedback = { text: '無法完成操作。你仍可下載副本。', failed: true }; }
    finally { actionBusy = false; }
  }

  async function installApp() {
    if (install.installed) return;
    if (!install.canPrompt) { installHelp = !installHelp; return; }
    try { if (await installControl?.prompt() === 'unavailable') installHelp = true; }
    catch { installHelp = true; }
  }

  function resetLocalView() {
    activeToken += 1;
    preferencesToken += 1;
    activeAnalysis = undefined;
    policy = DEFAULT_PRIVACY_POLICY;
    chosenProfile = 'balanced';
    customProfiles = [];
    theme = 'system';
    error = '';
    notification = '';
    resetView('original');
  }

  async function clearLocalData() {
    if (clearingData) return;
    const probeInterrupted = model.state === 'checking';
    clearingData = true;
    model.release();
    resetLocalView();
    try {
      const failures: string[] = [];
      try { await clearOfflineResources(); }
      catch { failures.push('離線資源'); }
      try { await workspace.clear(); }
      catch { failures.push('工作區資料'); }
      try { if (!await model.clear()) failures.push('模型檔案'); }
      catch { failures.push('模型檔案'); }
      if (failures.length) error = `未能清除${failures.join('、')}。請關閉其他分頁後重試。`;
      else notification = '已清除此應用程式的本機資料。';
    } finally {
      clearingData = false;
      clearDialog?.close();
      closeSettings();
      if (probeInterrupted) void model.initialize();
    }
  }

  function openSettings(event: MouseEvent, showModel = false) {
    settingsTrigger = event.currentTarget as HTMLElement;
    modelOpen = showModel;
    settingsDialog?.showModal();
  }

  function closeSettings() {
    settingsDialog?.close();
    void tick().then(() => settingsTrigger?.isConnected ? settingsTrigger.focus() : editorSurface?.focus());
  }

  function toggleRail(event: MouseEvent) {
    if (!compact) { railCollapsed = !railCollapsed; return; }
    panelTrigger = event.currentTarget as HTMLElement;
    railOpen = !railOpen;
    inspectorOpen = false;
    if (railOpen) void tick().then(() => sourceList?.querySelector<HTMLElement>('button')?.focus());
  }

  function showInspector(event: MouseEvent) {
    panelTrigger = event.currentTarget as HTMLElement;
    inspectorOpen = true;
    railOpen = false;
    void tick().then(() => inspectorSurface?.querySelector<HTMLElement>('button')?.focus());
  }

  function closePanel() {
    if (railOpen || inspectorOpen) void tick().then(() => panelTrigger?.isConnected ? panelTrigger.focus() : editorSurface?.focus());
    railOpen = false;
    inspectorOpen = false;
  }

  function beginRename() {
    if (!active) return;
    if (sourceMenu) sourceMenu.open = false;
    titleValue = active.title;
    rename = true;
    void tick().then(() => editorSurface?.querySelector<HTMLInputElement>('.rename-form input')?.select());
  }

  function cancelRename() {
    rename = false;
    void tick().then(() => sourceMenu?.querySelector('summary')?.focus());
  }

  function handleKey(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      if (sourceMenu?.open) {
        sourceMenu.open = false;
        sourceMenu.querySelector('summary')?.focus();
      }
      closePanel();
      return;
    }
    if (event.altKey || (!(event.metaKey || event.ctrlKey))) return;
    const focused = event.target;
    if (focused instanceof HTMLElement && (focused.matches('input, textarea, select') || focused.isContentEditable)) return;
    const key = event.key.toLowerCase();
    if (key === 'z' && event.shiftKey || key === 'y') { event.preventDefault(); redo(); }
    else if (key === 'z') { event.preventDefault(); undo(); }
  }

  function finishRename(event: SubmitEvent) {
    event.preventDefault();
    workspace.rename(titleValue);
    cancelRename();
  }

  function askDelete() {
    if (!active) return;
    deletingId = active.id;
    dialog?.showModal();
  }

  function deleteSource() {
    if (!deletingId) return;
    if (activeAnalysis?.id === deletingId && activeAnalysis.status === 'running') {
      activeToken += 1;
      model.cancel();
      activeAnalysis = undefined;
    }
    workspace.remove(deletingId);
    resetView(workspace.active?.kind === 'image' ? 'edit' : 'original');
    dialog?.close();
    deletingId = undefined;
    void tick().then(() => editorSurface?.querySelector<HTMLElement>('h1')?.focus());
  }
</script>

<svelte:head>
  <title>Veilmetry · 本機隱私工作區</title>
  <meta name="description" content="分析、編輯及驗證文字與圖片的隱私遮蔽，確認後再分享。" />
</svelte:head>

<svelte:window
  onpaste={onPaste} ondragover={onDragOver} ondrop={onDrop} ondragend={() => (dragOver = false)}
  ononline={() => (connected = true)} onoffline={() => (connected = false)}
  onfocus={() => { if (stage === 'preview') workspace.synchronizeActive(); }}
  ondragleave={(event) => { if (!event.relatedTarget) dragOver = false; }} onkeydown={handleKey}
/>

<input class="sr-only" type="file" multiple accept={IMAGE_ACCEPT} aria-label="匯入相簿或圖片檔案" tabindex="-1"
  data-testid="image-input" bind:this={fileInput}
  onchange={(event) => { importImages(Array.from(event.currentTarget.files ?? [])); event.currentTarget.value = ''; }} />

{#snippet analysisSummary()}
  <div class="analysis-summary" role="status" data-testid="analysis-state" data-status={analysisStatus}>
    {#if analysisStatus === 'running'}
      <span><strong>正在找敏感資訊</strong><small>{model.phase ? describeModelProgress(model.phase) : '正在準備…'}</small></span>
      <button class="button bordered" type="button" onclick={() => model.cancel()} data-testid="analysis-cancel">取消分析</button>
    {:else if analysisStatus === 'complete'}
      <span>{active?.annotations.length ? `AI 找到 ${active.annotations.length} 處，請核對內容。` : 'AI 已分析，沒有找到遮蔽建議。請核對內容。'}</span>
    {:else if analysisStatus === 'incomplete'}
      <span><strong>AI 分析不完整</strong>
        <small>{analysisReason ? `${analysisReason}。可用的建議已保留。` : '有建議無法使用，可用的建議已保留。'}請核對內容並手動補上。</small></span>
    {:else if analysisStatus === 'cancelled'}<span>已取消 AI 分析，可繼續手動遮蔽。</span>
    {:else if analysisStatus === 'error'}<span>AI 分析失敗。你可以重試，或繼續手動遮蔽。</span>
    {:else}<span>尚未用 AI 分析。{stage === 'preview' ? '輸出前請自行確認內容。' : ''}</span>{/if}
  </div>
{/snippet}

{#snippet workspaceFeedback()}
  {#if error}<p class="notice error-text" role="alert">{error}</p>
  {:else if notification}<p class="notice" role="status">{notification}</p>{/if}
  {#if workspace.conflict}
    <div class="notice feedback-row" role="alert" data-testid="workspace-conflict">
      <span>另一分頁已更新這個項目。請在同步後重試。</span>
      <button class="icon-button" type="button" aria-label="關閉更新提示" onclick={() => (workspace.conflict = false)}><X size={16} /></button>
    </div>
  {/if}
{/snippet}

<div class="app-shell" class:rail-collapsed={railCollapsed} class:has-inspector={!!active && stage !== 'preview' && hasContent}>
  <header class="app-bar" inert={editorInert}>
    <div class="app-brand">
      <button class="icon-button rail-toggle" type="button" aria-label={railCollapsed || compact ? '開啟工作區' : '收合工作區'}
        aria-controls="source-list" aria-expanded={compact ? railOpen : !railCollapsed} onclick={toggleRail} data-testid="rail-toggle">
        {#if compact}<Menu size={19} />{:else if railCollapsed}<PanelLeftOpen size={18} />{:else}<PanelLeftClose size={18} />{/if}
      </button>
      <span class="brand-mark" aria-hidden="true"></span><strong>Veilmetry</strong>
    </div>
    <div class="app-actions">
      {#if !connected}<span class="connection-label" role="status" data-testid="offline-state">離線</span>{/if}
      <button class="icon-button" type="button" onclick={toggleTheme} aria-label={effectiveTheme === 'dark' ? '切換淺色模式' : '切換深色模式'} title="切換色彩模式" data-testid="theme-toggle">
        {#if effectiveTheme === 'dark'}<Sun size={18} />{:else}<Moon size={18} />{/if}
      </button>
      <button class="icon-button" type="button" onclick={(event) => openSettings(event)} aria-label="應用程式設定" title="應用程式設定" data-testid="open-settings"><Settings size={18} /></button>
    </div>
  </header>

  {#if compact && (railOpen || inspectorOpen)}
    <button class="panel-scrim" type="button" tabindex="-1" aria-label="關閉面板" onclick={closePanel}></button>
  {/if}

  <aside class="source-rail" class:panel-open={railOpen} id="source-list" tabindex="-1" bind:this={sourceList} aria-label="工作區項目"
    inert={compact ? !railOpen : railCollapsed}>
    <div class="rail-head">
      <h2>工作區</h2>
      <button class="icon-button mobile-only" type="button" onclick={closePanel} aria-label="關閉工作區"><X size={19} /></button>
    </div>
    {#if active || railOpen}
      <div class="rail-create">
        <button class="button bordered rail-action" type="button" disabled={!workspace.loaded} onclick={() => newText()} data-testid="mode-text"><Plus size={17} /> 新增文字</button>
        <button class="button rail-action" type="button" disabled={!workspace.loaded} onclick={() => fileInput?.click()} data-testid="mode-image"><ImageIcon size={16} /> 選擇圖片</button>
        <button class="button rail-action" type="button" disabled={!workspace.loaded} onclick={pasteImages} data-testid="paste-images"><Clipboard size={16} /> 貼上圖片</button>
      </div>
    {/if}
    <div class="rail-list">
      {#each workspace.items as item (item.id)}
        <button class="workspace-item" class:current={item.id === workspace.activeId} type="button" aria-current={item.id === workspace.activeId ? 'true' : undefined}
          data-testid="workspace-item" data-kind={item.kind} onclick={() => switchSource(item)} title={item.title}>
          {#if item.kind === 'text'}<FileText size={16} />{:else}<ImageIcon size={16} />{/if}
          <span class="item-name">{item.title}</span>
        </button>
      {:else}
        <p class="rail-empty">{workspace.loaded ? '沒有項目' : '正在開啟…'}</p>
      {/each}
    </div>
  </aside>

  <main class="editor-workspace" class:dropping={dragOver} tabindex="-1" bind:this={editorSurface} inert={editorInert} aria-label="內容編輯區">
    {#if waitingUpdate}<p class="notice" role="status" data-testid="pwa-update">有新版本。關閉 Veilmetry 的所有分頁後重新開啟。</p>{/if}
    {#if active}
      <div class="document-head">
        <div class="document-title">
          <span class="document-icon" aria-hidden="true">{#if active.kind === 'image'}<ImageIcon size={19} />{:else}<FileText size={19} />{/if}</span>
          <div class="document-name">
            {#if rename}
              <form class="rename-form" onsubmit={finishRename}>
                <input class="field" type="text" maxlength="100" bind:value={titleValue} aria-label="項目名稱" data-testid="source-name"
                  onkeydown={(event) => { if (event.key === 'Escape') cancelRename(); }} />
                <button class="icon-button" type="submit" aria-label="儲存名稱"><Check size={17} /></button>
                <button class="icon-button" type="button" aria-label="取消改名" onclick={cancelRename}><X size={17} /></button>
              </form>
            {:else}<h1 title={active.title} tabindex="-1">{active.title}</h1>{/if}
            <p class="local-state" data-testid="workspace-state" data-status={workspace.storageError ? 'error' : workspace.pending ? 'saving' : workspace.activeSaved ? 'saved' : 'temporary'}>
              {#if workspace.storageError}<span class="error-text" role="alert">本機儲存失敗</span>
              {:else if workspace.pending}正在儲存…
              {:else if workspace.activeSaved}已儲存在此裝置
              {:else}關閉頁面後不保留{/if}
            </p>
          </div>
        </div>
        <details class="item-menu" bind:this={sourceMenu}>
          <summary class="button bordered" data-testid="source-menu">項目 <ChevronDown size={15} /></summary>
          <div class="item-menu-popup">
            <button class="button rail-action" type="button" onclick={beginRename}><Pencil size={16} /> 重新命名</button>
            <button class="button rail-action" type="button" onclick={() => { workspace.toggleSave(); if (sourceMenu) sourceMenu.open = false; void tick().then(() => sourceMenu?.querySelector('summary')?.focus()); }}
              disabled={workspace.pending > 0 || clearingData} data-testid="toggle-source-save" aria-describedby="source-storage-note">
              {#if workspace.activeSaved}<X size={16} /> 從裝置取消儲存{:else}<ArrowDownToLine size={16} /> 儲存到此裝置{/if}
            </button>
            <p id="source-storage-note" class="help-text">儲存原始內容和遮蔽設定。</p>
            <button class="button rail-action" type="button" onclick={askDelete} data-testid="source-remove"><Trash2 size={16} /> 從工作區移除</button>
          </div>
        </details>
      </div>
      {@render workspaceFeedback()}

      <section class="content-pane" aria-labelledby={stage === 'preview' ? 'preview-title' : 'edit-title'}>
        <header class="content-tools">
          {#if stage === 'preview'}
            <div class="content-title">
              <button class="button return-button" type="button" onclick={() => changeView(returnMode)} data-testid="view-edit"><ChevronLeft size={17} /> 返回編輯</button>
              <h2 id="preview-title" tabindex="-1">輸出預覽</h2>
            </div>
          {:else}
            <div class="content-title"><h2 id="edit-title" tabindex="-1">編輯遮蔽</h2></div>
          {/if}
          {#if workspace.canUndo || workspace.canRedo || active.overrides.length}
            <div class="history-tools" role="group" aria-label="編輯紀錄">
              <button class="icon-button" type="button" aria-label="復原" title="復原（Ctrl / ⌘ Z）" disabled={!workspace.canUndo} onclick={undo} data-testid="undo"><Undo2 size={18} /></button>
              <button class="icon-button" type="button" aria-label="重做" title="重做（Ctrl / ⌘ Shift Z）" disabled={!workspace.canRedo} onclick={redo} data-testid="redo"><Redo2 size={18} /></button>
              {#if active.overrides.length || stage === 'preview'}
                <button class="icon-button" type="button" aria-label="清除手動調整" title="清除手動調整（可復原）" disabled={!active.overrides.length} onclick={resetMasks} data-testid="reset-masks"><RotateCcw size={16} /></button>
              {/if}
            </div>
          {/if}
        </header>

        {#if invisibleCount}
          <div class="notice inline-notice feedback-row" data-testid="hidden-format-warning">
            <span role="status">有 {invisibleCount} 個隱藏字元會影響文字的方向或排版。</span>
            <button class="button bordered" type="button" onclick={removeInvisibleCharacters} data-testid="remove-hidden-format">移除並重設遮蔽</button>
          </div>
        {/if}

        {#if stage === 'preview'}
          {#if active.kind === 'text'}
            <pre class="output-text" data-testid="sanitized-text">{textPreview?.text ?? ''}</pre>
          {:else if imagePreview}
            <div class="image-workarea"><ImageEditor image={imagePreview} mode="preview" /></div>
          {/if}
        {:else if active.kind === 'text'}
          <div class="text-workarea">
            <div class="text-editor-heading">
              <span>{stage === 'original' ? '選取文字後可加上遮蔽。' : '點選已標記的文字，或選取新範圍。'}</span>
              {#if stage === 'edit'}
                <button class="button" type="button" onclick={() => { changeView('original'); void tick().then(() => editorSurface?.querySelector('textarea')?.focus()); }} data-testid="view-original"><Pencil size={15} /> 修改原文</button>
              {:else if review.length}
                <button class="button" type="button" onclick={() => changeView('edit')} data-testid="review-text">檢視遮蔽</button>
              {/if}
            </div>
            <TextEditor value={active.text} mode={stage} regions={textRegions} masks={plan?.kind === 'text' ? plan.regions : []} {selectedId}
              selectedSpan={selection?.kind === 'text' ? selection : undefined} onInput={editText} onSelection={selectText} onActivate={selectRegion} />
            {#if stage === 'edit' && review.length}
              <div class="mask-legend" aria-label="文字標記說明">
                <span><i class="legend-masked" aria-hidden="true"></i> 輸出時遮蔽</span>
                <span><i class="legend-visible" aria-hidden="true"></i> 輸出時保留</span>
              </div>
            {/if}
          </div>
        {:else if image}
          <div class="image-workarea">
            {#key active.id}
              <ImageEditor {image} mode="edit" regions={imageRegions} masks={plan?.kind === 'image' ? plan.regions : []} {selectedId} selection={imageSelection} onSelect={selectRegion}
                onCreate={(box) => saveRegion(box, 'force-protect')} onChange={reshape} />
            {/key}
          </div>
        {:else if imageStatus === 'error'}
          <div class="empty-note"><p class="error-text" role="alert" data-testid="image-error">{imageError}</p>
            <button class="button bordered" type="button" onclick={() => fileInput?.click()}>選擇另一張圖片</button></div>
        {:else}<p class="empty-note" role="status">正在開啟圖片…</p>{/if}

        {#if stage !== 'preview' && target}
          <div class="mask-toolbar">
            <span class="selection-label">{selection ? '已選取範圍' : selected?.masked ? '此範圍有遮蔽' : '此範圍未遮蔽'}</span>
            <div class="mask-tools" role="group" aria-label="所選範圍的遮蔽">
              <button type="button" class="button bordered" class:current={!selection && selected?.override?.mode === 'force-protect'}
                aria-pressed={!selection && selected?.override?.mode === 'force-protect'} onclick={() => applyMode('force-protect')} data-testid="manual-protect">遮蔽</button>
              <button type="button" class="button bordered" class:current={!selection && selected?.override?.mode === 'force-reveal'}
                aria-pressed={!selection && selected?.override?.mode === 'force-reveal'} onclick={() => applyMode('force-reveal')} data-testid="manual-reveal">顯示原文</button>
              <button type="button" class="button" class:current={!selection && !!selected && (selected.override?.mode ?? 'auto') === 'auto'}
                aria-pressed={!selection && !!selected && (selected.override?.mode ?? 'auto') === 'auto'} onclick={() => applyMode('auto')} data-testid="manual-auto">依 AI 等級</button>
              {#if selected && !selected.annotation}
                <button type="button" class="icon-button" aria-label="移除手動畫框或範圍" title="移除手動畫框或範圍" onclick={removeRegion} data-testid="region-remove"><Trash2 size={16} /></button>
              {/if}
            </div>
          </div>
        {/if}
      </section>

      {#if stage === 'preview'}
        <section class="preview-actions" aria-label="確認與輸出">
          <div class="preview-note">
            <p data-testid="preview-mask-state">{plan?.regions.length ? '輸出會使用上方顯示的遮蔽。' : '預覽沒有遮蔽，輸出會保留完整內容。'}</p>
            {@render analysisSummary()}
            {#if outputError}<p class="error-text" role="alert">無法產生副本。請返回編輯後再試。</p>
            {:else if preparingOutput}<p class="help-text" role="status">正在準備輸出…</p>{/if}
          </div>
          <div class="export-actions">
            {#if canCopy}<button class="button bordered" type="button" disabled={!outputReady || actionBusy} data-testid="copy-output" onclick={() => exportContent('copy')}><Copy size={16} /> 複製</button>{/if}
            <button class="button" class:button-primary={!canShare} class:bordered={canShare} type="button" disabled={!outputReady || actionBusy} data-testid="export" onclick={() => exportContent('download')}><ArrowDownToLine size={17} /> 下載</button>
            {#if canShare}<button class="button button-primary" type="button" disabled={!outputReady || actionBusy} data-testid="share-output" onclick={() => exportContent('share')}><Share2 size={16} /> 分享</button>{/if}
          </div>
          {#if exportFeedback}<p class="export-feedback" class:error-text={exportFeedback.failed} role={exportFeedback.failed ? 'alert' : 'status'}>{exportFeedback.text}</p>{/if}
        </section>
        {#if refinementPlan === plan && outputReady && input?.kind === 'text' && plan?.kind === 'text' && plan.regions.length && textPreview}
          {#key plan}<TextRefinement source={input} {plan} redacted={textPreview} annotations={active.annotations} {model} />{/key}
        {/if}
      {:else if hasContent}
        <div class="review-step">
          <div class="review-copy">
            {@render analysisSummary()}
            {#if analysisStatus !== 'running'}
              {#if model.state === 'unavailable'}<p class="help-text">這個瀏覽器無法使用本機 AI。你可以手動遮蔽並繼續預覽。</p>
              {:else if model.state === 'idle' && !canPrepare}<p class="help-text">離線時無法下載 AI。手動遮蔽仍可使用。</p>
              {:else if model.state === 'idle'}<p class="help-text">可手動遮蔽，也可下載本機 AI 協助尋找。</p>
              {:else if model.state === 'loading'}<p class="help-text">{describeModelProgress(model.phase)}。可以先手動遮蔽。</p>{/if}
            {/if}
          </div>
          <div class="analysis-actions">
            {#if canAnalyze}
              <button class="button bordered" type="button" data-testid="analysis-start" onclick={analyze}><ScanLine size={17} /> {analysisStatus === 'not-run' ? '用 AI 找敏感資訊' : '重新用 AI 分析'}</button>
            {:else if canPrepare || model.state === 'loading'}
              <button class="button bordered" type="button" onclick={(event) => openSettings(event, true)} data-testid="open-model"><Cpu size={17} /> {model.state === 'loading' ? '查看下載進度' : model.storage?.complete ? '載入本機 AI' : '準備本機 AI'}</button>
            {/if}
          </div>
        </div>
        {#if (image && selectedRegion?.kind !== 'image-quad') || selectedRegion?.kind === 'text'}
          <details class="advanced" data-testid="advanced-coordinates">
            <summary>進階範圍</summary>
            <div class="coordinates">
              {#if image}
                <label>X<input class="field" type="number" min="0" step="1" bind:value={first} data-testid="image-rect-x" /></label>
                <label>Y<input class="field" type="number" min="0" step="1" bind:value={second} data-testid="image-rect-y" /></label>
                <label>寬度<input class="field" type="number" min="1" step="1" bind:value={third} data-testid="image-rect-width" /></label>
                <label>高度<input class="field" type="number" min="1" step="1" bind:value={fourth} data-testid="image-rect-height" /></label>
              {:else}
                <label>起始<input class="field" type="number" min="0" step="1" bind:value={first} data-testid="text-span-start" /></label>
                <label>結束<input class="field" type="number" min="1" step="1" bind:value={second} data-testid="text-span-end" /></label>
              {/if}
              <button type="button" class="button bordered" disabled={!numericRegion} onclick={updateCoordinates} data-testid="apply-coordinates">{selected ? '更新範圍' : '選取範圍'}</button>
            </div>
          </details>
        {/if}
        <nav class="next-step" aria-label="下一步">
          <button class="button bordered mobile-only" type="button" aria-controls="privacy-inspector" aria-expanded={inspectorOpen} onclick={showInspector} data-testid="open-inspector"><ListFilter size={17} /> 區域{#if review.length} · {review.length}{/if}</button>
          <button class="button button-primary" type="button" onclick={() => changeView('preview')} data-testid="view-preview">預覽輸出 <ArrowRight size={17} /></button>
        </nav>
      {/if}
    {:else}
      {@render workspaceFeedback()}
      {#if workspace.storageError}
        <p class="notice error-text" role="alert">無法讀取本機工作區。你仍可匯入內容，本次操作將保留在這個頁面。</p>
      {/if}
      <section class="workspace-empty" data-testid="workspace-empty">
        <div class="empty-inner">
          <h1 tabindex="-1">{workspace.loaded ? '放入要分享的內容' : '正在開啟工作區…'}</h1>
          {#if workspace.loaded}
            <p>遮蔽文字或圖片中的敏感資訊，確認預覽後再分享。</p>
            <div class="start-actions">
              <button class="button button-primary" type="button" onclick={() => newText()} data-testid="start-text"><FileText size={18} /> 輸入或貼上文字</button>
              <button class="button bordered" type="button" onclick={() => fileInput?.click()} data-testid="start-image"><ImageIcon size={18} /> 選擇圖片</button>
            </div>
            <div class="secondary-start">
              <button type="button" class="button" onclick={pasteImages}><Clipboard size={15} /> 貼上圖片</button>
              <button type="button" class="button" onclick={() => newText(exampleText, '活動通知範例')}>試用文字範例</button>
            </div>
            {#if !touch}<p class="drop-hint">也可將圖片檔案拖曳到這裡。</p>{/if}
          {/if}
        </div>
      </section>
    {/if}
  </main>

  {#if active && hasContent && stage !== 'preview'}
    <aside class="privacy-inspector" class:panel-open={inspectorOpen} id="privacy-inspector" tabindex="-1" bind:this={inspectorSurface}
      inert={compact && !inspectorOpen} aria-label="敏感區域">
      <header class="inspector-head">
        <h2>敏感區域</h2><span class="rail-count" data-testid="region-count">{review.length}</span>
        <button class="icon-button mobile-only" type="button" onclick={closePanel} aria-label="關閉敏感區域" data-testid="close-inspector"><X size={19} /></button>
      </header>
      <section class="inspector-section" aria-label="區域列表">
        {#if review.length}
          <ul class="region-list" data-testid="override-list">
            {#each review as entry, index (entry.id)}
              <li>
                <button class="region-row" class:current={entry.id === selectedId} type="button" aria-pressed={entry.id === selectedId}
                  data-testid={entry.annotation ? 'annotation-row' : 'override-row'}
                  data-region-id={entry.id} data-region-kind={entry.region.kind}
                  data-points={entry.region.kind === 'image-quad' ? JSON.stringify(entry.region.points) : undefined}
                  data-start={entry.region.kind === 'text' ? entry.region.start : undefined} data-end={entry.region.kind === 'text' ? entry.region.end : undefined}
                  data-x={entry.region.kind === 'image' ? entry.region.x : undefined} data-y={entry.region.kind === 'image' ? entry.region.y : undefined}
                  data-width={entry.region.kind === 'image' ? entry.region.width : undefined} data-height={entry.region.kind === 'image' ? entry.region.height : undefined}
                  data-categories={entry.annotation ? PRIVACY_CATEGORIES.filter((category) => entry.annotation?.minimumDisclosure[category] !== undefined).join(',') : undefined}
                  onclick={() => pickReviewRegion(entry.id)}>
                  <span class="region-copy">
                    <strong title={entry.label}>{entry.region.kind === 'text' ? entry.label : entry.annotation?.id.startsWith('ocr:') ? `圖片文字 ${index + 1}` : `圖片區域 ${index + 1}`}</strong>
                    <small>{entry.annotation ? `${annotationLabels(entry.annotation).join('、')} · AI` : '手動'}{entry.annotation && entry.override ? ' · 已調整' : ''}</small>
                  </span>
                  <span class="region-state" class:masked={entry.masked}>{entry.maskState === 'partial' ? '部分遮蔽' : entry.masked ? '已遮蔽' : '未遮蔽'}</span>
                </button>
              </li>
            {/each}
          </ul>
        {:else}
          <p class="help-text">{active.kind === 'image' ? '在圖片上新增遮蔽，區域會列在這裡。' : '選取文字並按「遮蔽」，區域會列在這裡。'}</p>
        {/if}
      </section>
      {#if active.annotations.length}
        <details class="inspector-levels disclosure" data-testid="ai-levels">
          <summary>AI 遮蔽等級 <ChevronDown size={15} /></summary>
          <PolicyControls {policy} {profiles} custom={customProfiles} profileId={currentProfile}
            onUpdate={updateLevel} onProfile={switchProfile} onSave={saveProfile} onRemove={removeProfile} />
        </details>
      {/if}
    </aside>
  {/if}
</div>

<dialog class="settings-dialog" bind:this={settingsDialog} aria-labelledby="settings-title" oncancel={(event) => { event.preventDefault(); closeSettings(); }}>
  <header class="settings-head">
    <h2 id="settings-title">應用程式設定</h2>
    <button class="icon-button" type="button" onclick={closeSettings} aria-label="關閉應用程式設定" data-testid="close-settings"><X size={20} /></button>
  </header>
  <div class="settings-body">
    <details class="disclosure" bind:open={modelOpen} data-testid="model-settings">
      <summary><Cpu size={17} /> 本機 AI <ChevronDown size={16} /></summary>
      <ModelPanel controller={model} online={connected} />
    </details>
    {#if !active?.annotations.length}
      <details class="disclosure" data-testid="ai-levels">
        <summary><ListFilter size={17} /> AI 遮蔽等級 <ChevronDown size={16} /></summary>
        <PolicyControls {policy} {profiles} custom={customProfiles} profileId={currentProfile}
          onUpdate={updateLevel} onProfile={switchProfile} onSave={saveProfile} onRemove={removeProfile} />
      </details>
    {/if}
    <div class="settings-device">
      {#if installHelp}
        <p class="help-text" role="status">{install.platform === 'ios' ? '在瀏覽器的分享選單選擇「加入主畫面」。' : '在瀏覽器選單選擇「安裝應用程式」或「加入主畫面」。'}</p>
      {/if}
      <button class="button rail-action" type="button" onclick={installApp} disabled={install.installed} data-testid="install-app" aria-expanded={installHelp}>
        {#if install.installed}<Check size={17} /> 已安裝{:else}<ArrowDownToLine size={17} /> 安裝應用程式{/if}
      </button>
      <button class="button rail-action" type="button" onclick={() => clearDialog?.showModal()} disabled={clearingData || !workspace.loaded} data-testid="clear-device-data">
        <Trash2 size={17} /> 清除本機資料
      </button>
    </div>
  </div>
</dialog>

<dialog class="delete-dialog" bind:this={dialog} aria-labelledby="delete-title">
  <h2 id="delete-title">從工作區移除資料？</h2>
  <p class="help-text">會移除這個項目及其中的遮蔽調整。</p>
  <div>
    <button class="button bordered" type="button" onclick={() => dialog?.close()}>取消</button>
    <button class="button button-danger" type="button" onclick={deleteSource} data-testid="confirm-remove">移除</button>
  </div>
</dialog>

<dialog class="delete-dialog" bind:this={clearDialog} aria-labelledby="clear-local-title" oncancel={(event) => { if (clearingData) event.preventDefault(); }}>
  <h2 id="clear-local-title">清除此應用程式的本機資料？</h2>
  <p class="help-text">會移除工作區、隱私設定檔、模型檔案與離線資源。清除後須重新下載模型和離線資源。</p>
  <div>
    <button class="button bordered" type="button" disabled={clearingData} onclick={() => clearDialog?.close()}>取消</button>
    <button class="button button-danger" type="button" disabled={clearingData} onclick={clearLocalData} data-testid="confirm-clear-device-data">
      {clearingData ? '清除中…' : '清除資料'}
    </button>
  </div>
</dialog>
