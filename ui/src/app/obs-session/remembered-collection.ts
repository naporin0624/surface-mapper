import type { Store } from '../store';
import type { Listing } from './catalog';
import { createCollectionTracker, type SwitchReason } from './collection-tracker';
import type { ObsSessionDeps, ObsSessionState } from '.';
import { createSourceMemory } from './source-memory';

export type RememberedCollectionDeps = { storage: ObsSessionDeps['storage']; store: Store<ObsSessionState> };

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
    /** Why the list counts as another collection's; null when it does not. */
    follow: (listing: Listing): SwitchReason | null => {
      const move = tracker.observe(sightingOf(listing), hasSelected(listing));
      if (move.kind === 'renamed') memory.move(move.from, move.to);
      return move.kind === 'switched' ? move.reason : null;
    },
  };
};
