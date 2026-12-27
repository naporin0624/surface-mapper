import { atom, type Getter } from 'jotai';
import { atomWithRefresh } from 'jotai/utils';
import type { LoadResult, MappingSyncState } from '../../app/mapping-sync';
import type { ObsSession } from '../../app/obs-session';
import { arrivalOf } from '../../app/obs-session/arrivals';
import type { Canvas } from '../../io/import';
import type { Mapping } from '../../model/mapping';
import type { Action, UiAction } from '../../editor/reducer';
import type { EditorState } from '../../editor/state';
import { groupProblem, type GroupProblem } from '../../editor/grouping';
import { namingOf, type Naming } from '../../editor/naming';
import type { Messages } from '../../i18n/messages';
import { messagesAtom } from '../../i18n/messages-atom';
import { EMPTY_RESPONSE } from '../../i18n/localize-error';
import { MAX_TREE_DEPTH } from '../../model/validate-tree';
import { commandAtom } from '../command';
import { instancesAtom, type Instances } from '../instances';
import { pruneCollapsedAtom } from '../layers';
import { loadGenerationAtom, pausedAtom, resumesAtom, selectedSourceAtom, sourceArrivalsAtom, sourceUuidsAtom } from '../session';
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
  const { source, editor } = sync.getState();
  if (source !== null && editor !== null) set(pruneCollapsedAtom, source, new Set(editor.mapping.groups.map((g) => g.id)));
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

/** The Mapping a file was picked for. One of the same name has another generation in another scene collection, or else another uuid; `arrival` tells whether a uuid that was unknown may be read as the same one. */
export type ImportTarget = { source: string; generation: number; uuid: string | null; arrival: number };

/** Names the Mapping that `source` stands for now, to pick a file for. */
export const importTargetAtom = atom((get) => {
  const generation = get(loadGenerationAtom);
  const uuids = get(sourceUuidsAtom);
  const arrivals = get(sourceArrivalsAtom);
  return (source: string): ImportTarget => ({ source, generation, uuid: uuids.get(source) ?? null, arrival: arrivalOf(arrivals, source) });
});

/** A uuid that became known names the same source unless the name went to another one meanwhile. */
const isSameTarget = (picked: ImportTarget, now: ImportTarget): boolean =>
  now.generation === picked.generation && (now.uuid === picked.uuid || (picked.uuid === null && now.arrival === picked.arrival));

const isStillOpen = (get: Getter, target: ImportTarget): boolean => isSameTarget(target, get(importTargetAtom)(target.source)) && get(instancesAtom).sync.getState().source === target.source;

/** A new selection moves first and the open source follows, so both have to match. */
const isOpenTarget = (get: Getter, target: ImportTarget): boolean => get(selectedSourceAtom) === target.source && isStillOpen(get, target);

/** True while the target is still the open Mapping; otherwise tells that the import is cancelled. */
export const confirmImportTargetAtom = atom(null, (get, set, target: ImportTarget): boolean => {
  if (isOpenTarget(get, target)) return true;
  set(reportErrorAtom, get(messagesAtom).errorImportTargetChanged);
  return false;
});

/** An import waiting for the user to decide about its resolution, `current` being the one of the target. */
export type PendingImport = { target: ImportTarget; mapping: Mapping; current: Canvas };

/** Outlives the editor, which goes away together with the Mapping. */
export const pendingImportAtom = atom<PendingImport | null>(null);

/** Calls the pending import off, and tells so, once its Mapping is no longer the selected one. */
export const dropPendingImportAtom = atom(null, (get, set): void => {
  const pending = get(pendingImportAtom);
  if (pending === null) return;
  const { selectedSource, generation } = get(instancesAtom).session.getState();
  if (selectedSource === pending.target.source && generation === pending.target.generation) return;
  set(pendingImportAtom, null);
  set(reportErrorAtom, get(messagesAtom).errorImportTargetChanged);
});

/** Calls back once the connection was lost and the scenes changed, in either order: nobody can tell any more how an import ended. */
const onAnswerLost = (session: ObsSession, cb: () => void): (() => void) => {
  let dropped = false;
  let switched = false;
  return session.subscribe((e) => {
    dropped = dropped || (e.type === 'connChanged' && e.conn.kind !== 'open');
    switched = switched || e.type === 'collectionSwitched';
    if (dropped && switched) cb();
  });
};

type ImportOutcome = 'accepted' | 'refused' | 'lost';

/** Settles with the answer, or as lost once no answer can come. */
const importOutcome = ({ session, sync }: Instances, mapping: Mapping): Promise<ImportOutcome> =>
  new Promise((resolve) => {
    const finish = (outcome: ImportOutcome): void => {
      stop();
      resolve(outcome);
    };
    const stop = onAnswerLost(session, () => finish('lost'));
    const run = async (): Promise<void> => finish((await sync.applyImport(mapping)) ? 'accepted' : 'refused');
    void run();
  });

/** Sends the import to the plugin and, only when accepted, reloads the target from it if it is still open. */
export const importAtom = atom(null, async (get, set, target: ImportTarget, mapping: Mapping): Promise<boolean> => {
  if (!set(confirmImportTargetAtom, target)) return false;
  const instances = get(instancesAtom);
  const { sync } = instances;
  const isSameOpen = sync.trackOpen();
  const outcome = await importOutcome(instances, mapping);
  if (outcome === 'lost') set(reportErrorAtom, EMPTY_RESPONSE);
  if (outcome !== 'accepted') return false;
  if (sync.getState().online && (isSameOpen() || isStillOpen(get, target))) await sync.reload();
  return true;
});
