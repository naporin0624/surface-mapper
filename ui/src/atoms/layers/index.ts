import { atom, type Getter } from 'jotai';
import { isSamePlace, renameEntries, type MappingPlace, type MappingRename } from '../../mapping-key';
import { originAtom, selectedSourceAtom } from '../session';

type CollapsedByMapping = readonly (readonly [MappingPlace, ReadonlySet<string>])[];

const NONE: ReadonlySet<string> = new Set<string>();

const collapsedByMappingAtom = atom<CollapsedByMapping>([]);

/** Mappings of the same name in another OBS or scene collection get their own key. */
const keyOf = (get: Getter, source: string | null): MappingPlace => {
  const origin = get(originAtom);
  return { url: origin?.url ?? null, collection: origin?.collection ?? null, source };
};

const collapsedAt = (all: CollapsedByMapping, key: MappingPlace): ReadonlySet<string> => all.find(([k]) => isSamePlace(k, key))?.[1] ?? NONE;

const withCollapsed = (all: CollapsedByMapping, key: MappingPlace, ids: ReadonlySet<string>): CollapsedByMapping => {
  const others = all.filter(([k]) => !isSamePlace(k, key));
  return ids.size === 0 ? others : [...others, [key, ids]];
};

/** Collapsed groups of the selected Mapping. */
export const collapsedGroupsAtom = atom((get): ReadonlySet<string> => collapsedAt(get(collapsedByMappingAtom), keyOf(get, get(selectedSourceAtom))));

export const toggleCollapsedAtom = atom(null, (get, set, groupId: string): void => {
  const next = new Set(get(collapsedGroupsAtom));
  if (!next.delete(groupId)) next.add(groupId);
  set(collapsedByMappingAtom, withCollapsed(get(collapsedByMappingAtom), keyOf(get, get(selectedSourceAtom)), next));
});

/** Forgets the collapsed groups that `source` no longer has; the open Mapping may lag behind the selected one. */
export const pruneCollapsedAtom = atom(null, (get, set, source: string, alive: ReadonlySet<string>): void => {
  const all = get(collapsedByMappingAtom);
  const key = keyOf(get, source);
  const collapsed = collapsedAt(all, key);
  const kept = new Set([...collapsed].filter((id) => alive.has(id)));
  if (kept.size !== collapsed.size) set(collapsedByMappingAtom, withCollapsed(all, key, kept));
});

/** Takes the collapsed groups along when a Mapping or its scene collection is renamed. */
export const renameCollapsedAtom = atom(null, (get, set, rename: MappingRename): void => {
  set(collapsedByMappingAtom, renameEntries(get(collapsedByMappingAtom), rename));
});
