import { recordKey, type StoredUnderlay, type UnderlayKey, type UnderlayStore } from './store';

const idOf = (key: UnderlayKey): string => JSON.stringify(recordKey(key));

/** In-memory stand-in for tests and the dev mock page. */
export const createMemoryUnderlayStore = (): UnderlayStore => {
  const records = new Map<string, StoredUnderlay>();
  return {
    load: async (key) => records.get(idOf(key)) ?? null,
    saveImage: async (key, value) => void records.set(idOf(key), value),
    saveSettings: async (key, { visible, opacity }) => {
      const current = records.get(idOf(key));
      if (current !== undefined) records.set(idOf(key), { ...current, visible, opacity });
    },
    remove: async (key) => void records.delete(idOf(key)),
  };
};
