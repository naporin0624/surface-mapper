import type { MappingRename } from '../mapping-key';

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

/** Docks on one OBS share the database, and each of them tells of the same rename, a retried list later at most. */
const SAME_RENAME_MS = 10_000;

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

/** Leaves nothing to show under the key; a legacy image has to be hidden as it cannot be deleted. */
const clearImage = (tx: IDBTransaction, key: UnderlayKey, legacy: Requests): void => {
  tx.objectStore(IMAGES).delete(recordKey(key));
  if (isBlob(legacy.blob.result)) tx.objectStore(SETTINGS).put(REMOVED, recordKey(key));
  else tx.objectStore(SETTINGS).delete(recordKey(key));
};

type Source = Extract<MappingRename, { kind: 'source' }>;
type Collection = Extract<MappingRename, { kind: 'collection' }>;

/** Remembers when something was moved, to tell what another dock has just moved from what had no image. */
const createMoves = (tx: IDBTransaction, rename: MappingRename, now: number) => {
  const settings = tx.objectStore(SETTINGS);
  const id = ['renamed', JSON.stringify([rename.kind, rename.url, rename.kind === 'source' ? rename.collection : null, rename.from, rename.to])];
  const last: IDBRequest<unknown> = settings.get(id);
  return {
    isDone: (): boolean => typeof last.result === 'number' && now - last.result < SAME_RENAME_MS,
    record: (): void => void settings.put(now, id),
  };
};

type Moves = ReturnType<typeof createMoves>;

const renameSource = (tx: IDBTransaction, moves: Moves, { url, collection, from, to }: Source): void => {
  const read = readFrom(tx);
  const oldKey = { url, collection, source: from };
  const newKey = { url, collection, source: to };
  const scoped = read(recordKey(oldKey));
  const legacyOld = read(from);
  const legacyNew = read(to);
  // requests of one transaction succeed in order, so the others have their results by now
  legacyNew.settings.addEventListener('success', () => {
    const stored = resolveStored(scoped, legacyOld);
    if (stored === null && moves.isDone()) return;
    clearImage(tx, oldKey, legacyOld);
    if (stored === null) return clearImage(tx, newKey, legacyNew);
    writeImage(tx, newKey, stored);
    moves.record();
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

const renameCollection = (tx: IDBTransaction, moves: Moves, rename: Collection): void => {
  // every image has settings
  const count = tx.objectStore(SETTINGS).count(keysWithin(rename.url, rename.from));
  count.addEventListener('success', () => {
    if (count.result === 0 && moves.isDone()) return;
    [IMAGES, SETTINGS].forEach((name) => moveCollection(tx.objectStore(name), rename));
    if (count.result > 0) moves.record();
  });
};

const renameStored = (tx: IDBTransaction, rename: MappingRename, now: number): void => {
  const moves = createMoves(tx, rename, now);
  if (rename.kind === 'source') renameSource(tx, moves, rename);
  else renameCollection(tx, moves, rename);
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
export const createIdbUnderlayStore = (factory?: IDBFactory, now: () => number = Date.now): UnderlayStore => {
  const database = createDatabase(factory);
  const begin = async (mode: IDBTransactionMode, names: string[]) => {
    const tx = (await database()).transaction(names, mode);
    return { tx, done: committed(tx) };
  };
  return {
    load: async (key) => {
      const { tx, done } = await begin('readonly', [IMAGES, SETTINGS]);
      const read = readFrom(tx);
      const scoped = read(recordKey(key));
      const legacy = read(key.source);
      await done;
      return resolveStored(scoped, legacy);
    },
    saveImage: async (key, value) => {
      const { tx, done } = await begin('readwrite', [IMAGES, SETTINGS]);
      writeImage(tx, key, value);
      await done;
    },
    saveSettings: async (key, { visible, opacity }) => {
      const { tx, done } = await begin('readwrite', [SETTINGS]);
      const settings = tx.objectStore(SETTINGS);
      const current: IDBRequest<unknown> = settings.get(recordKey(key));
      current.addEventListener('success', () => {
        if (!isRemoved(current.result)) settings.put({ visible, opacity }, recordKey(key));
      });
      await done;
    },
    remove: async (key) => {
      const { tx, done } = await begin('readwrite', [IMAGES, SETTINGS]);
      tx.objectStore(IMAGES).delete(recordKey(key));
      tx.objectStore(SETTINGS).put(REMOVED, recordKey(key));
      await done;
    },
    rename: async (rename) => {
      const { tx, done } = await begin('readwrite', [IMAGES, SETTINGS]);
      renameStored(tx, rename, now());
      await done;
    },
  };
};
