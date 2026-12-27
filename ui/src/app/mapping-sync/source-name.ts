import type { VendorResult } from '../../obs/client';

export type SourceNameDeps = {
  initial: string;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
};

/** OBS may answer under the new name before its rename event arrives. */
const RENAME_GRACE_MS = 200;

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

  /** Sends the request, and once more to the new name when it was refused because of a rename, while still `wanted`. */
  const ask = async <T>(request: (name: string) => Promise<VendorResult<T>>, wanted: () => boolean): Promise<VendorResult<T>> => {
    const name = current;
    const r = await request(name);
    if (r.ok || !isNotFound(r.error, name) || !wanted()) return r;
    if (current === name) await renames.wait();
    return current === name || !wanted() ? r : ask(request, wanted);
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
