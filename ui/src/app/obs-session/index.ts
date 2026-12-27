import type { MappingRename } from '../../mapping-key';
import type { MappingSourceInfo, ObsClient, ObsConnection } from '../../obs/client';
import type { ConnState } from '../../obs/connection';
import { DEFAULT_URL, STORAGE_KEYS } from '../../storage';
import { createEmitter, type Emitter } from '../emitter';
import { createStore, type Store } from '../store';
import { createTerminator } from '../terminator';
import { missArrivals, NO_ARRIVALS, type Arrivals } from './arrivals';
import { createCatalog } from './catalog';
import { createChangeGate } from './change-gate';
import type { SwitchReason } from './collection-tracker';
import { createConnDriver } from './conn-driver';
import { createSelection } from './selection';
import type { SourceUuids } from './source-identity';
import type { ConnSettings } from './types';

export type { SwitchReason } from './collection-tracker';
export type { ConnSettings } from './types';
export type { MappingSourceInfo } from '../../obs/client';

export type ObsSessionState = {
  conn: ConnState;
  settings: ConnSettings;
  sources: readonly MappingSourceInfo[];
  sourcesError: string | null;
  inputs: readonly string[];
  selectedSource: string | null;
  /** Which source each name stands for; a name is missing while OBS cannot tell. */
  uuids: SourceUuids;
  /** Tells whether a name kept its source while OBS could not name it. */
  arrivals: Arrivals;
  /** Where the lists came from; settings.url may already name the next OBS, and a null collection could not be named. */
  origin: { url: string; collection: string | null } | null;
  /** From a lost connection or a collection change until a list arrives: loads and writes wait. */
  paused: boolean;
  /** A pause while connected has lasted long enough to offer the user a reload. */
  stalled: boolean;
  /** Bumped whenever a pause ends or the selected source was recreated: loads made before it are stale. */
  resumes: number;
  /** Bumped on a collection switch: what was built for the earlier collection starts over. */
  generation: number;
};

export type ObsSessionEvent =
  | { type: 'connChanged'; conn: ConnState }
  | { type: 'sourcesChanged'; sources: readonly MappingSourceInfo[]; error: string | null }
  | { type: 'inputsChanged'; inputs: readonly string[] }
  | { type: 'selectedSourceChanged'; source: string | null }
  /** Emitted before the state moves to the new collection. */
  | { type: 'collectionSwitched'; reason: SwitchReason }
  /** Emitted before the state moves on: these names now belong to other sources than before. */
  | { type: 'sourcesRecreated'; names: readonly string[] }
  /** Emitted before the state moves on: nothing can tell whether the sources are still the ones from before the pause. */
  | { type: 'sourcesUnconfirmed' }
  /** Emitted before the state moves on: an input, or the scene collection itself, goes by another name. */
  | { type: 'renaming'; rename: MappingRename }
  /** Emitted after the selection has followed. */
  | { type: 'sourceRenamed'; from: string; to: string }
  /** A pause began, or one under way became stalled. */
  | { type: 'paused' }
  /** The lists and the selection now agree: loads and held edits may go ahead. */
  | { type: 'listSettled'; switched: boolean; recreated: boolean; reselected: boolean };

export type ObsSessionDeps = {
  connection: ObsConnection;
  storage: { read(key: string, fallback: string): string; write(key: string, value: string): void };
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
};

type Storage = ObsSessionDeps['storage'];

const initialState = (): ObsSessionState => ({
  conn: { kind: 'idle' },
  settings: { url: DEFAULT_URL, password: '' },
  sources: [],
  sourcesError: null,
  inputs: [],
  selectedSource: null,
  uuids: new Map(),
  arrivals: NO_ARRIVALS,
  origin: null,
  paused: false,
  stalled: false,
  resumes: 0,
  generation: 0,
});

const readSettings = (storage: Storage): ConnSettings => ({ url: storage.read(STORAGE_KEYS.url, DEFAULT_URL), password: storage.read(STORAGE_KEYS.password, '') });

const writeSettings = (storage: Storage, { url, password }: ConnSettings): void => {
  storage.write(STORAGE_KEYS.url, url);
  storage.write(STORAGE_KEYS.password, password);
};

const sameSettings = (a: ConnSettings, b: ConnSettings): boolean => a.url === b.url && a.password === b.password;

const wireParts = ({ connection, storage, setTimer, clearTimer }: ObsSessionDeps, store: Store<ObsSessionState>, events: Emitter<ObsSessionEvent>) => {
  const selection = createSelection({ storage, store, events });
  const catalog = createCatalog({
    client: () => connection.client,
    retries: () => gate.rejoining(),
    unfinished: selection.isUnfinished,
    onSources: (listing) => {
      gate.listed();
      selection.applyList(listing);
    },
    onRetrying: (error) => {
      const { sources } = store.patch({ sourcesError: error });
      events.emit({ type: 'sourcesChanged', sources, error });
    },
    onInputs: (inputs) => {
      store.patch({ inputs });
      events.emit({ type: 'inputsChanged', inputs });
    },
    setTimer,
    clearTimer,
  });
  const gate = createChangeGate({ store, events, catalog, selection, setTimer, clearTimer });
  const driver = createConnDriver({
    connection,
    settings: () => store.get().settings,
    setTimer,
    clearTimer,
    onChange: (conn) => {
      if (conn.kind !== 'open') gate.disconnected();
      store.patch(conn.kind === 'open' ? { conn } : { conn, arrivals: missArrivals(store.get().arrivals) });
      if (conn.kind === 'open') gate.connected();
      events.emit({ type: 'connChanged', conn });
    },
  });
  return { catalog, driver, selection, gate };
};

/** What OBS announces about the inputs and the scene collection. */
const createAnnounced = (gate: ReturnType<typeof createChangeGate>) => ({
  inventoryChanged: gate.inventoryChanged,
  inputCreated: gate.created,
  collectionChanging: gate.start,
  collectionChanged: gate.finish,
});

const restoreSettings = (storage: Storage, store: Store<ObsSessionState>): void => {
  const settings = readSettings(storage);
  if (!sameSettings(settings, store.get().settings)) store.patch({ settings });
};

/**
 * Construction does nothing and getState() returns defaults until start() restores the stored settings and connects.
 * connect(settings) persists them and reconnects; both retry with backoff until disconnect()/dispose().
 * Source and input lists load only via reloadSources()/reloadInputs(); a source is selected only from a list or by the user.
 * reloadInputs() retries a failed list a few times; after a reconnect, reloadSources() does too before the failure ends the pause.
 */
export const createObsSession = ({ connection, storage, setTimer, clearTimer }: ObsSessionDeps) => {
  const store = createStore(initialState());
  const events = createEmitter<ObsSessionEvent>();
  let disposed = false;
  const { catalog, driver, selection, gate } = wireParts({ connection, storage, setTimer, clearTimer }, store, events);

  const start = (): void => {
    if (disposed) return;
    restoreSettings(storage, store);
    driver.start();
  };

  const connect = (settings: ConnSettings): void => {
    if (disposed) return;
    writeSettings(storage, settings);
    store.patch({ settings });
    driver.reconnect();
  };

  const whileAlive =
    <A extends unknown[]>(command: (...args: A) => void) =>
    (...args: A): void => {
      if (!disposed) command(...args);
    };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    driver.dispose();
    gate.dispose();
    events.clear();
    void connection.disconnect();
  };
  return {
    getState: store.get,
    get client(): ObsClient {
      return connection.client;
    },
    subscribe: events.subscribe,
    start,
    connect,
    disconnect: driver.stop,
    selectSource: whileAlive(selection.select),
    renameSource: whileAlive(gate.rename),
    reloadSources: gate.reloadSources,
    reloadInputs: catalog.reloadInputs,
    ...createAnnounced(gate),
    isDisposed: (): boolean => disposed,
    dispose,
    ...createTerminator(dispose),
  };
};

export type ObsSession = ReturnType<typeof createObsSession>;
