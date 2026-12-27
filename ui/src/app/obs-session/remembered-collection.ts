import type { Store } from '../store';
import type { MappingRename } from '../../mapping-key';
import type { Listing } from './catalog';
import { createCollectionTracker, type CollectionMove, type SwitchReason } from './collection-tracker';
import type { ObsSessionDeps, ObsSessionState } from '.';
import { createSourceMemory } from './source-memory';

export type RememberedCollectionDeps = { storage: ObsSessionDeps['storage']; store: Store<ObsSessionState> };

export type CollectionChange = { switched: SwitchReason | null; renamed: MappingRename | null };

const changeOf = (move: CollectionMove): CollectionChange => ({
  switched: move.kind === 'switched' ? move.reason : null,
  renamed: move.kind === 'renamed' ? { kind: 'collection', url: move.from.url, from: move.from.name, to: move.to.name } : null,
});

/** The current scene collection and the Mapping source remembered for it; a rename takes the memory along. */
export const createRememberedCollection = ({ storage, store }: RememberedCollectionDeps) => {
  const memory = createSourceMemory(storage);
  const tracker = createCollectionTracker();

  const sightingOf = ({ collection: name, collections: names }: Listing) => ({ url: store.get().settings.url, name, names });

  const hasSelected = ({ result }: Listing): boolean => result.ok && result.sources.some((s) => s.name === store.get().selectedSource);

  return {
    current: tracker.current,
    begin: tracker.begin,
    announce: tracker.announce,
    interrupt: tracker.interrupt,
    recall: (): string | null => memory.recall(tracker.current()),
    remember: (name: string): void => memory.remember(tracker.current(), name),
    isRenaming: (listing: Listing): boolean => tracker.isRenaming(sightingOf(listing)),
    isSwitch: (listing: Listing): boolean => tracker.isSwitch(sightingOf(listing), hasSelected(listing)),
    /** Why the list counts as another collection's, or how the collection was renamed. */
    follow: (listing: Listing): CollectionChange => {
      const move = tracker.observe(sightingOf(listing), hasSelected(listing));
      if (move.kind === 'renamed') memory.move(move.from, move.to);
      return changeOf(move);
    },
  };
};
