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

type Send<T> = () => Promise<VendorResult<T>>;

/** Sends again after a while, as long as it is still `wanted`, when OBS was not ready for the request. */
const createReadySender = ({ setTimer }: Pick<SourceNameDeps, 'setTimer'>) => {
  const attempt = async <T>(send: Send<T>, wanted: () => boolean, [wait, ...later]: readonly number[]): Promise<VendorResult<T>> => {
    const r = await send();
    if (r.ok || r.notReady !== true || wait === undefined || !wanted()) return r;
    await new Promise<void>((resolve) => void setTimer(resolve, wait));
    return wanted() ? attempt(send, wanted, later) : r;
  };
  return <T>(send: Send<T>, wanted: () => boolean): Promise<VendorResult<T>> => attempt(send, wanted, NOT_READY_WAITS_MS);
};

/** The name OBS knows one source by, which every request of its session is addressed to. */
export const createSourceName = ({ initial, ...timers }: SourceNameDeps) => {
  const renames = createRenameWait(timers);
  const sendWhenReady = createReadySender(timers);
  let current = initial;

  /** Sends the request, waiting until OBS is ready, and once more to the new name after a rename, while still `wanted`. */
  const ask = async <T>(request: (name: string) => Promise<VendorResult<T>>, wanted: () => boolean): Promise<VendorResult<T>> => {
    const name = current;
    const r = await sendWhenReady(() => request(name), wanted);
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
