import { atom, type Getter } from 'jotai';
import { originAtom, selectedSourceAtom } from '../session';

type CollapsedByMapping = ReadonlyMap<string, ReadonlySet<string>>;

const NONE: ReadonlySet<string> = new Set<string>();

const collapsedByMappingAtom = atom<CollapsedByMapping>(new Map<string, ReadonlySet<string>>());

/** Mappings of the same name in another OBS or scene collection get their own key. */
const keyOf = (get: Getter, source: string | null): string => {
  const origin = get(originAtom);
  return JSON.stringify([origin?.url ?? null, origin?.collection ?? null, source]);
};

const withCollapsed = (all: CollapsedByMapping, key: string, ids: ReadonlySet<string>): CollapsedByMapping => {
  const others = [...all].filter(([k]) => k !== key);
  return new Map(ids.size === 0 ? others : [...others, [key, ids]]);
};

/** Collapsed groups of the selected Mapping. */
export const collapsedGroupsAtom = atom((get): ReadonlySet<string> => get(collapsedByMappingAtom).get(keyOf(get, get(selectedSourceAtom))) ?? NONE);

export const toggleCollapsedAtom = atom(null, (get, set, groupId: string): void => {
  const next = new Set(get(collapsedGroupsAtom));
  if (!next.delete(groupId)) next.add(groupId);
  set(collapsedByMappingAtom, withCollapsed(get(collapsedByMappingAtom), keyOf(get, get(selectedSourceAtom)), next));
});

/** Forgets the collapsed groups that `source` no longer has; the open Mapping may lag behind the selected one. */
export const pruneCollapsedAtom = atom(null, (get, set, source: string, alive: ReadonlySet<string>): void => {
  const all = get(collapsedByMappingAtom);
  const key = keyOf(get, source);
  const collapsed = all.get(key) ?? NONE;
  const kept = new Set([...collapsed].filter((id) => alive.has(id)));
  if (kept.size !== collapsed.size) set(collapsedByMappingAtom, withCollapsed(all, key, kept));
});
