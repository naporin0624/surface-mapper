import type { Collection } from './types';

/** Which collection (OBS URL + name) the lists belong to, across answers in which OBS may fail to name it. */
type Sighting = { url: string; name: string | null; names: readonly string[] | null };

type Signals = { begun: boolean; announced: boolean; interrupted: boolean };

type Evidence = Signals & { previous: Sighting; next: Sighting; known: string | null };

/** Another collection was found, the collection could not be named after an interruption, or the lists come from another URL. */
export type SwitchReason = 'collection' | 'unconfirmed' | 'origin';

export type CollectionMove = { kind: 'stayed' } | { kind: 'renamed'; from: Collection; to: Collection } | { kind: 'switched'; reason: SwitchReason };

const NO_SIGNALS: Signals = { begun: false, announced: false, interrupted: false };

/** Another URL comes first: whatever else differs there follows from it. */
const switchReason = ({ previous, next, known, begun, announced, interrupted }: Evidence): SwitchReason | null => {
  if (next.url !== previous.url) return 'origin';
  const newName = next.name !== null && known !== null && next.name !== known;
  if (begun || announced || newName) return 'collection';
  const unidentified = interrupted && (previous.name === null || next.name === null);
  return unidentified ? 'unconfirmed' : null;
};

/** OBS never announces the beginning of a rename, and unlike a duplicate it leaves no collection of the old name. */
const renameOf = ({ previous, next, known, begun, interrupted }: Evidence): Extract<CollectionMove, { kind: 'renamed' }> | null => {
  const { url, name, names } = next;
  if (begun || interrupted || url !== previous.url) return null;
  if (known === null || name === null || names === null) return null;
  return names.includes(name) && !names.includes(known) ? { kind: 'renamed', from: { url, name: known }, to: { url, name } } : null;
};

export const createCollectionTracker = () => {
  let known: string | null = null;
  let latest: Sighting | null = null;
  let signals = NO_SIGNALS;

  const moveTo = (next: Sighting, stillOpen: boolean): CollectionMove => {
    if (latest === null) return { kind: 'stayed' };
    const evidence = { ...signals, previous: latest, next, known };
    const renamed = stillOpen ? renameOf(evidence) : null;
    if (renamed !== null) return renamed;
    const reason = switchReason(evidence);
    return reason === null ? { kind: 'stayed' } : { kind: 'switched', reason };
  };

  return {
    current: (): Collection | null => (latest === null || known === null ? null : { url: latest.url, name: known }),
    /** OBS is leaving the collection: whatever is listed next is another one, or this one loaded anew. */
    begin: (): void => {
      signals = { ...signals, begun: true };
    },
    /** A change is over: whatever is listed next was loaded anew, even under the same name. */
    announce: (): void => {
      signals = { ...signals, announced: true };
    },
    /** The connection was lost: only two names can show that the collection stayed. */
    interrupt: (): void => {
      signals = { ...signals, interrupted: true };
    },
    /** Renamed, but perhaps still loading: OBS 31 announces the end, OBS 30 announces nothing. */
    isRenaming: (next: Sighting): boolean => latest !== null && !signals.announced && renameOf({ ...signals, previous: latest, next, known }) !== null,
    /** What the list says about the collection of the earlier lists; `stillOpen` when it has the selected Mapping. */
    observe: (next: Sighting, stillOpen: boolean): CollectionMove => {
      const move = moveTo(next, stillOpen);
      latest = next;
      signals = NO_SIGNALS;
      known = next.name ?? (move.kind === 'switched' ? null : known);
      return move;
    },
  };
};
