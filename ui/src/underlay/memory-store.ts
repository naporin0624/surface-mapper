import { renameEntries, type MappingRename } from '../mapping-key';
import { recordKey, type StoredUnderlay, type UnderlayKey, type UnderlayStore } from './store';

const idOf = (key: UnderlayKey): string => JSON.stringify(recordKey(key));

/** In-memory stand-in for tests and the dev mock page. */
export const createMemoryUnderlayStore = (): UnderlayStore => {
  const records = new Map<string, readonly [UnderlayKey, StoredUnderlay]>();
  return {
    load: async (key) => records.get(idOf(key))?.[1] ?? null,
    saveImage: async (key, value) => void records.set(idOf(key), [key, value]),
    saveSettings: async (key, { visible, opacity }) => {
      const current = records.get(idOf(key));
      if (current !== undefined) records.set(idOf(key), [key, { ...current[1], visible, opacity }]);
    },
    remove: async (key) => void records.delete(idOf(key)),
    rename: async (rename: MappingRename) => {
      const renamed = renameEntries(records.values(), rename);
      records.clear();
      renamed.forEach((entry) => records.set(idOf(entry[0]), entry));
    },
  };
};
