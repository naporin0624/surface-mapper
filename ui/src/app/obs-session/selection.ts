import type { MappingRename } from '../../mapping-key';
import type { Emitter } from '../emitter';
import type { Store } from '../store';
import type { Listing, SourcesResult } from './catalog';
import type { SwitchReason } from './collection-tracker';
import type { ObsSessionDeps, ObsSessionEvent, ObsSessionState } from '.';
import { createRememberedCollection } from './remembered-collection';
import { resolveSelection } from './resolve-selection';
import { createSourceIdentity } from './source-identity';

export type SelectionDeps = {
  storage: ObsSessionDeps['storage'];
  store: Store<ObsSessionState>;
  events: Emitter<ObsSessionEvent>;
};

type ListChange = { state: ObsSessionState; result: SourcesResult; switched: boolean; pick: string | null; remembered: string | null };

/** A failed listing changes nothing within a collection, and leaves nothing of the previous one. */
const listPatch = ({ state, result, switched, pick, remembered }: ListChange): Pick<ObsSessionState, 'sources' | 'sourcesError' | 'selectedSource'> => {
  const kept = switched ? null : state.selectedSource;
  if (!result.ok) return { sources: switched ? [] : state.sources, sourcesError: result.error, selectedSource: kept };
  const selectedSource = resolveSelection({ current: pick ?? kept, remembered, names: result.sources.map((s) => s.name) });
  return { sources: result.sources, sourcesError: null, selectedSource };
};

/** A list ends the pause. */
const resumePatch = ({ paused, resumes, generation }: ObsSessionState, switched: boolean, recreated: boolean): Pick<ObsSessionState, 'paused' | 'resumes' | 'generation'> => ({
  paused: false,
  resumes: paused || switched || recreated ? resumes + 1 : resumes,
  generation: switched ? generation + 1 : generation,
});

/** Announces the sources replaced under their names, and remembers whether the selected one has to be opened anew. */
const createReplacements = ({ store, events }: Pick<SelectionDeps, 'store' | 'events'>) => {
  const identity = createSourceIdentity();
  let outdated: string | null = null;

  const announce = (names: readonly string[]): void => {
    const { selectedSource } = store.get();
    if (names.length > 0) events.emit({ type: 'sourcesRecreated', names });
    if (selectedSource !== null && names.includes(selectedSource)) outdated = selectedSource;
  };

  const sightingOf = (uuids: Listing['uuids'], switched: boolean) => ({ uuids, switched, interrupted: store.get().paused });

  return {
    uuids: identity.uuids,
    isUnconfirmed: (uuids: Listing['uuids'], switched: boolean): boolean => identity.isUnconfirmed(sightingOf(uuids, switched)),
    /** True when the selected source was replaced since the last list. */
    follow: (uuids: Listing['uuids'], switched: boolean): boolean => {
      const sighting = sightingOf(uuids, switched);
      if (identity.isUnconfirmed(sighting)) events.emit({ type: 'sourcesUnconfirmed' });
      announce(identity.follow(sighting));
      const recreated = outdated !== null && outdated === store.get().selectedSource;
      outdated = null;
      return recreated;
    },
    rename: (from: string, to: string): void => {
      if (identity.rename(from, to)) announce([to]);
    },
  };
};

const renamedPatch = ({ sources }: ObsSessionState, from: string, to: string): Pick<ObsSessionState, 'sources' | 'selectedSource'> => ({
  selectedSource: to,
  sources: sources.map((s) => (s.name === from ? { ...s, name: to } : s)),
});

/** Null while paused: the collection may already be another one than the last list was from. */
const sourceRename = ({ origin, paused }: ObsSessionState, from: string, to: string): MappingRename | null => (origin === null || paused ? null : { kind: 'source', ...origin, from, to });

const createAnnouncements = ({ store, events }: Pick<SelectionDeps, 'store' | 'events'>) => ({
  /** True when there was a switch to announce. */
  emitSwitched: (reason: SwitchReason | null): boolean => {
    if (reason !== null) events.emit({ type: 'collectionSwitched', reason });
    return reason !== null;
  },
  emitRenamed: (rename: MappingRename | null): void => {
    if (rename !== null) events.emit({ type: 'renaming', rename });
  },
  emitSelected: (): void => events.emit({ type: 'selectedSourceChanged', source: store.get().selectedSource }),
  emitSources: (): void => {
    const { sources, sourcesError } = store.get();
    events.emit({ type: 'sourcesChanged', sources, error: sourcesError });
  },
});

/** Whether the list may be a collection still loading, or cannot tell yet whether the sources are still the same. */
const createUnfinished =
  (collection: ReturnType<typeof createRememberedCollection>, replacements: ReturnType<typeof createReplacements>) =>
  (listing: Listing): boolean =>
    collection.isRenaming(listing) || (listing.result.ok && replacements.isUnconfirmed(listing.uuids, collection.isSwitch(listing)));

/** What was chosen while paused: its collection is only known once the next list arrives. */
const createPick = (store: SelectionDeps['store'], collection: ReturnType<typeof createRememberedCollection>) => {
  let pick: string | null = null;
  return {
    held: (): string | null => pick,
    decide: (name: string | null): void => {
      const { paused } = store.get();
      pick = paused ? name : null;
      if (!paused && name !== null) collection.remember(name);
    },
    settle: (result: SourcesResult, selected: string | null): void => {
      if (!result.ok || pick === null) return;
      if (selected === pick) collection.remember(pick);
      pick = null;
    },
  };
};

/** The selected Mapping source: resolved from each list, remembered per scene collection when the user decides it. */
export const createSelection = ({ storage, store, events }: SelectionDeps) => {
  const collection = createRememberedCollection({ storage, store });
  const replacements = createReplacements({ store, events });
  const { emitSwitched, emitRenamed, emitSelected, emitSources } = createAnnouncements({ store, events });
  const pick = createPick(store, collection);

  const applyList = (listing: Listing): void => {
    const { result } = listing;
    const state = store.get();
    const change = collection.follow(listing);
    emitRenamed(change.renamed);
    const switched = emitSwitched(change.switched);
    const recreated = replacements.follow(listing.uuids, switched);
    const patch = listPatch({ state, result, switched, pick: pick.held(), remembered: collection.recall() });
    const origin = { url: state.settings.url, collection: collection.current()?.name ?? null };
    const next = store.patch({ ...patch, ...resumePatch(state, switched, recreated), origin, uuids: replacements.uuids() });
    pick.settle(result, next.selectedSource);
    const reselected = next.selectedSource !== state.selectedSource;
    if (reselected) emitSelected();
    emitSources();
    events.emit({ type: 'listSettled', switched, recreated, reselected });
  };

  const select = (name: string | null): void => {
    pick.decide(name);
    store.patch({ selectedSource: name });
    emitSelected();
  };

  const renameSelected = (from: string, to: string): void => {
    if (store.get().selectedSource !== from) return;
    pick.decide(to);
    store.patch(renamedPatch(store.get(), from, to));
    emitSelected();
    emitSources();
  };

  const rename = (from: string, to: string): void => {
    emitRenamed(sourceRename(store.get(), from, to));
    replacements.rename(from, to);
    store.patch({ uuids: replacements.uuids() });
    renameSelected(from, to);
    events.emit({ type: 'sourceRenamed', from, to });
  };

  return { applyList, isUnfinished: createUnfinished(collection, replacements), select, rename, collection };
};
