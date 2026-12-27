import { isSamePlace, renamePlace, type MappingPlace, type MappingRename } from '../mapping-key';

type Entry = { id: number; at: number; rename: MappingRename };

export type RenameLogDeps = {
  now: () => number;
  /** Renames from before then are already in the names this dock got from OBS. */
  openedAt: number;
};

const LOG_KEY = ['renames'];

/** Docks on one OBS share the database, and each of them tells of the same rename, a retried list later at most. */
const SAME_RENAME_MS = 10_000;

const isEntry = (value: unknown): value is Entry => typeof value === 'object' && value !== null && 'id' in value && 'at' in value && 'rename' in value;

const readEntries = (value: unknown): Entry[] => (Array.isArray(value) ? value.filter(isEntry) : []);

const endsOf = (rename: MappingRename): { from: MappingPlace; to: MappingPlace } => {
  const place = (name: string): MappingPlace => (rename.kind === 'source' ? { url: rename.url, collection: rename.collection, source: name } : { url: rename.url, collection: name, source: null });
  return { from: place(rename.from), to: place(rename.to) };
};

/** The entries that together make the rename, one or several in a row; empty when it is not made yet. */
const findMade = (ahead: readonly Entry[], rename: MappingRename): readonly Entry[] => {
  let { from, to } = endsOf(rename);
  let steps: readonly Entry[] = [];
  for (const entry of ahead) {
    // only a rename of the collection around a Mapping moves both ends; whoever had the new name before is another Mapping
    const around = rename.kind === 'source' && entry.rename.kind === 'collection';
    const next = { from: renamePlace(from, entry.rename), to: around ? renamePlace(to, entry.rename) : to };
    if (next.from !== from && next.to === to) steps = [...steps, entry];
    ({ from, to } = next);
    if (isSamePlace(from, to)) return steps;
  }
  return [];
};

/** The renames the docks have made in the shared database; the docks are told of the same ones, though a slow list may show several as one. */
export const createRenameLog = ({ now, openedAt }: RenameLogDeps) => {
  let seen: ReadonlySet<number> = new Set();

  const read = (log: IDBObjectStore, use: (recent: readonly Entry[], ahead: readonly Entry[]) => void): void => {
    const request: IDBRequest<unknown> = log.get(LOG_KEY);
    request.addEventListener('success', () => {
      const recent = readEntries(request.result).filter(({ at }) => now() - at < SAME_RENAME_MS);
      use(
        recent,
        recent.filter(({ id, at }) => at >= openedAt && !seen.has(id)),
      );
    });
  };

  return {
    /** Where the place is by now, when another dock has made renames that this one is yet to be told of. */
    locate: <P extends MappingPlace>(log: IDBObjectStore, place: P, use: (current: P) => void): void =>
      read(log, (_recent, ahead) => use(ahead.reduce<P>((at, { rename }) => renamePlace(at, rename), place))),
    /** Applies the rename unless another dock has done so. */
    once: (log: IDBObjectStore, rename: MappingRename, apply: () => void): void =>
      read(log, (recent, ahead) => {
        const made = findMade(ahead, rename);
        const own: readonly Entry[] = made.length > 0 ? [] : [{ id: Math.random(), at: now(), rename }];
        seen = new Set([...recent.map(({ id }) => id).filter((id) => seen.has(id)), ...[...made, ...own].map(({ id }) => id)]);
        if (made.length > 0) return;
        log.put([...recent, ...own], LOG_KEY);
        apply();
      }),
  };
};
