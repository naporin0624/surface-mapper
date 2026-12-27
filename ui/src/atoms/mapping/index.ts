import { atom, type Getter } from 'jotai';
import { atomWithRefresh } from 'jotai/utils';
import type { LoadResult, MappingSyncState } from '../../app/mapping-sync';
import type { Mapping } from '../../model/mapping';
import type { Action, UiAction } from '../../editor/reducer';
import type { EditorState } from '../../editor/state';
import { groupProblem, type GroupProblem } from '../../editor/grouping';
import { namingOf, type Naming } from '../../editor/naming';
import type { Messages } from '../../i18n/messages';
import { messagesAtom } from '../../i18n/messages-atom';
import { MAX_TREE_DEPTH } from '../../model/validate-tree';
import { commandAtom } from '../command';
import { instancesAtom } from '../instances';
import { collapsedGroupsAtom } from '../layers';
import { loadGenerationAtom, pausedAtom, resumesAtom, selectedSourceAtom } from '../session';
import { streamAtom } from '../stream';
import { reportErrorAtom } from '../toast';

export type MappingView = { source: string; editor: EditorState; overlayEnabled: boolean };
type LoadedMapping = MappingView & { loaded: LoadResult };

const syncStream = streamAtom(
  (i) => i.sync.getState(),
  (i, notify) => i.sync.subscribe(notify),
);

/** Stream-only with a default: getState() until the first push. */
export const syncStateAtom = atom((get) => get(syncStream)?.value ?? get(instancesAtom).sync.getState());

export const overlayEnabledAtom = atom((get) => get(syncStateAtom).overlayEnabled);

type LiveState = MappingSyncState & { source: string; editor: EditorState };

const isLiveFor = (state: MappingSyncState | undefined, source: string | null): state is LiveState => state !== undefined && source !== null && state.editor !== null && state.source === source;

/** Hybrid step 1: one GetMapping for the selected source. Rejects on failure (ErrorBoundary); refresh = Retry. */
export const loadMappingAtom = atomWithRefresh(async (get): Promise<LoadedMapping | null> => {
  const source = get(selectedSourceAtom);
  const paused = get(pausedAtom);
  get(resumesAtom);
  if (source === null) return null;
  // stays loading: the end of the pause recomputes this atom
  if (paused) return new Promise<never>(() => undefined);
  const loaded = await get(instancesAtom).sync.load(source);
  return { source, editor: loaded.editor, overlayEnabled: loaded.overlayEnabled, loaded };
});

/** Hybrid step 3: the stream's state once its source is open, else the single-fetch promise. Sync getter. */
export const mappingViewAtom = atom((get): MappingView | null | Promise<MappingView | null> => {
  const live = get(syncStateAtom);
  return isLiveFor(live, get(selectedSourceAtom)) ? live : get(loadMappingAtom);
});

export const hasLiveEditorAtom = atom((get) => isLiveFor(get(syncStateAtom), get(selectedSourceAtom)));

/** A failed load resolves to null here; LoadBoundary is what reports it. */
const loadedOrNull = async (pending: Promise<LoadedMapping | null>): Promise<LoadedMapping | null> => {
  try {
    return await pending;
  } catch {
    return null;
  }
};

/** Opens the loaded source as the active session; a no-op when it is already open, the load was superseded, or it failed. */
export const activateMappingAtom = atom(null, async (get): Promise<void> => {
  const { sync } = get(instancesAtom);
  if (get(pausedAtom) || sync.getState().source === get(selectedSourceAtom)) return;
  const pending = get(loadMappingAtom);
  const loaded = await loadedOrNull(pending);
  // a later selection or refetch (the collection may have changed) makes this answer stale
  if (loaded === null || get(loadMappingAtom) !== pending) return;
  sync.open(loaded.source, loaded.loaded);
});

export const retryLoadAtom = atom(null, (_get, set): void => set(loadMappingAtom));

/** On resuming: opens an unchanged selection that is not open. A new selection is left to the editor. */
export const activateUnopenedMappingAtom = atom(null, (get, set, reselected: boolean): void => {
  if (!reselected && !isLiveFor(get(syncStateAtom), get(selectedSourceAtom))) void set(activateMappingAtom);
});

const prunedCollapsed = (collapsed: ReadonlySet<string>, mapping: Mapping): ReadonlySet<string> | null => {
  const alive = new Set(mapping.groups.map((g) => g.id));
  const kept = [...collapsed].filter((id) => alive.has(id));
  return kept.length === collapsed.size ? null : new Set(kept);
};

/** Stamps the locale's default names on the actions that create items. */
const withNaming = (action: UiAction, naming: Naming): Action => {
  switch (action.type) {
    case 'addSurface':
    case 'duplicateSelected':
    case 'group':
      return { ...action, naming };
    default:
      return action;
  }
};

/** Applies the action, then forgets collapsed ids of groups that no longer exist. */
export const dispatchAtom = atom(null, (get, set, action: UiAction): void => {
  const { sync } = get(instancesAtom);
  sync.dispatch(withNaming(action, namingOf(get(messagesAtom))));
  const mapping = sync.getState().editor?.mapping;
  const pruned = mapping === undefined ? null : prunedCollapsed(get(collapsedGroupsAtom), mapping);
  if (pruned !== null) set(collapsedGroupsAtom, pruned);
});
const problemText = (t: Messages, problem: Exclude<GroupProblem, 'empty'>): string => {
  switch (problem) {
    case 'mixedParents':
      return t.groupMixedParents;
    case 'tooDeep':
      return t.groupTooDeep(MAX_TREE_DEPTH);
  }
};

/** Shows why grouping is impossible as a toast; groups when it is possible; silent with nothing selected. */
export const groupSelectionAtom = atom(null, (get, set): void => {
  const editor = get(syncStateAtom).editor;
  if (editor === null || editor.dragging) return;
  const problem = groupProblem(editor.mapping, editor.selection);
  if (problem === null) set(dispatchAtom, { type: 'group' });
  else if (problem !== 'empty') set(reportErrorAtom, problemText(get(messagesAtom), problem));
});
export const setOverlayAtom = commandAtom((i, enabled: boolean) => i.sync.setOverlay(enabled));

/** The Mapping a file was picked for. The generation tells apart Mappings of the same name in two scene collections. */
export type ImportTarget = { source: string; generation: number };

const isStillOpen = (get: Getter, { source, generation }: ImportTarget): boolean => get(loadGenerationAtom) === generation && get(instancesAtom).sync.getState().source === source;

/** A new selection moves first and the open source follows, so both have to match. */
const isOpenTarget = (get: Getter, target: ImportTarget): boolean => get(selectedSourceAtom) === target.source && isStillOpen(get, target);

/** True while the target is still the open Mapping; otherwise tells that the import is cancelled. */
export const confirmImportTargetAtom = atom(null, (get, set, target: ImportTarget): boolean => {
  if (isOpenTarget(get, target)) return true;
  set(reportErrorAtom, get(messagesAtom).errorImportTargetChanged);
  return false;
});

/** Sends the import to the plugin and, only when accepted, reloads the target from it if it is still open. */
export const importAtom = atom(null, async (get, set, target: ImportTarget, mapping: Mapping): Promise<boolean> => {
  if (!set(confirmImportTargetAtom, target)) return false;
  const { sync } = get(instancesAtom);
  const accepted = await sync.applyImport(mapping);
  if (accepted && sync.getState().online && isStillOpen(get, target)) await sync.reload();
  return accepted;
});
