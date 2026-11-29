<script lang="ts">
  import { onMount, tick } from 'svelte';
  import type { PageData } from './$types';
  import { clearLanguagePreference } from '#lib/i18n/preference.js';
  import { provideI18n } from '#lib/i18n/index.js';
  import LanguageMenu from '#lib/i18n/LanguageMenu.svelte';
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
  import { PlatformError } from '#lib/platform/errors.ts';
  import { validateImageFile } from '#lib/platform/image-files.ts';
  import { clearOfflineResources } from '#lib/platform/offline-cleanup.ts';
  import { countInvisibleFormatting, removeInvisibleFormatting } from '#lib/platform/text-format.ts';
  import { loadWorkspacePreference, saveWorkspacePreference, type StoredWorkspaceItem, type WorkspaceAnalysis } from '#lib/platform/workspace.ts';
  import { WorkspaceSession } from '#lib/workspace-session.svelte.ts';
  import {
    equalPolicies, maxDisclosureLevel,
    uniformPolicy, workspaceTitle, type PrivacyProfile,
  } from '#lib/workbench.ts';

  type Analysis = { id: string; status: 'running' | 'error' | 'cancelled' };
  type Theme = 'light' | 'dark' | 'system';
  type LocalMessage = () => string;
  let { data }: { data: PageData } = $props();
  const i18n = provideI18n(() => data.locale);
  const { t, formatDate, formatNumber } = i18n;
  const profiles = $derived<readonly PrivacyProfile[]>([
    { id: 'balanced', name: t('profile.balanced'), policy: DEFAULT_PRIVACY_POLICY },
    { id: 'maximum', name: t('profile.maximum'), policy: uniformPolicy(maxDisclosureLevel) },
  ]);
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
  let imageError = $state<LocalMessage>();
  let imageStatus = $state<'idle' | 'loading' | 'ready' | 'error'>('idle');
  let prepared = $state.raw<{ result: PrivacyInput; output: VerifiedOutput }>();
  let preparingOutput = $state(false);
  let outputError = $state(false);
  let actionBusy = $state(false);
  let notification = $state<LocalMessage>();
  let exportFeedback = $state<{ text: LocalMessage; failed?: boolean }>();
  let error = $state<LocalMessage>();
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
  const review = $derived(active && input && plan ? buildReviewRegions(i18n, input, active.annotations, active.overrides, plan) : []);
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
  const analysisReason = $derived(activeIssueCodes?.map((code) => t(`analysis.issue.${code}`)).join(t('common.listSeparator')));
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
      if (shared) notification = () => t('workspace.shareReceived');
      else if (arrival?.status === 'received') error = () => t('workspace.shareExpired');
      else if (arrival?.status === 'error') error = () => t('workspace.shareError');
      if (migrated) notification = () => t(migrated === 1 ? 'workspace.migratedOne' : 'workspace.migrated', { count: migrated });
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
    imageError = undefined;
    if (!file) return;
    let current = true;
    void imageAdapter.adapt(file).then((pixels) => {
      if (!current) return;
      decoded = { file, image: pixels };
      imageStatus = 'ready';
    }).catch((cause: unknown) => {
      if (!current) return;
      imageStatus = 'error';
      imageError = () => platformMessage(cause, 'error.image-open');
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
    error = undefined;
    if (compact) void tick().then(() => editorSurface?.focus());
  }

  function newText(value = '') {
    const blank = !value && workspace.items.find((item) =>
      item.kind === 'text' && !item.text && !workspace.savedIds.has(item.id));
    if (blank) workspace.select(blank.id);
    else workspace.addText(value);
    resetView('original');
    railOpen = false;
    error = undefined;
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
    notification = () => t('workspace.formatRemoved');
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

  function platformMessage(cause: unknown, fallback: string): string {
    if (!(cause instanceof PlatformError)) return t(fallback);
    const limit = cause.limit?.kind === 'bytes' ? i18n.formatBytes(cause.limit.value) : cause.limit?.value;
    return t(`error.${cause.code}`, { limit });
  }

  function importImages(files: readonly File[], fromClipboard = false) {
    if (!workspace.loaded || !files.length) return;
    const accepted: File[] = [];
    error = undefined;
    for (const file of files) {
      try { validateImageFile(file); accepted.push(file); }
      catch (cause) { error = () => platformMessage(cause, 'error.file-read'); }
    }
    if (!accepted.length) return;
    workspace.addImages(accepted, fromClipboard);
    resetView('edit');
    railOpen = false;
    notification = () => t(accepted.length === 1 ? 'workspace.importedOne' : 'workspace.imported', { count: accepted.length });
  }

  async function pasteImages() {
    try { importImages(await readClipboardImages(), true); }
    catch (cause) { error = () => platformMessage(cause, 'error.clipboard-permission'); }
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
      error = undefined;
    } catch { error = () => t('workspace.selectionError'); }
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
    error = undefined;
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
        if (await shareOutput(output)) exportFeedback = { text: () => t('output.shared') };
      } else if (action === 'copy') {
        await copyOutput(output);
        exportFeedback = { text: () => t('output.copied') };
      } else {
        downloadOutput(output);
        exportFeedback = { text: () => t('output.downloaded') };
      }
    } catch (cause) { exportFeedback = { text: () => platformMessage(cause, 'output.actionFailed'), failed: true }; }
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
    error = undefined;
    notification = undefined;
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
      catch { failures.push('settings.offlineAssets'); }
      try { await workspace.clear(); }
      catch { failures.push('settings.workspaceData'); }
      try { if (!await model.clear()) failures.push('settings.modelFiles'); }
      catch { failures.push('settings.modelFiles'); }
      if (failures.length) error = () => t('settings.clearFailure', { resources: failures.map((key) => t(key)).join(t('common.listSeparator')) });
      else {
        clearLanguagePreference();
        notification = () => t('settings.cleared');
      }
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
    titleValue = workspaceTitle(i18n, active);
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

<svelte:window
  onpaste={onPaste} ondragover={onDragOver} ondrop={onDrop} ondragend={() => (dragOver = false)}
  ononline={() => (connected = true)} onoffline={() => (connected = false)}
  onfocus={() => { if (stage === 'preview') workspace.synchronizeActive(); }}
  ondragleave={(event) => { if (!event.relatedTarget) dragOver = false; }} onkeydown={handleKey}
/>

<input class="sr-only" type="file" multiple accept={IMAGE_ACCEPT} aria-label={t('workspace.importInput')} tabindex="-1"
  data-testid="image-input" bind:this={fileInput}
  onchange={(event) => { importImages(Array.from(event.currentTarget.files ?? [])); event.currentTarget.value = ''; }} />

{#snippet analysisSummary()}
  <div class="analysis-summary" role="status" data-testid="analysis-state" data-status={analysisStatus}>
    {#if analysisStatus === 'running'}
      <span><strong>{t('analysis.finding')}</strong><small>{model.phase ? describeModelProgress(i18n, model.phase) : t('analysis.preparing')}</small></span>
      <button class="button bordered" type="button" onclick={() => model.cancel()} data-testid="analysis-cancel">{t('common.cancelAnalysis')}</button>
    {:else if analysisStatus === 'complete'}
      {@const count = active?.annotations.length ?? 0}
      <span>{count ? t(count === 1 ? 'analysis.completeOne' : 'analysis.completeCount', { count }) : t('analysis.empty')}</span>
    {:else if analysisStatus === 'incomplete'}
      <span><strong>{t('analysis.incomplete')}</strong>
        <small>{analysisReason ? t('analysis.incompleteReason', { reason: analysisReason }) : t('analysis.incompleteFallback')}</small></span>
    {:else if analysisStatus === 'cancelled'}<span>{t('analysis.cancelled')}</span>
    {:else if analysisStatus === 'error'}<span>{t('analysis.failed')}</span>
    {:else}<span>{t(stage === 'preview' ? 'analysis.notRunPreview' : 'analysis.notRun')}</span>{/if}
  </div>
{/snippet}

{#snippet workspaceFeedback()}
  {#if error}<p class="notice error-text" role="alert">{error()}</p>
  {:else if notification}<p class="notice" role="status">{notification()}</p>{/if}
  {#if workspace.conflict}
    <div class="notice feedback-row" role="alert" data-testid="workspace-conflict">
      <span>{t('workspace.conflict')}</span>
      <button class="icon-button" type="button" aria-label={t('workspace.dismissConflict')} onclick={() => (workspace.conflict = false)}><X size={16} /></button>
    </div>
  {/if}
{/snippet}

<div class="app-shell" class:rail-collapsed={railCollapsed} class:has-inspector={!!active && stage !== 'preview' && hasContent}>
  <header class="app-bar" inert={editorInert}>
    <div class="app-brand">
      <button class="icon-button rail-toggle" type="button" aria-label={railCollapsed || compact ? t('workspace.open') : t('workspace.collapse')}
        aria-controls="source-list" aria-expanded={compact ? railOpen : !railCollapsed} onclick={toggleRail} data-testid="rail-toggle">
        {#if compact}<Menu size={19} />{:else if railCollapsed}<PanelLeftOpen size={18} />{:else}<PanelLeftClose size={18} />{/if}
      </button>
      <span class="brand-mark" aria-hidden="true"></span><strong>Veilmetry</strong>
    </div>
    <div class="app-actions">
      {#if !connected}<span class="connection-label" role="status" data-testid="offline-state">{t('common.offline')}</span>{/if}
      <LanguageMenu />
      <button class="icon-button" type="button" onclick={toggleTheme} aria-label={effectiveTheme === 'dark' ? t('settings.light') : t('settings.dark')} title={t('settings.theme')} data-testid="theme-toggle">
        {#if effectiveTheme === 'dark'}<Sun size={18} />{:else}<Moon size={18} />{/if}
      </button>
      <button class="icon-button" type="button" onclick={(event) => openSettings(event)} aria-label={t('settings.title')} title={t('settings.title')} data-testid="open-settings"><Settings size={18} /></button>
    </div>
  </header>

  {#if compact && (railOpen || inspectorOpen)}
    <button class="panel-scrim" type="button" tabindex="-1" aria-label={t('common.closePanel')} onclick={closePanel}></button>
  {/if}

  <aside class="source-rail" class:panel-open={railOpen} id="source-list" tabindex="-1" bind:this={sourceList} aria-label={t('workspace.items')}
    inert={compact ? !railOpen : railCollapsed}>
    <div class="rail-head">
      <h2>{t('workspace.title')}</h2>
      <button class="icon-button mobile-only" type="button" onclick={closePanel} aria-label={t('workspace.close')}><X size={19} /></button>
    </div>
    {#if active || railOpen}
      <div class="rail-create">
        <button class="button bordered rail-action" type="button" disabled={!workspace.loaded} onclick={() => newText()} data-testid="mode-text"><Plus size={17} /> {t('workspace.newText')}</button>
        <button class="button rail-action" type="button" disabled={!workspace.loaded} onclick={() => fileInput?.click()} data-testid="mode-image"><ImageIcon size={16} /> {t('common.chooseImages')}</button>
        <button class="button rail-action" type="button" disabled={!workspace.loaded} onclick={pasteImages} data-testid="paste-images"><Clipboard size={16} /> {t('common.clipboardImages')}</button>
      </div>
    {/if}
    <div class="rail-list">
      {#each workspace.items as item (item.id)}
        {@const title = workspaceTitle(i18n, item)}
        <button class="workspace-item" class:current={item.id === workspace.activeId} type="button" aria-current={item.id === workspace.activeId ? 'true' : undefined}
          data-testid="workspace-item" data-kind={item.kind} onclick={() => switchSource(item)} title={`${title}\n${t('workspace.lastEdited', { date: formatDate(item.updatedAt) })}`}>
          {#if item.kind === 'text'}<FileText size={16} />{:else}<ImageIcon size={16} />{/if}
          <span class="item-name">{title}</span>
        </button>
      {:else}
        <p class="rail-empty">{workspace.loaded ? t('workspace.noItems') : t('workspace.loadingItems')}</p>
      {/each}
    </div>
  </aside>

  <main class="editor-workspace" class:dropping={dragOver} tabindex="-1" bind:this={editorSurface} inert={editorInert} aria-label={t('workspace.editor')}>
    {#if waitingUpdate}<p class="notice" role="status" data-testid="pwa-update">{t('workspace.update')}</p>{/if}
    {#if active}
      <div class="document-head">
        <div class="document-title">
          <span class="document-icon" aria-hidden="true">{#if active.kind === 'image'}<ImageIcon size={19} />{:else}<FileText size={19} />{/if}</span>
          <div class="document-name">
            {#if rename}
              <form class="rename-form" onsubmit={finishRename}>
                <input class="field" type="text" maxlength="100" bind:value={titleValue} aria-label={t('workspace.itemName')} data-testid="source-name"
                  onkeydown={(event) => { if (event.key === 'Escape') cancelRename(); }} />
                <button class="icon-button" type="submit" aria-label={t('workspace.saveName')}><Check size={17} /></button>
                <button class="icon-button" type="button" aria-label={t('workspace.cancelRename')} onclick={cancelRename}><X size={17} /></button>
              </form>
            {:else}<h1 title={workspaceTitle(i18n, active)} tabindex="-1">{workspaceTitle(i18n, active)}</h1>{/if}
            <p class="local-state" data-testid="workspace-state" data-status={workspace.storageError ? 'error' : workspace.pending ? 'saving' : workspace.activeSaved ? 'saved' : 'temporary'}>
              {#if workspace.storageError}<span class="error-text" role="alert">{t('workspace.storageError')}</span>
              {:else if workspace.pending}{t('workspace.saving')}
              {:else if workspace.activeSaved}{t('workspace.saved')}
              {:else}{t('workspace.sessionOnly')}{/if}
            </p>
          </div>
        </div>
        <details class="item-menu" bind:this={sourceMenu}>
          <summary class="button bordered" data-testid="source-menu">{t('workspace.item')} <ChevronDown size={15} /></summary>
          <div class="item-menu-popup">
            <button class="button rail-action" type="button" onclick={beginRename}><Pencil size={16} /> {t('workspace.rename')}</button>
            <button class="button rail-action" type="button" onclick={() => { workspace.toggleSave(); if (sourceMenu) sourceMenu.open = false; void tick().then(() => sourceMenu?.querySelector('summary')?.focus()); }}
              disabled={workspace.pending > 0 || clearingData} data-testid="toggle-source-save" aria-describedby="source-storage-note">
              {#if workspace.activeSaved}<X size={16} /> {t('workspace.unSave')}{:else}<ArrowDownToLine size={16} /> {t('workspace.save')}{/if}
            </button>
            <p id="source-storage-note" class="help-text">{t('workspace.saveHelp')}</p>
            <button class="button rail-action" type="button" onclick={askDelete} data-testid="source-remove"><Trash2 size={16} /> {t('workspace.remove')}</button>
          </div>
        </details>
      </div>
      {@render workspaceFeedback()}

      <section class="content-pane" aria-labelledby={stage === 'preview' ? 'preview-title' : 'edit-title'}>
        <header class="content-tools">
          {#if stage === 'preview'}
            <div class="content-title">
              <button class="button return-button" type="button" onclick={() => changeView(returnMode)} data-testid="view-edit"><ChevronLeft size={17} /> {t('editor.return')}</button>
              <h2 id="preview-title" tabindex="-1">{t('editor.preview')}</h2>
            </div>
          {:else}
            <div class="content-title"><h2 id="edit-title" tabindex="-1">{t('editor.editRedactions')}</h2></div>
          {/if}
          {#if workspace.canUndo || workspace.canRedo || active.overrides.length}
            <div class="history-tools" role="group" aria-label={t('editor.history')}>
              <button class="icon-button" type="button" aria-label={t('editor.undo')} title={t('editor.undoShortcut')} disabled={!workspace.canUndo} onclick={undo} data-testid="undo"><Undo2 size={18} /></button>
              <button class="icon-button" type="button" aria-label={t('editor.redo')} title={t('editor.redoShortcut')} disabled={!workspace.canRedo} onclick={redo} data-testid="redo"><Redo2 size={18} /></button>
              {#if active.overrides.length || stage === 'preview'}
                <button class="icon-button" type="button" aria-label={t('editor.reset')} title={t('editor.resetHelp')} disabled={!active.overrides.length} onclick={resetMasks} data-testid="reset-masks"><RotateCcw size={16} /></button>
              {/if}
            </div>
          {/if}
        </header>

        {#if invisibleCount}
          <div class="notice inline-notice feedback-row" data-testid="hidden-format-warning">
            <span role="status">{t(invisibleCount === 1 ? 'editor.hiddenOne' : 'editor.hiddenCount', { count: invisibleCount })}</span>
            <button class="button bordered" type="button" onclick={removeInvisibleCharacters} data-testid="remove-hidden-format">{t('editor.removeHidden')}</button>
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
              <span>{stage === 'original' ? t('editor.selectText') : t('editor.selectMarked')}</span>
              {#if stage === 'edit'}
                <button class="button" type="button" onclick={() => { changeView('original'); void tick().then(() => editorSurface?.querySelector('textarea')?.focus()); }} data-testid="view-original"><Pencil size={15} /> {t('editor.editOriginal')}</button>
              {:else if review.length}
                <button class="button" type="button" onclick={() => changeView('edit')} data-testid="review-text">{t('editor.review')}</button>
              {/if}
            </div>
            <TextEditor value={active.text} mode={stage} regions={textRegions} masks={plan?.kind === 'text' ? plan.regions : []} {selectedId}
              selectedSpan={selection?.kind === 'text' ? selection : undefined} onInput={editText} onSelection={selectText} onActivate={selectRegion} />
            {#if stage === 'edit' && review.length}
              <div class="mask-legend" aria-label={t('editor.textLegend')}>
                <span><i class="legend-masked" aria-hidden="true"></i> {t('common.outputMasked')}</span>
                <span><i class="legend-visible" aria-hidden="true"></i> {t('common.outputKept')}</span>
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
          <div class="empty-note"><p class="error-text" role="alert" data-testid="image-error">{imageError?.()}</p>
            <button class="button bordered" type="button" onclick={() => fileInput?.click()}>{t('editor.chooseAnother')}</button></div>
        {:else}<p class="empty-note" role="status">{t('editor.openingImage')}</p>{/if}

        {#if stage !== 'preview' && target}
          <div class="mask-toolbar">
            <span class="selection-label">{selection ? t('editor.rangeSelected') : selected?.masked ? t('editor.rangeMasked') : t('editor.rangeKept')}</span>
            <div class="mask-tools" role="group" aria-label={t('editor.selectionTools')}>
              <button type="button" class="button bordered" class:current={!selection && selected?.override?.mode === 'force-protect'}
                aria-pressed={!selection && selected?.override?.mode === 'force-protect'} onclick={() => applyMode('force-protect')} data-testid="manual-protect">{t('editor.protect')}</button>
              <button type="button" class="button bordered" class:current={!selection && selected?.override?.mode === 'force-reveal'}
                aria-pressed={!selection && selected?.override?.mode === 'force-reveal'} onclick={() => applyMode('force-reveal')} data-testid="manual-reveal">{t('editor.reveal')}</button>
              <button type="button" class="button" class:current={!selection && !!selected && (selected.override?.mode ?? 'auto') === 'auto'}
                aria-pressed={!selection && !!selected && (selected.override?.mode ?? 'auto') === 'auto'} onclick={() => applyMode('auto')} data-testid="manual-auto">{t('editor.auto')}</button>
              {#if selected && !selected.annotation}
                <button type="button" class="icon-button" aria-label={t('editor.removeRange')} title={t('editor.removeRange')} onclick={removeRegion} data-testid="region-remove"><Trash2 size={16} /></button>
              {/if}
            </div>
          </div>
        {/if}
      </section>

      {#if stage === 'preview'}
        <section class="preview-actions" aria-label={t('output.controls')}>
          <div class="preview-note">
            <p data-testid="preview-mask-state">{plan?.regions.length ? t('output.usesPreview') : t('output.unmasked')}</p>
            {@render analysisSummary()}
            {#if outputError}<p class="error-text" role="alert">{t('output.failed')}</p>
            {:else if preparingOutput}<p class="help-text" role="status">{t('output.preparing')}</p>{/if}
          </div>
          <div class="export-actions">
            {#if canCopy}<button class="button bordered" type="button" disabled={!outputReady || actionBusy} data-testid="copy-output" onclick={() => exportContent('copy')}><Copy size={16} /> {t('common.copy')}</button>{/if}
            <button class="button" class:button-primary={!canShare} class:bordered={canShare} type="button" disabled={!outputReady || actionBusy} data-testid="export" onclick={() => exportContent('download')}><ArrowDownToLine size={17} /> {t('common.download')}</button>
            {#if canShare}<button class="button button-primary" type="button" disabled={!outputReady || actionBusy} data-testid="share-output" onclick={() => exportContent('share')}><Share2 size={16} /> {t('common.share')}</button>{/if}
          </div>
          {#if exportFeedback}<p class="export-feedback" class:error-text={exportFeedback.failed} role={exportFeedback.failed ? 'alert' : 'status'}>{exportFeedback.text()}</p>{/if}
        </section>
        {#if refinementPlan === plan && outputReady && input?.kind === 'text' && plan?.kind === 'text' && plan.regions.length && textPreview}
          {#key plan}<TextRefinement source={input} {plan} redacted={textPreview} annotations={active.annotations} {model} />{/key}
        {/if}
      {:else if hasContent}
        <div class="review-step">
          <div class="review-copy">
            {@render analysisSummary()}
            {#if analysisStatus !== 'running'}
              {#if model.state === 'unavailable'}<p class="help-text">{t('model.manualOnly')}</p>
              {:else if model.state === 'idle' && !canPrepare}<p class="help-text">{t('model.offlineManual')}</p>
              {:else if model.state === 'idle'}<p class="help-text">{t('model.optional')}</p>
              {:else if model.state === 'loading'}<p class="help-text">{t('model.progressManual', { progress: describeModelProgress(i18n, model.phase) })}</p>{/if}
            {/if}
          </div>
          <div class="analysis-actions">
            {#if canAnalyze}
              <button class="button bordered" type="button" data-testid="analysis-start" onclick={analyze}><ScanLine size={17} /> {analysisStatus === 'not-run' ? t('model.analyze') : t('model.analyzeAgain')}</button>
            {:else if canPrepare || model.state === 'loading'}
              <button class="button bordered" type="button" onclick={(event) => openSettings(event, true)} data-testid="open-model"><Cpu size={17} /> {model.state === 'loading' ? t('model.showProgress') : model.storage?.complete ? t('model.openCached') : t('model.prepare')}</button>
            {/if}
          </div>
        </div>
        {#if (image && selectedRegion?.kind !== 'image-quad') || selectedRegion?.kind === 'text'}
          <details class="advanced" data-testid="advanced-coordinates">
            <summary>{t('editor.advanced')}</summary>
            <div class="coordinates">
              {#if image}
                <label>X<input class="field" type="number" min="0" step="1" bind:value={first} data-testid="image-rect-x" /></label>
                <label>Y<input class="field" type="number" min="0" step="1" bind:value={second} data-testid="image-rect-y" /></label>
                <label>{t('editor.width')}<input class="field" type="number" min="1" step="1" bind:value={third} data-testid="image-rect-width" /></label>
                <label>{t('editor.height')}<input class="field" type="number" min="1" step="1" bind:value={fourth} data-testid="image-rect-height" /></label>
              {:else}
                <label>{t('editor.start')}<input class="field" type="number" min="0" step="1" bind:value={first} data-testid="text-span-start" /></label>
                <label>{t('editor.end')}<input class="field" type="number" min="1" step="1" bind:value={second} data-testid="text-span-end" /></label>
              {/if}
              <button type="button" class="button bordered" disabled={!numericRegion} onclick={updateCoordinates} data-testid="apply-coordinates">{selected ? t('editor.update') : t('editor.select')}</button>
            </div>
          </details>
        {/if}
        <nav class="next-step" aria-label={t('editor.next')}>
          <button class="button bordered mobile-only" type="button" aria-controls="privacy-inspector" aria-expanded={inspectorOpen} onclick={showInspector} data-testid="open-inspector"><ListFilter size={17} /> {t('editor.regions')}{#if review.length} · {formatNumber(review.length)}{/if}</button>
          <button class="button button-primary" type="button" onclick={() => changeView('preview')} data-testid="view-preview">{t('editor.openPreview')} <ArrowRight size={17} /></button>
        </nav>
      {/if}
    {:else}
      {@render workspaceFeedback()}
      {#if workspace.storageError}
        <p class="notice error-text" role="alert">{t('workspace.loadError')}</p>
      {/if}
      <section class="workspace-empty" data-testid="workspace-empty">
        <div class="empty-inner">
          <h1 tabindex="-1">{workspace.loaded ? t('workspace.startHeading') : t('workspace.opening')}</h1>
          {#if workspace.loaded}
            <p>{t('workspace.startHelp')}</p>
            <div class="start-actions">
              <button class="button button-primary" type="button" onclick={() => newText()} data-testid="start-text"><FileText size={18} /> {t('workspace.startText')}</button>
              <button class="button bordered" type="button" onclick={() => fileInput?.click()} data-testid="start-image"><ImageIcon size={18} /> {t('common.chooseImages')}</button>
            </div>
            <div class="secondary-start">
              <button type="button" class="button" onclick={pasteImages}><Clipboard size={15} /> {t('common.clipboardImages')}</button>
              <button type="button" class="button" onclick={() => newText(t('workspace.exampleText'))}>{t('workspace.tryExample')}</button>
            </div>
            {#if !touch}<p class="drop-hint">{t('workspace.dropHere')}</p>{/if}
          {/if}
        </div>
      </section>
    {/if}
  </main>

  {#if active && hasContent && stage !== 'preview'}
    <aside class="privacy-inspector" class:panel-open={inspectorOpen} id="privacy-inspector" tabindex="-1" bind:this={inspectorSurface}
      inert={compact && !inspectorOpen} aria-label={t('editor.sensitive')}>
      <header class="inspector-head">
        <h2>{t('editor.sensitive')}</h2><span class="rail-count" data-testid="region-count">{formatNumber(review.length)}</span>
        <button class="icon-button mobile-only" type="button" onclick={closePanel} aria-label={t('editor.closeInspector')} data-testid="close-inspector"><X size={19} /></button>
      </header>
      <section class="inspector-section" aria-label={t('editor.regionList')}>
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
                    <strong title={entry.label}>{entry.region.kind === 'text' ? entry.label : entry.annotation?.id.startsWith('ocr:') ? t('editor.imageText', { count: index + 1 }) : t('editor.imageRegion', { count: index + 1 })}</strong>
                    <small>{entry.annotation ? t('editor.annotationSource', { categories: annotationLabels(i18n, entry.annotation).join(t('common.listSeparator')) }) : t('common.manual')}{entry.annotation && entry.override ? ` · ${t('editor.adjusted')}` : ''}</small>
                  </span>
                  <span class="region-state" class:masked={entry.masked}>{entry.maskState === 'partial' ? t('editor.partial') : entry.masked ? t('editor.masked') : t('editor.unmasked')}</span>
                </button>
              </li>
            {/each}
          </ul>
        {:else}
          <p class="help-text">{active.kind === 'image' ? t('editor.emptyRegionsImage') : t('editor.emptyRegionsText')}</p>
        {/if}
      </section>
      {#if active.annotations.length}
        <details class="inspector-levels disclosure" data-testid="ai-levels">
          <summary>{t('policy.levels')} <ChevronDown size={15} /></summary>
          <PolicyControls {policy} {profiles} custom={customProfiles} profileId={currentProfile}
            onUpdate={updateLevel} onProfile={switchProfile} onSave={saveProfile} onRemove={removeProfile} />
        </details>
      {/if}
    </aside>
  {/if}
</div>

<dialog class="settings-dialog" bind:this={settingsDialog} aria-labelledby="settings-title" oncancel={(event) => { event.preventDefault(); closeSettings(); }}>
  <header class="settings-head">
    <h2 id="settings-title">{t('settings.title')}</h2>
    <button class="icon-button" type="button" onclick={closeSettings} aria-label={t('settings.close')} data-testid="close-settings"><X size={20} /></button>
  </header>
  <div class="settings-body">
    <details class="disclosure" bind:open={modelOpen} data-testid="model-settings">
      <summary><Cpu size={17} /> {t('common.localAi')} <ChevronDown size={16} /></summary>
      <ModelPanel controller={model} online={connected} />
    </details>
    {#if !active?.annotations.length}
      <details class="disclosure" data-testid="ai-levels">
        <summary><ListFilter size={17} /> {t('policy.levels')} <ChevronDown size={16} /></summary>
        <PolicyControls {policy} {profiles} custom={customProfiles} profileId={currentProfile}
          onUpdate={updateLevel} onProfile={switchProfile} onSave={saveProfile} onRemove={removeProfile} />
      </details>
    {/if}
    <div class="settings-device">
      {#if installHelp}
        <p class="help-text" role="status">{install.platform === 'ios' ? t('settings.installIos') : t('settings.installBrowser')}</p>
      {/if}
      <button class="button rail-action" type="button" onclick={installApp} disabled={install.installed} data-testid="install-app" aria-expanded={installHelp}>
        {#if install.installed}<Check size={17} /> {t('settings.installed')}{:else}<ArrowDownToLine size={17} /> {t('settings.install')}{/if}
      </button>
      <button class="button rail-action" type="button" onclick={() => clearDialog?.showModal()} disabled={clearingData || !workspace.loaded} data-testid="clear-device-data">
        <Trash2 size={17} /> {t('settings.clear')}
      </button>
    </div>
  </div>
</dialog>

<dialog class="delete-dialog" bind:this={dialog} aria-labelledby="delete-title">
  <h2 id="delete-title">{t('workspace.removeConfirm')}</h2>
  <p class="help-text">{t('workspace.removeHelp')}</p>
  <div>
    <button class="button bordered" type="button" onclick={() => dialog?.close()}>{t('common.cancel')}</button>
    <button class="button button-danger" type="button" onclick={deleteSource} data-testid="confirm-remove">{t('common.remove')}</button>
  </div>
</dialog>

<dialog class="delete-dialog" bind:this={clearDialog} aria-labelledby="clear-local-title" oncancel={(event) => { if (clearingData) event.preventDefault(); }}>
  <h2 id="clear-local-title">{t('settings.clearConfirm')}</h2>
  <p class="help-text">{t('settings.clearHelp')}</p>
  <div>
    <button class="button bordered" type="button" disabled={clearingData} onclick={() => clearDialog?.close()}>{t('common.cancel')}</button>
    <button class="button button-danger" type="button" disabled={clearingData} onclick={clearLocalData} data-testid="confirm-clear-device-data">
      {clearingData ? t('settings.clearing') : t('settings.clearAction')}
    </button>
  </div>
</dialog>
