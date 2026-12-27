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

/** Opens the database on first use only; constructing the store does no I/O. */
export const createIdbUnderlayStore = (factory?: IDBFactory): UnderlayStore => {
  let opened: Promise<IDBDatabase> | undefined;
  const database = async (): Promise<IDBDatabase> => {
    try {
      opened ??= openDatabase(factory ?? indexedDB);
      return await opened;
    } catch (error) {
      opened = undefined;
      throw error;
    }
  };
  const begin = async (mode: IDBTransactionMode, names: string[]) => {
    const tx = (await database()).transaction(names, mode);
    return { tx, done: committed(tx) };
  };
  return {
    load: async (key) => {
      const { tx, done } = await begin('readonly', [IMAGES, SETTINGS]);
      const read = (id: IDBValidKey): Requests => ({ blob: tx.objectStore(IMAGES).get(id), settings: tx.objectStore(SETTINGS).get(id) });
      const scoped = read(recordKey(key));
      const legacy = read(key.source);
      await done;
      return resolveStored(scoped, legacy);
    },
    saveImage: async (key, { blob, visible, opacity }) => {
      const { tx, done } = await begin('readwrite', [IMAGES, SETTINGS]);
      tx.objectStore(IMAGES).put(blob, recordKey(key));
      tx.objectStore(SETTINGS).put({ visible, opacity }, recordKey(key));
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
  };
};
