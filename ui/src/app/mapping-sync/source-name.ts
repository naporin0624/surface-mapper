import type { VendorResult } from '../../obs/client';

export type SourceNameDeps = {
  initial: string;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
};

/** OBS may answer under the new name before its rename event arrives. */
const RENAME_GRACE_MS = 200;

/** OBS turns requests away while a scene collection loads or it exits. */
const NOT_READY_WAITS_MS: readonly number[] = [500, 1000, 2000];

const isNotFound = (error: string, name: string): boolean => error === `source not found: ${name}`;

/** Waits that end with the next rename, or after the grace. */
const createRenameWait = ({ setTimer, clearTimer }: Pick<SourceNameDeps, 'setTimer' | 'clearTimer'>) => {
  const waiting = new Set<() => void>();

  const wait = (): Promise<void> =>
    new Promise((resolve) => {
      const finish = (): void => {
        clearTimer(timer);
        waiting.delete(finish);
        resolve();
      };
      const timer = setTimer(finish, RENAME_GRACE_MS);
      waiting.add(finish);
    });

  return { wait, end: (): void => waiting.forEach((finish) => finish()) };
};

/** The name OBS knows one source by, which every request of its session is addressed to. */
export const createSourceName = ({ initial, ...timers }: SourceNameDeps) => {
  const renames = createRenameWait(timers);
  let current = initial;

  /** Waits before the next try; the waits left after it, or null when they are used up. */
  const waitUntilReady = async ([wait, ...later]: readonly number[]): Promise<readonly number[] | null> => {
    if (wait === undefined) return null;
    await new Promise<void>((resolve) => void timers.setTimer(resolve, wait));
    return later;
  };

  /** True when the source goes by another name than the one refused, perhaps only after its rename event arrives. */
  const followRename = async (refused: string): Promise<boolean> => {
    if (current === refused) await renames.wait();
    return current !== refused;
  };

  /** Sends the request, again after a while when OBS was not ready and to the new name after a rename, while still `wanted`. */
  const ask = async <T>(request: (name: string) => Promise<VendorResult<T>>, wanted: () => boolean, waits = NOT_READY_WAITS_MS): Promise<VendorResult<T>> => {
    const name = current;
    const r = await request(name);
    if (r.ok || !wanted()) return r;
    if (r.notReady === true) {
      const later = await waitUntilReady(waits);
      return later === null || !wanted() ? r : ask(request, wanted, later);
    }
    if (!isNotFound(r.error, name)) return r;
    return (await followRename(name)) && wanted() ? ask(request, wanted, waits) : r;
  };

  return {
    current: (): string => current,
    /** True when this source is the one that was renamed. */
    rename: (from: string, to: string): boolean => {
      if (current !== from) return false;
      current = to;
      renames.end();
      return true;
    },
    ask,
  };
};

export type SourceName = ReturnType<typeof createSourceName>;
