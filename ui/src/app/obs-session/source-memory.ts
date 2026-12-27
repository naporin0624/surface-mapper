import { STORAGE_KEYS } from '../../storage';

type Storage = { read(key: string, fallback: string): string; write(key: string, value: string): void };

const parseJson = (json: string): unknown => {
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
};

const readNames = (storage: Storage): ReadonlyMap<string, string> => {
  const parsed = parseJson(storage.read(STORAGE_KEYS.sources, '{}'));
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return new Map();
  return new Map(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
};

/** The last chosen Mapping source of each scene collection; a null collection means OBS could not name it. */
export const createSourceMemory = (storage: Storage) => ({
  recall: (collection: string | null): string | null => {
    const remembered = collection === null ? undefined : readNames(storage).get(collection);
    if (remembered !== undefined) return remembered;
    const legacy = storage.read(STORAGE_KEYS.source, '');
    return legacy === '' ? null : legacy;
  },
  remember: (collection: string | null, name: string): void => {
    if (collection === null) return;
    storage.write(STORAGE_KEYS.sources, JSON.stringify(Object.fromEntries([...readNames(storage), [collection, name]])));
  },
  /** The collection was renamed: whatever `to` remembered belonged to an earlier collection of that name. */
  move: (from: string, to: string): void => {
    const names = readNames(storage);
    const moved = names.get(from);
    const others = [...names].filter(([collection]) => collection !== from && collection !== to);
    storage.write(STORAGE_KEYS.sources, JSON.stringify(Object.fromEntries(moved === undefined ? others : [...others, [to, moved]])));
  },
});
