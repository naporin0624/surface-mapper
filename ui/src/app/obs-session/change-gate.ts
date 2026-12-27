import type { Emitter } from '../emitter';
import type { Store } from '../store';
import type { ObsSessionEvent, ObsSessionState } from '.';
import type { createCatalog } from './catalog';
import type { createSelection } from './selection';

export type ChangeGateDeps = {
  store: Store<ObsSessionState>;
  events: Emitter<ObsSessionEvent>;
  catalog: ReturnType<typeof createCatalog>;
  selection: ReturnType<typeof createSelection>;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
};

/** How long a change may stay unfinished before the user's reload gets out of it. */
const CHANGE_OVERDUE_MS = 5000;

/** Whether a change is under way, and whether it has lasted too long to still be believed. */
const createChangeClock = ({ setTimer, clearTimer }: Pick<ChangeGateDeps, 'setTimer' | 'clearTimer'>) => {
  let changing = false;
  let overdue = false;
  let timer: unknown = null;

  const end = (): void => {
    if (timer !== null) clearTimer(timer);
    timer = null;
    changing = false;
    overdue = false;
  };

  return {
    changing: (): boolean => changing,
    overdue: (): boolean => overdue,
    begin: (): void => {
      end();
      changing = true;
      timer = setTimer(() => {
        overdue = true;
      }, CHANGE_OVERDUE_MS);
    },
    end,
  };
};

/** What holds the lists back: a scene collection change under way, or a lost connection. */
export const createChangeGate = ({ store, events, catalog, selection, setTimer, clearTimer }: ChangeGateDeps) => {
  const clock = createChangeClock({ setTimer, clearTimer });
  let changedSinceConnect = false;

  const pause = (): void => {
    store.patch({ paused: true });
    events.emit({ type: 'paused' });
  };

  return {
    /** Whether the pause is only a reconnect's: what it holds back may still belong to the collection. */
    rejoining: (): boolean => store.get().paused && store.get().conn.kind === 'open' && !changedSinceConnect,
    start: (): void => {
      changedSinceConnect = true;
      clock.begin();
      selection.collection.begin();
      catalog.invalidate();
      pause();
    },
    finish: (): void => {
      changedSinceConnect = true;
      clock.end();
      selection.collection.announce();
      pause();
    },
    /** The next connection starts clean; answers from this one are stale. */
    disconnected: (): void => {
      changedSinceConnect = false;
      clock.end();
      catalog.invalidate();
      selection.collection.interrupt();
      store.patch({ paused: true });
    },
    /** The user's reload also gets out of a change that never reported its end. */
    reloadSources: (): Promise<void> => {
      if (clock.changing() && !clock.overdue()) return Promise.resolve();
      clock.end();
      return catalog.reloadSources();
    },
    /** Ignored while changing, when the lists are partial. */
    inventoryChanged: (): void => {
      if (clock.changing()) return;
      void catalog.reloadSources();
      void catalog.reloadInputs();
    },
    rename: (from: string, to: string): void => {
      if (!clock.changing()) selection.rename(from, to);
    },
    dispose: (): void => {
      clock.end();
      catalog.dispose();
    },
  };
};
