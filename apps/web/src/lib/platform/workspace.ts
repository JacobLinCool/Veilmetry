import type { LfmAnalysisReport } from '@veilmetry/model-lfm';
import type { PrivacyAnnotation, PrivacyOverride } from '@veilmetry/privacy-core';

export type WorkspaceAnalysis =
  | { readonly status: 'not-run' | 'complete' }
  | { readonly status: 'incomplete'; readonly issueCount: number; readonly issueCodes?: readonly LfmAnalysisReport['issues'][number]['code'][] };

type WorkspaceSource = { kind: 'text'; text: string } | { kind: 'image'; file: File };
export type GeneratedWorkspaceTitle =
  | { kind: 'untitled-text' | 'untitled-image' | 'shared-text' | 'shared-image' | 'example-text' }
  | { kind: 'clipboard-image'; count: number; extension: string };

type WorkspaceRecord = {
  id: string;
  revision: string;
  title: string;
  generatedTitle?: GeneratedWorkspaceTitle;
  updatedAt: number;
  analysis: WorkspaceAnalysis;
  annotations: readonly PrivacyAnnotation[];
  overrides: readonly PrivacyOverride[];
};
export type StoredWorkspaceItem = WorkspaceRecord & WorkspaceSource;
type LegacyWorkspaceItem = Omit<WorkspaceRecord, 'analysis' | 'revision'> & WorkspaceSource;

const databaseName = 'veilmetry-workspace';
const changeChannelName = 'veilmetry-workspace-changes';
const workspaceStores = ['items', 'saved-items', 'preferences', 'share-inbox'] as const;
type WorkspaceStore = (typeof workspaceStores)[number];
type ChangeMessage = readonly string[] | 'clear';
let connection: Promise<IDBDatabase> | undefined;
let changeChannel: BroadcastChannel | undefined;
const watchers = new Set<(change: ChangeMessage) => void>();
const shareLifetime = 3 * 60 * 1000;
type InboxEntry = { readonly token: string; readonly expiresAt: number; readonly items: readonly StoredWorkspaceItem[] };

export class WorkspaceConflict extends Error {
  constructor(readonly itemId: string) {
    super('The item changed in another tab.');
    this.name = 'WorkspaceConflict';
  }
}

function openChangeChannel(): BroadcastChannel | undefined {
  if (typeof BroadcastChannel === 'undefined') return;
  try { return new BroadcastChannel(changeChannelName); }
  catch { return undefined; }
}

function notifyWorkspaceChanges(change: ChangeMessage): void {
  const channel = changeChannel ?? openChangeChannel();
  if (!channel) return;
  try { channel.postMessage(change); }
  finally { if (channel !== changeChannel) channel.close(); }
}

export function watchWorkspaceChanges(onChange: (ids: readonly string[]) => void, onClear?: () => void): () => void {
  if (!changeChannel) {
    changeChannel = openChangeChannel();
    if (!changeChannel) return () => undefined;
    changeChannel.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (data !== 'clear' && (!Array.isArray(data) || !data.length || !data.every((id) => typeof id === 'string'))) return;
      for (const watcher of watchers) watcher(data);
    };
  }
  const watcher = (change: ChangeMessage) => change === 'clear' ? onClear?.() : onChange(change);
  watchers.add(watcher);
  return () => {
    watchers.delete(watcher);
    if (!watchers.size) {
      changeChannel?.close();
      changeChannel = undefined;
    }
  };
}

function openWorkspace(): Promise<IDBDatabase> {
  if (connection) return connection;
  const opened = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(databaseName, 2);
    let blocked = false;
    request.onblocked = () => {
      blocked = true;
      reject(new Error('Close other workspace tabs to finish updating local data.'));
    };
    request.onupgradeneeded = ({ oldVersion }) => {
      const database = request.result;
      if (oldVersion === 0) {
        database.createObjectStore('items', { keyPath: 'id' });
        database.createObjectStore('preferences');
      }
      if (oldVersion < 2) {
        database.createObjectStore('saved-items', { keyPath: 'id' });
        database.createObjectStore('share-inbox', { keyPath: 'token' }).createIndex('expiresAt', 'expiresAt');
      }
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      if (blocked) { database.close(); return; }
      database.onclose = () => { if (connection === opened) connection = undefined; };
      database.onversionchange = () => {
        database.close();
        if (connection === opened) connection = undefined;
      };
      resolve(database);
    };
  });
  connection = opened;
  void opened.catch(() => { if (connection === opened) connection = undefined; });
  return opened;
}

async function transact<T>(
  name: WorkspaceStore,
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const database = await openWorkspace();
  const transaction = database.transaction(name, mode);
  return new Promise((resolve, reject) => {
    transaction.onabort = () => reject(transaction.error ?? new Error('Could not access the local workspace.'));
    try {
      const request = action(transaction.objectStore(name));
      transaction.oncomplete = () => resolve(request.result);
    } catch (error) {
      transaction.abort();
      reject(error);
    }
  });
}

export async function loadWorkspaceItems(): Promise<StoredWorkspaceItem[]> {
  const items = await transact<StoredWorkspaceItem[]>('saved-items', 'readonly', (store) => store.getAll());
  return items.sort((first, second) => second.updatedAt - first.updatedAt || first.id.localeCompare(second.id));
}

export async function claimLegacyWorkspaceItems(): Promise<StoredWorkspaceItem[]> {
  const old = await transact<LegacyWorkspaceItem[]>('items', 'readwrite', (store) => {
    const pending = store.getAll();
    pending.onsuccess = () => { store.clear(); };
    return pending;
  });
  return old.map((item): StoredWorkspaceItem => ({
    ...item,
    revision: crypto.randomUUID(),
    analysis: { status: item.annotations.length ? 'complete' : 'not-run' },
  }))
    .sort((first, second) => second.updatedAt - first.updatedAt || first.id.localeCompare(second.id));
}

export function loadWorkspaceItem(id: string): Promise<StoredWorkspaceItem | undefined> {
  return transact('saved-items', 'readonly', (store) => store.get(id));
}

async function editIfCurrent(
  id: string,
  expectedRevision: string | undefined,
  edit: (store: IDBObjectStore) => void,
): Promise<void> {
  const database = await openWorkspace();
  const transaction = database.transaction('saved-items', 'readwrite');
  const store = transaction.objectStore('saved-items');
  return new Promise((resolve, reject) => {
    let failure: unknown;
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('Could not access the local workspace.'));
    const request = store.get(id);
    request.onsuccess = () => {
      const current = request.result as StoredWorkspaceItem | undefined;
      const matches = expectedRevision === undefined ? current === undefined : current?.revision === expectedRevision;
      if (!matches) {
        failure = new WorkspaceConflict(id);
        transaction.abort();
        return;
      }
      try { edit(store); }
      catch (error) {
        failure = error;
        transaction.abort();
      }
    };
  });
}

export async function saveWorkspaceItem(item: StoredWorkspaceItem, expectedRevision?: string): Promise<void> {
  if (!item.revision || item.revision === expectedRevision) throw new TypeError('Workspace updates require a new revision.');
  await editIfCurrent(item.id, expectedRevision, (store) => { store.put(item); });
  notifyWorkspaceChanges([item.id]);
}

export async function deleteWorkspaceItem(id: string, expectedRevision: string): Promise<void> {
  if (!expectedRevision) throw new TypeError('Item removal requires a revision.');
  await editIfCurrent(id, expectedRevision, (store) => { store.delete(id); });
  notifyWorkspaceChanges([id]);
}

export function loadWorkspacePreference<T>(key: string): Promise<T | undefined> {
  return transact('preferences', 'readonly', (store) => store.get(key));
}

export async function saveWorkspacePreference<T>(key: string, value: T): Promise<void> {
  await transact('preferences', 'readwrite', (store) => store.put(value, key));
}

export async function purgeExpiredShares(now = Date.now()): Promise<void> {
  await transact('share-inbox', 'readwrite', (store) => {
    const request = store.index('expiresAt').openKeyCursor(IDBKeyRange.upperBound(now));
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      store.delete(cursor.primaryKey);
      cursor.continue();
    };
    return request;
  });
}

export async function stageWorkspaceShare(items: readonly StoredWorkspaceItem[], canStage: () => boolean): Promise<string> {
  const now = Date.now();
  const token = crypto.randomUUID();
  const entry: InboxEntry = { token, expiresAt: now + shareLifetime, items };
  await purgeExpiredShares(now);
  await transact('share-inbox', 'readwrite', (store) => {
    if (!canStage()) throw new Error('The application is clearing local data.');
    return store.add(entry);
  });
  return token;
}

export async function takeWorkspaceShare(token: string): Promise<readonly StoredWorkspaceItem[]> {
  const entry = await transact<InboxEntry | undefined>('share-inbox', 'readwrite', (store) => {
    const read = store.get(token);
    read.onsuccess = () => { if (read.result) store.delete(token); };
    return read;
  });
  return entry && entry.expiresAt > Date.now() ? entry.items : [];
}

export async function clearWorkspaceData(): Promise<void> {
  const database = await openWorkspace();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction([...workspaceStores], 'readwrite');
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('Could not clear the local workspace.'));
    for (const store of workspaceStores) transaction.objectStore(store).clear();
  });
  notifyWorkspaceChanges('clear');
}
