import type { Emitter } from '../emitter';
import type { Store } from '../store';
import type { ObsSessionEvent, ObsSessionState } from '.';
import { arrive } from './arrivals';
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

/** How long a pause may last before the user is offered a reload, which then also gets out of an unfinished change. */
const STALL_AFTER_MS = 5000;

type StallDeps = Pick<ChangeGateDeps, 'store' | 'events' | 'setTimer' | 'clearTimer'>;

/** The one clock of the current pause phase; nothing runs until restart(). */
const createStallClock = ({ store, events, setTimer, clearTimer }: StallDeps) => {
  let timer: unknown = null;

  const stop = (): void => {
    if (timer !== null) clearTimer(timer);
    timer = null;
    if (store.get().stalled) store.patch({ stalled: false });
  };

  return {
    stop,
    restart: (): void => {
      stop();
      timer = setTimer(() => {
        timer = null;
        store.patch({ stalled: true });
        events.emit({ type: 'paused' });
      }, STALL_AFTER_MS);
    },
  };
};

/** Whether a change is under way. */
const createChange = () => {
  let changing = false;

  return {
    changing: (): boolean => changing,
    begin: (): void => {
      changing = true;
    },
    end: (): void => {
      changing = false;
    },
  };
};

type Change = ReturnType<typeof createChange>;

/** Heeded also during a change. */
const createArrived =
  (store: ChangeGateDeps['store']) =>
  (name: string): void =>
    void store.patch({ arrivals: arrive(store.get().arrivals, name) });

/** The commands a change under way holds back. */
const createGatedCommands = ({ store, catalog, selection }: Pick<ChangeGateDeps, 'store' | 'catalog' | 'selection'>, change: Change) => ({
  /** The user's reload also gets out of a change that never reported its end, once the pause has stalled; the inputs are then another collection's. */
  reloadSources: (): Promise<void> => {
    const unfinished = change.changing();
    if (unfinished && !store.get().stalled) return Promise.resolve();
    change.end();
    if (unfinished) {
      catalog.invalidate();
      void catalog.reloadInputs();
    }
    return catalog.reloadSources();
  },
  /** Ignored while changing, when the lists are partial. */
  inventoryChanged: (): void => {
    if (change.changing()) return;
    void catalog.reloadSources();
    void catalog.reloadInputs();
  },
  rename: (from: string, to: string): void => {
    createArrived(store)(to);
    if (!change.changing()) selection.rename(from, to);
  },
});

/** What holds the lists back: a scene collection change under way, or a lost connection. */
export const createChangeGate = ({ store, events, catalog, selection, setTimer, clearTimer }: ChangeGateDeps) => {
  const clock = createStallClock({ store, events, setTimer, clearTimer });
  const change = createChange();
  let changedSinceConnect = false;

  /** Every call begins a new pause phase. */
  const pause = (): void => {
    store.patch({ paused: true });
    clock.restart();
    events.emit({ type: 'paused' });
  };

  return {
    /** Whether the pause is only a reconnect's: what it holds back may still belong to the collection. */
    rejoining: (): boolean => store.get().paused && store.get().conn.kind === 'open' && !changedSinceConnect,
    start: (): void => {
      changedSinceConnect = true;
      change.begin();
      selection.collection.begin();
      catalog.invalidate();
      pause();
    },
    finish: (): void => {
      changedSinceConnect = true;
      change.end();
      selection.collection.announce();
      catalog.invalidate();
      pause();
    },
    /** The next connection starts clean; answers from this one are stale. */
    disconnected: (): void => {
      changedSinceConnect = false;
      change.end();
      clock.stop();
      catalog.invalidate();
      selection.collection.interrupt();
      store.patch({ paused: true });
    },
    /** Open again: what is still paused now waits for a list. */
    connected: (): void => {
      if (store.get().paused) clock.restart();
    },
    /** A list is about to end the pause. */
    listed: (): void => clock.stop(),
    created: createArrived(store),
    ...createGatedCommands({ store, catalog, selection }, change),
    dispose: (): void => {
      clock.stop();
      catalog.dispose();
    },
  };
};
