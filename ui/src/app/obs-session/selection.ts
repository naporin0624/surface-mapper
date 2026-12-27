import type { Emitter } from '../emitter';
import type { Store } from '../store';
import type { SourcesResult } from './catalog';
import { createCollectionTracker } from './collection-tracker';
import type { ObsSessionDeps, ObsSessionEvent, ObsSessionState } from '.';
import { resolveSelection } from './resolve-selection';
import { createSourceMemory } from './source-memory';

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
const resumePatch = ({ paused, resumes, generation }: ObsSessionState, switched: boolean): Pick<ObsSessionState, 'paused' | 'resumes' | 'generation'> => ({
  paused: false,
  resumes: paused || switched ? resumes + 1 : resumes,
  generation: switched ? generation + 1 : generation,
});

/** The selected Mapping source: resolved from each list, remembered per scene collection when the user decides it. */
export const createSelection = ({ storage, store, events }: SelectionDeps) => {
  const memory = createSourceMemory(storage);
  const collection = createCollectionTracker();
  /** Chosen while paused: its collection is only known once the next list arrives. */
  let pick: string | null = null;

  const emitSelected = (): void => events.emit({ type: 'selectedSourceChanged', source: store.get().selectedSource });

  const emitSources = (): void => {
    const { sources, sourcesError } = store.get();
    events.emit({ type: 'sourcesChanged', sources, error: sourcesError });
  };

  const decide = (name: string): void => {
    const held = store.get().paused;
    pick = held ? name : null;
    if (!held) memory.remember(collection.current(), name);
  };

  const settlePick = (result: SourcesResult, selected: string | null): void => {
    if (!result.ok || pick === null) return;
    if (selected === pick) memory.remember(collection.current(), pick);
    pick = null;
  };

  const applyList = (name: string | null, result: SourcesResult): void => {
    const state = store.get();
    const switched = collection.observe(state.settings.url, name);
    if (switched) events.emit({ type: 'collectionSwitched' });
    const patch = listPatch({ state, result, switched, pick, remembered: memory.recall(collection.current()) });
    const origin = { url: state.settings.url, collection: collection.current() };
    const next = store.patch({ ...patch, ...resumePatch(state, switched), origin });
    settlePick(result, next.selectedSource);
    const reselected = next.selectedSource !== state.selectedSource;
    if (reselected) emitSelected();
    emitSources();
    events.emit({ type: 'listSettled', switched, reselected });
  };

  const select = (name: string | null): void => {
    if (name === null) pick = null;
    else decide(name);
    store.patch({ selectedSource: name });
    emitSelected();
  };

  const rename = (from: string, to: string): void => {
    const { selectedSource, sources } = store.get();
    if (selectedSource !== from) return;
    decide(to);
    store.patch({ selectedSource: to, sources: sources.map((s) => (s.name === from ? { ...s, name: to } : s)) });
    emitSelected();
    emitSources();
  };

  return { applyList, select, rename, announceSwitch: collection.announce, interrupt: collection.interrupt };
};
