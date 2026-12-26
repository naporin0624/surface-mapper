/** Which collection (OBS URL + name) the lists belong to, across answers in which OBS may fail to name it. */
type Listing = { url: string; name: string | null };

type Evidence = { previous: Listing; next: Listing; known: string | null; announced: boolean; interrupted: boolean };

const movedOn = ({ previous, next, known, announced, interrupted }: Evidence): boolean => {
  const renamed = next.name !== null && known !== null && next.name !== known;
  const unidentified = interrupted && (previous.name === null || next.name === null);
  return announced || renamed || unidentified || next.url !== previous.url;
};

export const createCollectionTracker = () => {
  let known: string | null = null;
  let latest: Listing | null = null;
  let announced = false;
  let interrupted = false;

  return {
    current: (): string | null => known,
    /** A change event arrived: whatever is listed next was loaded anew, even under the same name. */
    announce: (): void => {
      announced = true;
    },
    /** The connection was lost: only two names can show that the collection stayed. */
    interrupt: (): void => {
      interrupted = true;
    },
    /** True when the earlier lists are another collection's. */
    observe: (url: string, name: string | null): boolean => {
      const next = { url, name };
      const switched = latest !== null && movedOn({ previous: latest, next, known, announced, interrupted });
      latest = next;
      announced = false;
      interrupted = false;
      known = name ?? (switched ? null : known);
      return switched;
    },
  };
};
