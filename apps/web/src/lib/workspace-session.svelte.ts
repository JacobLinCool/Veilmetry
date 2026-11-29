import type { PrivacyAnnotation, PrivacyOverride } from '@veilmetry/privacy-core';
import { mergeVerifiedFindings } from '#lib/review.ts';
import {
  claimLegacyWorkspaceItems, clearWorkspaceData, deleteWorkspaceItem, loadWorkspaceItem, loadWorkspaceItems,
  loadWorkspacePreference, purgeExpiredShares, saveWorkspaceItem, saveWorkspacePreference, takeWorkspaceShare,
  watchWorkspaceChanges, WorkspaceConflict, type StoredWorkspaceItem, type WorkspaceAnalysis,
} from '#lib/platform/workspace.ts';

type EditSnapshot = readonly PrivacyOverride[];
type History = { undo: readonly EditSnapshot[]; redo: readonly EditSnapshot[] };
const emptyHistory: History = { undo: [], redo: [] };
const noAnalysis = { status: 'not-run' } as const;
const activeItemKey = 'active-item';

export class WorkspaceSession {
  items = $state.raw<readonly StoredWorkspaceItem[]>([]);
  activeId = $state<string>();
  loaded = $state(false);
  storageError = $state(false);
  conflict = $state(false);
  pending = $state(0);
  savedIds = $state.raw<ReadonlySet<string>>(new Set());
  private histories = $state.raw(new Map<string, History>());
  private syncing = $state.raw<ReadonlySet<string>>(new Set());
  private committed = new Map<string, string>();
  private operations = new Map<string, Promise<void>>();
  private syncRequests = new Map<string, object>();
  private generation = 0;
  private onActiveChange?: (before: StoredWorkspaceItem, after: StoredWorkspaceItem | undefined) => void;

  get active(): StoredWorkspaceItem | undefined {
    return this.items.find(({ id }) => id === this.activeId);
  }

  get canUndo(): boolean { return this.history.undo.length > 0; }
  get canRedo(): boolean { return this.history.redo.length > 0; }
  get syncingActive(): boolean { return !!this.activeId && this.syncing.has(this.activeId); }
  get activeSaved(): boolean { return !!this.activeId && this.savedIds.has(this.activeId); }

  private get history(): History {
    return this.activeId ? this.histories.get(this.activeId) ?? emptyHistory : emptyHistory;
  }

  async open(shareToken?: string): Promise<{ shared: number; migrated: number }> {
    const [items, preferred, legacy, incoming, prune] = await Promise.allSettled([
      loadWorkspaceItems(), loadWorkspacePreference<string>(activeItemKey), claimLegacyWorkspaceItems(),
      shareToken ? takeWorkspaceShare(shareToken) : Promise.resolve([]), purgeExpiredShares(),
    ]);
    this.storageError = [items, preferred, legacy, incoming, prune].some(({ status }) => status === 'rejected');
    const saved = items.status === 'fulfilled' ? items.value : [];
    const migrated = legacy.status === 'fulfilled' ? legacy.value : [];
    const shared = incoming.status === 'fulfilled' ? incoming.value : [];
    this.items = [...shared, ...migrated, ...saved];
    this.committed = new Map(saved.map(({ id, revision }) => [id, revision]));
    this.savedIds = new Set(this.committed.keys());
    const selected = preferred.status === 'fulfilled' ? preferred.value : undefined;
    this.activeId = shared[0]?.id ?? migrated[0]?.id ?? saved.find(({ id }) => id === selected)?.id ?? saved[0]?.id;
    this.loaded = true;
    return { shared: shared.length, migrated: migrated.length };
  }

  watch(onActiveChange: (before: StoredWorkspaceItem, after: StoredWorkspaceItem | undefined) => void, onClear: () => void): () => void {
    this.onActiveChange = onActiveChange;
    const stop = watchWorkspaceChanges((ids) => {
      for (const id of ids) void this.refresh(id);
    }, () => {
      this.reset();
      onClear();
    });
    return () => { this.onActiveChange = undefined; stop(); };
  }

  synchronizeActive(): void {
    const id = this.activeId;
    if (id && this.committed.has(id)) void this.refresh(id);
  }

  addText(text = ''): void {
    const item: StoredWorkspaceItem = {
      id: crypto.randomUUID(), revision: crypto.randomUUID(), kind: 'text', title: '', text, updatedAt: Date.now(),
      generatedTitle: { kind: text ? 'example-text' : 'untitled-text' },
      analysis: noAnalysis, annotations: [], overrides: [],
    };
    this.items = [item, ...this.items];
    this.select(item.id);
  }

  addImages(files: readonly File[], fromClipboard: boolean): void {
    const timestamp = Date.now();
    const added: StoredWorkspaceItem[] = files.map((file, index) => ({
      id: crypto.randomUUID(), revision: crypto.randomUUID(), kind: 'image', title: fromClipboard ? '' : file.name, file,
      generatedTitle: fromClipboard
        ? { kind: 'clipboard-image', count: index + 1, extension: file.type.split('/')[1] }
        : file.name ? undefined : { kind: 'untitled-image' },
      updatedAt: timestamp - index, analysis: noAnalysis, annotations: [], overrides: [],
    }));
    const first = added[0];
    if (!first) return;
    this.items = [...added, ...this.items];
    this.select(first.id);
  }

  select(id: string | undefined): void {
    this.activeId = id;
    if (id && this.savedIds.has(id)) this.write(saveWorkspacePreference(activeItemKey, id));
  }

  toggleSave(): void {
    const item = this.active;
    if (!item || this.operations.has(item.id)) return;
    this.conflict = false;
    if (this.savedIds.has(item.id)) {
      this.setSaved(item.id, false);
      this.queue(item.id, async () => {
        const expected = this.committed.get(item.id);
        if (!expected) return;
        try { await deleteWorkspaceItem(item.id, expected); }
        catch (error) {
          this.setSaved(item.id, true);
          throw error;
        }
        this.committed.delete(item.id);
      });
    } else {
      this.setSaved(item.id, true);
      this.store(item, true);
    }
  }

  remove(id: string): void {
    const index = this.items.findIndex((item) => item.id === id);
    if (index < 0) return;
    this.items = this.items.filter((item) => item.id !== id);
    this.setHistory(id, undefined);
    if (this.activeId === id) this.select(this.items[index]?.id ?? this.items[index - 1]?.id);
    if (!this.savedIds.has(id) && !this.committed.has(id)) return;
    this.setSaved(id, false);
    this.queue(id, async () => {
      const revision = this.committed.get(id);
      if (revision) await deleteWorkspaceItem(id, revision);
      this.committed.delete(id);
    });
  }

  rename(title: string): void {
    const active = this.active;
    const name = title.trim();
    if (active && name && active.title !== name) this.replace({ ...active, title: name, generatedTitle: undefined });
  }

  changeText(text: string): void {
    const active = this.active;
    if (active?.kind !== 'text' || active.text === text) return;
    this.setHistory(active.id, undefined);
    this.replace({ ...active, text, analysis: noAnalysis, annotations: [], overrides: [] });
  }

  applyAnalysis(source: StoredWorkspaceItem, annotations: readonly PrivacyAnnotation[], analysis: WorkspaceAnalysis): boolean {
    const current = this.items.find(({ id }) => id === source.id);
    if (!current || current.kind !== source.kind) return false;
    if (current.kind === 'text' && source.kind === 'text' && current.text !== source.text) return false;
    // An incomplete rerun may add verified findings, but never erase prior findings it failed to re-examine.
    const applied = analysis.status === 'incomplete'
      ? mergeVerifiedFindings(current.annotations, annotations)
      : annotations;
    this.replace({ ...current, annotations: applied, analysis });
    return true;
  }

  edit(overrides: EditSnapshot): void {
    const active = this.active;
    if (!active || overrides === active.overrides) return;
    this.setHistory(active.id, { undo: [...this.history.undo.slice(-99), active.overrides], redo: [] });
    this.replace({ ...active, overrides });
  }

  undo(): void {
    const active = this.active;
    const { undo, redo } = this.history;
    const previous = undo.at(-1);
    if (!active || !previous) return;
    this.setHistory(active.id, { undo: undo.slice(0, -1), redo: [...redo, active.overrides] });
    this.replace({ ...active, overrides: previous });
  }

  redo(): void {
    const active = this.active;
    const { undo, redo } = this.history;
    const next = redo.at(-1);
    if (!active || !next) return;
    this.setHistory(active.id, { undo: [...undo, active.overrides], redo: redo.slice(0, -1) });
    this.replace({ ...active, overrides: next });
  }

  async clear(): Promise<void> {
    await Promise.allSettled(this.operations.values());
    try { await clearWorkspaceData(); }
    finally { this.reset(); }
  }

  private reset(): void {
    this.generation += 1;
    this.items = [];
    this.activeId = undefined;
    this.histories = new Map();
    this.savedIds = new Set();
    this.committed.clear();
    this.operations.clear();
    this.syncRequests.clear();
    this.syncing = new Set();
    this.conflict = false;
    this.storageError = false;
  }

  private setSaved(id: string, retained: boolean): void {
    if (this.savedIds.has(id) === retained) return;
    const next = new Set(this.savedIds);
    if (retained) next.add(id);
    else next.delete(id);
    this.savedIds = next;
  }

  private replace(value: StoredWorkspaceItem): void {
    const item = { ...value, updatedAt: Date.now(), revision: crypto.randomUUID() };
    this.items = this.items.map((current) => current.id === item.id ? item : current);
    if (this.savedIds.has(item.id)) this.store(item);
  }

  private store(item: StoredWorkspaceItem, insert = false): void {
    const generation = this.generation;
    this.queue(item.id, async () => {
      const expected = this.committed.get(item.id);
      if (!this.savedIds.has(item.id) || (!insert && !expected)) return;
      try { await saveWorkspaceItem(item, expected); }
      catch (error) {
        if (insert && generation === this.generation) this.setSaved(item.id, false);
        throw error;
      }
      if (generation !== this.generation) return;
      this.committed.set(item.id, item.revision);
      if (insert && this.activeId === item.id) this.write(saveWorkspacePreference(activeItemKey, item.id));
    });
  }

  private queue(id: string, task: () => Promise<void>): void {
    const previous = this.operations.get(id) ?? Promise.resolve();
    const generation = this.generation;
    const operation = previous.catch(() => undefined).then(() => generation === this.generation ? task() : undefined);
    this.operations.set(id, operation);
    this.write(operation.catch(async (cause) => {
      if (generation !== this.generation) return;
      if (!(cause instanceof WorkspaceConflict)) throw cause;
      this.conflict = true;
      if (this.operations.get(id) === operation) await this.refresh(id);
    }).finally(() => {
      if (this.operations.get(id) === operation) this.operations.delete(id);
    }));
  }

  private async refresh(id: string): Promise<void> {
    const request = {};
    this.syncRequests.set(id, request);
    this.syncing = new Set([...this.syncing, id]);
    try {
      let pending = this.operations.get(id);
      while (pending) {
        await pending.catch(() => undefined);
        const latest = this.operations.get(id);
        if (latest === pending) break;
        pending = latest;
      }
      if (this.syncRequests.get(id) !== request) return;
      const before = this.items.find((item) => item.id === id);
      const saved = await loadWorkspaceItem(id);
      if (this.syncRequests.get(id) !== request) return;
      const current = this.items.find((item) => item.id === id);
      if (current?.revision !== before?.revision) {
        void this.refresh(id);
        return;
      }
      const committed = this.committed.get(id);
      if (!saved && !committed) return;
      if (saved?.revision === committed && current?.revision !== saved?.revision) return;
      if (saved) this.committed.set(id, saved.revision);
      else this.committed.delete(id);
      this.setSaved(id, !!saved);
      if (current?.revision === saved?.revision) return;
      this.setHistory(id, undefined);
      const wasActive = this.activeId === id;
      if (saved) {
        this.items = current ? this.items.map((item) => item.id === id ? saved : item) : [saved, ...this.items];
      } else {
        this.items = this.items.filter((item) => item.id !== id);
        if (wasActive) this.select(this.items[0]?.id);
      }
      if (wasActive && current) this.onActiveChange?.(current, saved);
    } catch {
      this.storageError = true;
    } finally {
      if (this.syncRequests.get(id) === request) {
        this.syncRequests.delete(id);
        this.syncing = new Set([...this.syncing].filter((entry) => entry !== id));
      }
    }
  }

  private setHistory(id: string, history: History | undefined): void {
    const histories = new Map(this.histories);
    if (history) histories.set(id, history);
    else histories.delete(id);
    this.histories = histories;
  }

  private write(work: Promise<unknown>): void {
    this.pending += 1;
    const generation = this.generation;
    void work.catch(() => { if (generation === this.generation) this.storageError = true; }).finally(() => { this.pending -= 1; });
  }
}
