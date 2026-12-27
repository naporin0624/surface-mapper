export type SourceUuids = ReadonlyMap<string, string>;

export type UuidSighting = { uuids: SourceUuids | null; switched: boolean; interrupted: boolean };

const NONE: SourceUuids = new Map();

/** Which source each name stood for, to tell one that was replaced under the same name. */
export const createSourceIdentity = () => {
  let known = NONE;

  return {
    /** What each name stands for as far as anyone can tell; a name that is missing now keeps its last source. */
    uuids: (): SourceUuids => known,
    /** The names that now belong to another source. Without uuids nothing can be told, and after an interruption nothing stays known. */
    follow: ({ uuids, switched, interrupted }: UuidSighting): string[] => {
      const before = switched || (uuids === null && interrupted) ? NONE : known;
      // a name that is missing now may come back as another source
      known = new Map([...before, ...(uuids ?? NONE)]);
      return [...before].flatMap(([name, uuid]) => (known.get(name) === uuid ? [] : [name]));
    },
    /** True when the new name had stood for another source until now. */
    rename: (from: string, to: string): boolean => {
      const uuid = known.get(from);
      if (uuid === undefined) return false;
      const taken = known.get(to);
      known = new Map([...known, [to, uuid]]);
      return taken !== undefined && taken !== uuid;
    },
  };
};
