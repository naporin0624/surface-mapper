import { atom, type Getter, type Setter } from 'jotai';
import { atomWithLazy, selectAtom } from 'jotai/utils';
import { messagesAtom } from '../../i18n/messages-atom';
import { isRenameTarget, isSamePlace, renameEntries, renamePlace, type MappingRename } from '../../mapping-key';
import { canShowImage } from '../../underlay/can-show-image';
import { createIdbUnderlayStore, type UnderlayKey, type UnderlaySettings, type UnderlayStore } from '../../underlay/store';
import { originAtom, selectedSourceAtom } from '../session';
import { reportErrorAtom } from '../toast';

export type UnderlayState = { kind: 'none'; key: UnderlayKey | null } | { kind: 'image'; key: UnderlayKey; blob: Blob; url: string; visible: boolean; opacity: number };

export type UnderlayDeps = {
  store: UnderlayStore;
  canShow: (blob: Blob) => Promise<boolean>;
  createUrl: (blob: Blob) => string;
  revokeUrl: (url: string) => void;
};

const DEFAULT_SETTINGS: UnderlaySettings = { visible: true, opacity: 0.6 };

/** Built on first read so importing does no I/O; tests replace it with store.set(underlayDepsAtom, fakes). */
export const underlayDepsAtom = atomWithLazy<UnderlayDeps>(() => ({
  store: createIdbUnderlayStore(),
  canShow: canShowImage,
  createUrl: (blob) => URL.createObjectURL(blob),
  revokeUrl: (url) => URL.revokeObjectURL(url),
}));

const stateAtom = atom<UnderlayState>({ kind: 'none', key: null });
const generationAtom = atom(0);

const editCountAtom = atom(0);

/** The newest choose or remove that took effect, by key. */
const settledEditsAtom = atom<readonly (readonly [UnderlayKey, number])[]>([]);

/** Where the files still being checked will go, by edit. */
const pendingChoicesAtom = atom<ReadonlyMap<number, UnderlayKey>>(new Map());

export const underlayAtom = atom((get) => get(stateAtom));

const selectedKeyAtom = atom((get): UnderlayKey | null => {
  const origin = get(originAtom);
  const source = get(selectedSourceAtom);
  return origin === null || source === null ? null : { ...origin, source };
});

/** Which underlay the editor is showing; stays the same object while lists of the same collection arrive. */
export const underlayKeyAtom = selectAtom(selectedKeyAtom, (key) => key, isSamePlace);

/** The underlay for the source the editor is showing; never another source's leftover. */
export const currentUnderlayAtom = atom((get): UnderlayState | null => {
  const state = get(stateAtom);
  return isSamePlace(state.key, get(underlayKeyAtom)) ? state : null;
});

const nextGeneration = (get: Getter, set: Setter): number => {
  const next = get(generationAtom) + 1;
  set(generationAtom, next);
  return next;
};

const nextEdit = (get: Getter, set: Setter): number => {
  const next = get(editCountAtom) + 1;
  set(editCountAtom, next);
  return next;
};

/** False when a newer edit of the same key has already taken effect, so the older one must be dropped. */
const settleEdit = (get: Getter, set: Setter, key: UnderlayKey, edit: number): boolean => {
  const settled = get(settledEditsAtom);
  const newest = settled.find(([k]) => isSamePlace(k, key))?.[1] ?? 0;
  if (newest > edit) return false;
  set(settledEditsAtom, [...settled.filter(([k]) => !isSamePlace(k, key)), [key, edit]]);
  return true;
};

const replaceState = (get: Getter, set: Setter, next: UnderlayState): void => {
  const previous = get(stateAtom);
  if (previous.kind === 'image') get(underlayDepsAtom).revokeUrl(previous.url);
  set(stateAtom, next);
};

/** Shows the blob; a failing createObjectURL leaves the source empty and toasts instead of throwing. */
const showImage = (get: Getter, set: Setter, key: UnderlayKey, blob: Blob, settings: UnderlaySettings): boolean => {
  try {
    replaceState(get, set, { kind: 'image', key, blob, url: get(underlayDepsAtom).createUrl(blob), ...settings });
    return true;
  } catch {
    replaceState(get, set, { kind: 'none', key });
    set(reportErrorAtom, get(messagesAtom).underlayShowFailed);
    return false;
  }
};

/** Storage failures never break the session: the in-memory state stays and the user is told. */
const attempt = async <T>(set: Setter, message: string, run: () => Promise<T>): Promise<T | undefined> => {
  try {
    return await run();
  } catch {
    set(reportErrorAtom, message);
    return undefined;
  }
};

export const loadUnderlayAtom = atom(null, async (get, set, key: UnderlayKey | null): Promise<void> => {
  const current = get(stateAtom);
  if (current.kind === 'image' && isSamePlace(current.key, key)) return;
  const generation = nextGeneration(get, set);
  replaceState(get, set, { kind: 'none', key });
  if (key === null) return;
  const stored = await attempt(set, get(messagesAtom).underlayLoadFailed, () => get(underlayDepsAtom).store.load(key));
  if (stored === undefined || stored === null || generation !== get(generationAtom)) return;
  showImage(get, set, key, stored.blob, stored);
});

const isShowable = async (get: Getter, file: File): Promise<boolean> => {
  try {
    return await get(underlayDepsAtom).canShow(file);
  } catch {
    return false;
  }
};

const showChosen = (get: Getter, set: Setter, key: UnderlayKey, file: File): boolean => {
  nextGeneration(get, set);
  return showImage(get, set, key, file, DEFAULT_SETTINGS);
};

/** The key a choice ends up with: the Mapping may be renamed while the file is checked. */
const whilePending = async <T>(get: Getter, set: Setter, edit: number, key: UnderlayKey, run: () => Promise<T>): Promise<{ key: UnderlayKey; result: T }> => {
  set(pendingChoicesAtom, new Map([...get(pendingChoicesAtom), [edit, key]]));
  const result = await run();
  const pending = get(pendingChoicesAtom);
  set(pendingChoicesAtom, new Map([...pending].filter(([e]) => e !== edit)));
  return { key: pending.get(edit) ?? key, result };
};

/** The checked file replaces the underlay; if the editor moved to another source meanwhile, it is only stored. */
export const chooseUnderlayAtom = atom(null, async (get, set, chosenFor: UnderlayKey, file: File): Promise<void> => {
  const edit = nextEdit(get, set);
  const { key: keyBefore } = get(stateAtom);
  const { key, result: showable } = await whilePending(get, set, edit, chosenFor, () => isShowable(get, file));
  if (!showable) {
    set(reportErrorAtom, get(messagesAtom).underlayNotImage);
    return;
  }
  if (!settleEdit(get, set, key, edit)) return;
  const { key: keyNow } = get(stateAtom);
  const switchedAway = !isSamePlace(keyNow, keyBefore) && !isSamePlace(keyNow, key);
  if (!switchedAway && !showChosen(get, set, key, file)) return;
  await attempt(set, get(messagesAtom).underlaySaveFailed, () => get(underlayDepsAtom).store.saveImage(key, { blob: file, ...DEFAULT_SETTINGS }));
});

export const removeUnderlayAtom = atom(null, async (get, set): Promise<void> => {
  const { key } = get(stateAtom);
  nextGeneration(get, set);
  replaceState(get, set, { kind: 'none', key });
  if (key === null) return;
  settleEdit(get, set, key, nextEdit(get, set));
  await attempt(set, get(messagesAtom).underlayRemoveFailed, () => get(underlayDepsAtom).store.remove(key));
});

/** Moves what is shown to the new name; a leftover shown there goes. A load of either is out of date. */
const renameShown = (get: Getter, set: Setter, rename: MappingRename): void => {
  const state = get(stateAtom);
  if (state.key === null) return;
  const key = renamePlace(state.key, rename);
  const leftover = isRenameTarget(state.key, rename);
  if (!leftover && isSamePlace(key, state.key)) return;
  nextGeneration(get, set);
  if (leftover) replaceState(get, set, { kind: 'none', key });
  else set(stateAtom, { ...state, key });
};

/** Takes the underlay along when a Mapping or its scene collection is renamed. */
export const renameUnderlayAtom = atom(null, async (get, set, rename: MappingRename): Promise<void> => {
  set(settledEditsAtom, renameEntries(get(settledEditsAtom), rename));
  set(pendingChoicesAtom, new Map([...get(pendingChoicesAtom)].map(([edit, key]) => [edit, renamePlace(key, rename)])));
  renameShown(get, set, rename);
  await attempt(set, get(messagesAtom).underlayRenameFailed, () => get(underlayDepsAtom).store.rename(rename));
  const { kind, key } = get(stateAtom);
  if (kind === 'none' && key !== null && isRenameTarget(key, rename)) await set(loadUnderlayAtom, key);
});

const saveSettings = async (get: Getter, set: Setter): Promise<void> => {
  const state = get(stateAtom);
  if (state.kind !== 'image') return;
  const { visible, opacity } = state;
  await attempt(set, get(messagesAtom).underlaySettingsFailed, () => get(underlayDepsAtom).store.saveSettings(state.key, { visible, opacity }));
};

/** Live preview while dragging; nothing is written until commitUnderlayOpacityAtom. */
export const setUnderlayOpacityAtom = atom(null, (get, set, opacity: number): void => {
  const state = get(stateAtom);
  if (state.kind === 'image') set(stateAtom, { ...state, opacity });
});

export const commitUnderlayOpacityAtom = atom(null, async (get, set, opacity: number): Promise<void> => {
  set(setUnderlayOpacityAtom, opacity);
  await saveSettings(get, set);
});

export const toggleUnderlayAtom = atom(null, async (get, set): Promise<void> => {
  const state = get(stateAtom);
  if (state.kind !== 'image') return;
  set(stateAtom, { ...state, visible: !state.visible });
  await saveSettings(get, set);
});
