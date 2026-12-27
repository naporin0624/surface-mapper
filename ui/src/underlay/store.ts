import type { MappingRename } from '../mapping-key';
import { createRenameLog } from './rename-log';

export type UnderlaySettings = { visible: boolean; opacity: number };
export type StoredUnderlay = UnderlaySettings & { blob: Blob };

/** A Mapping name is only unique within one scene collection of one OBS; a null collection could not be named. */
export type UnderlayKey = { url: string; collection: string | null; source: string };

/** IndexedDB keys cannot hold null, so an unnamed collection is a shorter key; a bare name is a legacy key. */
export const recordKey = ({ url, collection, source }: UnderlayKey): string[] => (collection === null ? [url, source] : [url, collection, source]);

/** Persistence for the editor-only underlay image. Every method may reject. */
export type UnderlayStore = {
  load: (key: UnderlayKey) => Promise<StoredUnderlay | null>;
  saveImage: (key: UnderlayKey, value: StoredUnderlay) => Promise<void>;
  saveSettings: (key: UnderlayKey, settings: UnderlaySettings) => Promise<void>;
  remove: (key: UnderlayKey) => Promise<void>;
  /** What was stored under the new name is replaced, also by nothing. */
  rename: (rename: MappingRename) => Promise<void>;
};

const DB_NAME = 'surface-mapper';
const DB_VERSION = 2;
const IMAGES = 'underlay-images';
const SETTINGS = 'underlay-settings';
/** Kept in place of the settings so that a removed image does not fall back to the legacy one. */
const REMOVED = { removed: true };
const DEFAULT_SETTINGS: UnderlaySettings = { visible: true, opacity: 0.6 };

const settle = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.addEventListener('success', () => resolve(request.result));
    request.addEventListener('error', () => reject(request.error ?? new Error('IndexedDB request failed')));
  });

/** Resolves only when the transaction commits, so quota and commit failures reject. */
const committed = (tx: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    tx.addEventListener('complete', () => resolve());
    tx.addEventListener('error', () => reject(tx.error ?? new Error('IndexedDB transaction failed')));
    tx.addEventListener('abort', () => reject(tx.error ?? new Error('IndexedDB transaction aborted')));
  });

const openDatabase = (factory: IDBFactory): Promise<IDBDatabase> => {
  const request = factory.open(DB_NAME, DB_VERSION);
  request.addEventListener('upgradeneeded', () => {
    const names = request.result.objectStoreNames;
    [IMAGES, SETTINGS].filter((name) => !names.contains(name)).forEach((name) => request.result.createObjectStore(name));
  });
  return settle(request);
};

const isBlob = (value: unknown): value is Blob => value instanceof Blob;

const isSettings = (value: unknown): value is UnderlaySettings =>
  typeof value === 'object' && value !== null && 'visible' in value && 'opacity' in value && typeof value.visible === 'boolean' && typeof value.opacity === 'number';

const isRemoved = (value: unknown): boolean => typeof value === 'object' && value !== null && 'removed' in value;

type Requests = { blob: IDBRequest<unknown>; settings: IDBRequest<unknown> };

/** An image saved under the Mapping name alone has no known owner, so it is read but never changed. */
const resolveStored = (scoped: Requests, legacy: Requests): StoredUnderlay | null => {
  if (isRemoved(scoped.settings.result)) return null;
  const blob = [scoped.blob.result, legacy.blob.result].find(isBlob);
  const settings = [scoped.settings.result, legacy.settings.result].find(isSettings) ?? DEFAULT_SETTINGS;
  return blob === undefined ? null : { blob, ...settings };
};

const readFrom =
  (tx: IDBTransaction) =>
  (id: IDBValidKey): Requests => ({ blob: tx.objectStore(IMAGES).get(id), settings: tx.objectStore(SETTINGS).get(id) });

const writeImage = (tx: IDBTransaction, key: UnderlayKey, { blob, visible, opacity }: StoredUnderlay): void => {
  tx.objectStore(IMAGES).put(blob, recordKey(key));
  tx.objectStore(SETTINGS).put({ visible, opacity }, recordKey(key));
};

const writeSettings = (tx: IDBTransaction, key: UnderlayKey, { visible, opacity }: UnderlaySettings): void => {
  const settings = tx.objectStore(SETTINGS);
  const current: IDBRequest<unknown> = settings.get(recordKey(key));
  current.addEventListener('success', () => {
    if (!isRemoved(current.result)) settings.put({ visible, opacity }, recordKey(key));
  });
};

const removeImage = (tx: IDBTransaction, key: UnderlayKey): void => {
  tx.objectStore(IMAGES).delete(recordKey(key));
  tx.objectStore(SETTINGS).put(REMOVED, recordKey(key));
};

/** Leaves nothing to show under the key; a legacy image has to be hidden as it cannot be deleted. */
const clearImage = (tx: IDBTransaction, key: UnderlayKey, legacy: Requests): void => {
  tx.objectStore(IMAGES).delete(recordKey(key));
  if (isBlob(legacy.blob.result)) tx.objectStore(SETTINGS).put(REMOVED, recordKey(key));
  else tx.objectStore(SETTINGS).delete(recordKey(key));
};

type Source = Extract<MappingRename, { kind: 'source' }>;
type Collection = Extract<MappingRename, { kind: 'collection' }>;

const renameSource = (tx: IDBTransaction, { url, collection, from, to }: Source): void => {
  const read = readFrom(tx);
  const oldKey = { url, collection, source: from };
  const newKey = { url, collection, source: to };
  const scoped = read(recordKey(oldKey));
  const legacyOld = read(from);
  const legacyNew = read(to);
  // requests of one transaction succeed in order, so the others have their results by now
  legacyNew.settings.addEventListener('success', () => {
    const stored = resolveStored(scoped, legacyOld);
    clearImage(tx, oldKey, legacyOld);
    if (stored === null) clearImage(tx, newKey, legacyNew);
    else writeImage(tx, newKey, stored);
  });
};

/** Arrays sort after strings, so this is every Mapping of the collection, without the shorter keys of unnamed ones. */
const keysWithin = (url: string, collection: string): IDBKeyRange => IDBKeyRange.bound([url, collection], [url, collection, []], true, true);

const moveCollection = (store: IDBObjectStore, { url, from, to }: Collection): void => {
  store.delete(keysWithin(url, to));
  const moving = store.openCursor(keysWithin(url, from));
  moving.addEventListener('success', () => {
    const cursor = moving.result;
    if (cursor === null) return;
    if (Array.isArray(cursor.key)) store.put(cursor.value, [url, to, ...cursor.key.slice(2)]);
    cursor.delete();
    cursor.continue();
  });
};

const renameStored = (tx: IDBTransaction, rename: MappingRename): void => {
  if (rename.kind === 'source') renameSource(tx, rename);
  else [IMAGES, SETTINGS].forEach((name) => moveCollection(tx.objectStore(name), rename));
};

const createDatabase = (factory?: IDBFactory) => {
  let opened: Promise<IDBDatabase> | undefined;
  return async (): Promise<IDBDatabase> => {
    try {
      opened ??= openDatabase(factory ?? indexedDB);
      return await opened;
    } catch (error) {
      opened = undefined;
      throw error;
    }
  };
};

/** Opens the database on first use only; constructing the store does no I/O. */
export const createIdbUnderlayStore = (factory?: IDBFactory, now: () => number = Date.now, openedAt: number = performance.timeOrigin): UnderlayStore => {
  const database = createDatabase(factory);
  const log = createRenameLog({ now, openedAt });
  const begin = async (mode: IDBTransactionMode, names: string[]) => {
    const tx = (await database()).transaction(names, mode);
    return { tx, done: committed(tx) };
  };
  /** Runs with the key as it is by now, and resolves when the transaction commits. */
  const at = async (key: UnderlayKey, mode: IDBTransactionMode, names: string[], run: (tx: IDBTransaction, key: UnderlayKey) => void): Promise<void> => {
    const { tx, done } = await begin(mode, names);
    log.locate(tx.objectStore(SETTINGS), key, (current) => run(tx, current));
    await done;
  };
  return {
    load: async (key) => {
      let result = (): StoredUnderlay | null => null;
      await at(key, 'readonly', [IMAGES, SETTINGS], (tx, current) => {
        const read = readFrom(tx);
        const scoped = read(recordKey(current));
        const legacy = read(current.source);
        result = () => resolveStored(scoped, legacy);
      });
      return result();
    },
    saveImage: (key, value) => at(key, 'readwrite', [IMAGES, SETTINGS], (tx, current) => writeImage(tx, current, value)),
    saveSettings: (key, settings) => at(key, 'readwrite', [SETTINGS], (tx, current) => writeSettings(tx, current, settings)),
    remove: (key) => at(key, 'readwrite', [IMAGES, SETTINGS], removeImage),
    rename: async (rename) => {
      const { tx, done } = await begin('readwrite', [IMAGES, SETTINGS]);
      log.once(tx.objectStore(SETTINGS), rename, () => renameStored(tx, rename));
      await done;
    },
  };
};
