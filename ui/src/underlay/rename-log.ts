import { isSameRename, renamePlace, type MappingPlace, type MappingRename } from '../mapping-key';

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

/** The renames the docks have made in the shared database; every dock is told of each of them, in the same order. */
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
        const made = ahead.find((entry) => isSameRename(entry.rename, rename));
        const entry = made ?? { id: Math.random(), at: now(), rename };
        seen = new Set([...recent.map(({ id }) => id).filter((id) => seen.has(id)), entry.id]);
        if (made !== undefined) return;
        log.put([...recent, entry], LOG_KEY);
        apply();
      }),
  };
};
