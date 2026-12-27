import { STORAGE_KEYS } from '../../storage';
import type { Collection } from './types';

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

const FORGOTTEN = '';

/** Entries stored before memories were kept per OBS are bare collection names; which OBS they belong to is unknown. */
const keyOf = ({ url, name }: Collection): string => JSON.stringify([url, name]);

const lookUp = (names: ReadonlyMap<string, string>, collection: Collection): string | null => {
  const remembered = names.get(keyOf(collection)) ?? names.get(collection.name) ?? FORGOTTEN;
  return remembered === FORGOTTEN ? null : remembered;
};

/** What to store for a collection that remembers nothing: a bare entry stays for the other OBS, so it has to be masked. */
const forgotten = (names: ReadonlyMap<string, string>, collection: Collection): [string, string][] => (names.has(collection.name) ? [[keyOf(collection), FORGOTTEN]] : []);

/** The last chosen Mapping source of each scene collection of each OBS; a null collection means OBS could not name it. */
export const createSourceMemory = (storage: Storage) => {
  const write = (entries: Iterable<[string, string]>): void => storage.write(STORAGE_KEYS.sources, JSON.stringify(Object.fromEntries(entries)));

  return {
    recall: (collection: Collection | null): string | null => {
      const remembered = collection === null ? null : lookUp(readNames(storage), collection);
      if (remembered !== null) return remembered;
      const legacy = storage.read(STORAGE_KEYS.source, '');
      return legacy === '' ? null : legacy;
    },
    remember: (collection: Collection | null, name: string): void => {
      if (collection === null) return;
      write([...readNames(storage), [keyOf(collection), name]]);
    },
    /** The collection was renamed: whatever `to` remembered belonged to an earlier collection of that name. */
    move: (from: Collection, to: Collection): void => {
      const names = readNames(storage);
      const moved = lookUp(names, from);
      const others = [...names].filter(([key]) => key !== keyOf(from) && key !== keyOf(to));
      const arrived: [string, string][] = moved === null ? forgotten(names, to) : [[keyOf(to), moved]];
      write([...others, ...forgotten(names, from), ...arrived]);
    },
  };
};
