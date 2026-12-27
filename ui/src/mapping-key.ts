/** Where a Mapping lives: its name is only unique within one scene collection of one OBS. Null stands for what is not known. */
export type MappingPlace = { url: string | null; collection: string | null; source: string | null };

export type MappingRename = { kind: 'source'; url: string; collection: string | null; from: string; to: string } | { kind: 'collection'; url: string; from: string; to: string };

export const isSamePlace = (a: MappingPlace | null, b: MappingPlace | null): boolean => a?.url === b?.url && a?.collection === b?.collection && a?.source === b?.source;

export const isSameRename = (a: MappingRename, b: MappingRename): boolean => {
  if (a.url !== b.url || a.from !== b.from || a.to !== b.to) return false;
  return a.kind === 'source' && b.kind === 'source' ? a.collection === b.collection : a.kind === b.kind;
};

/** Whether the place is, or is within, what goes by `name` where the rename happens. */
const isNamed = (place: MappingPlace, rename: MappingRename, name: string): boolean => {
  if (place.url !== rename.url) return false;
  return rename.kind === 'collection' ? place.collection === name : place.collection === rename.collection && place.source === name;
};

/** Whether the place had the new name before the rename: a leftover, since OBS never has two of one name. */
export const isRenameTarget = (place: MappingPlace, rename: MappingRename): boolean => isNamed(place, rename, rename.to);

export const renamePlace = <P extends MappingPlace>(place: P, rename: MappingRename): P => {
  if (!isNamed(place, rename, rename.from)) return place;
  return rename.kind === 'collection' ? { ...place, collection: rename.to } : { ...place, source: rename.to };
};

/** Takes entries along with a rename, in place of the leftovers. */
export const renameEntries = <P extends MappingPlace, V>(entries: Iterable<readonly [P, V]>, rename: MappingRename): (readonly [P, V])[] =>
  [...entries].filter(([place]) => !isRenameTarget(place, rename)).map(([place, value]) => [renamePlace(place, rename), value] as const);
