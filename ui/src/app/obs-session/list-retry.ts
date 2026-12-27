export type ListRetryDeps = {
  retry: () => void;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
};

const RETRY_DELAYS_MS = [500, 1000, 2000] as const;

/** The waits between attempts at a list; nothing is scheduled until next(). */
export const createListRetry = ({ retry, setTimer, clearTimer }: ListRetryDeps) => {
  let used = 0;
  let timer: unknown = null;

  return {
    /** Schedules one more attempt; false when they are used up. */
    next: (): boolean => {
      const delay = RETRY_DELAYS_MS[used];
      if (delay === undefined) return false;
      used = used + 1;
      timer = setTimer(() => {
        timer = null;
        retry();
      }, delay);
      return true;
    },
    /** Cancels the scheduled attempt and starts the count over. */
    reset: (): void => {
      if (timer !== null) clearTimer(timer);
      timer = null;
      used = 0;
    },
  };
};
