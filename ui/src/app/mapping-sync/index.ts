import type { Mapping } from '../../model/mapping';
import type { ObsClient } from '../../obs/client';
import type { Action } from '../../editor/reducer';
import { initialEditorState, type EditorState } from '../../editor/state';
import { createEmitter } from '../emitter';
import { createTerminator } from '../terminator';
import { createPluginFeed } from './plugin-feed';
import { createRequestIds, isOwnRequestId, randomNonce } from './request-ids';
import type { LoadResult, SourceSession } from './source-session';
import { createSwitcher, type SwitcherDeps, type SwitcherEvent } from './switcher';

export type { LoadResult } from './source-session';

export type MappingSyncDeps = {
  client: ObsClient;
  now: () => number;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
  resyncIdleMs?: number;
  sendIntervalMs?: number;
  /** Prefix of every requestId this instance sends; random by default so two docks never collide. */
  instanceNonce?: string;
  /** Initial connectivity; defaults to false until reconnect(). */
  online?: boolean;
};

export type MappingSyncState = { source: string | null; editor: EditorState | null; overlayEnabled: boolean; online: boolean };

/** `importRefused`: an import was asked for while offline. */
export type MappingSyncEvent = SwitcherEvent | { type: 'importRefused' };

const RESYNC_IDLE_MS = 2000;
const SEND_INTERVAL_MS = 33;

const stateOf = (s: SourceSession | null, online: boolean): MappingSyncState => ({
  source: s?.source() ?? null,
  editor: s?.getEditor() ?? null,
  overlayEnabled: s?.getOverlayEnabled() ?? false,
  online,
});

const sameState = (a: MappingSyncState, b: MappingSyncState): boolean => a.source === b.source && a.editor === b.editor && a.overlayEnabled === b.overlayEnabled && a.online === b.online;

const isLateEcho = (s: SourceSession, requestId: string | null, nonce: string): boolean =>
  requestId !== null && isOwnRequestId(nonce, requestId) && !s.getEditor().inFlight.some((e) => e.requestId === requestId);

const routeToActive = (current: () => SourceSession | null, nonce: string) => ({
  onMapping: (source: string, mapping: Mapping, overlayEnabled: boolean | undefined, requestId: string | null): void => {
    const s = current();
    if (s?.source() !== source) return;
    if (isLateEcho(s, requestId, nonce)) s.applyStaleEcho(overlayEnabled);
    else s.applyRemote(mapping, overlayEnabled, requestId);
  },
});

/** Fetch only: one GetMapping, touching neither the active session nor any listener. */
const loader =
  (client: ObsClient, feed: ReturnType<typeof createPluginFeed>) =>
  async (source: string): Promise<LoadResult> => {
    const seq = feed.sequence(source);
    const r = await client.getMapping(source);
    if (!r.ok) throw new Error(r.error);
    return { editor: initialEditorState(r.mapping), overlayEnabled: r.overlayEnabled, seq };
  };

const whenAlive =
  (isDisposed: () => boolean) =>
  <A extends unknown[]>(fn: (...args: A) => void) =>
  (...args: A): void => {
    if (!isDisposed()) fn(...args);
  };

/** An import is a direct write, so it is refused while offline rather than queued. */
const importer =
  (switcher: ReturnType<typeof createSwitcher>, emit: (e: MappingSyncEvent) => void) =>
  async (mapping: Mapping): Promise<boolean> => {
    if (switcher.isOnline()) return switcher.current()?.applyImport(mapping) ?? false;
    emit({ type: 'importRefused' });
    return false;
  };

/** Ways to close sessions without sending; true when an unsent edit was thrown away. */
const createAbandons = (switcher: ReturnType<typeof createSwitcher>, isDisposed: () => boolean) => ({
  /** Closes every session. */
  abandonAll: (): boolean => !isDisposed() && switcher.abandonAll(),
  /** abandonAll() for a move to another OBS, where a source of the same name is not the one whose overlay this dock turned on. */
  abandonOrigin: (): boolean => !isDisposed() && switcher.abandonOrigin(),
  /** abandonAll() for the sources of these names only, which other sources have replaced. */
  abandonReplaced: (sources: readonly string[]): boolean => !isDisposed() && switcher.abandonReplaced(sources),
  /** abandonAll() for the sources missing from this complete list. */
  abandonRemoved: (listed: readonly string[]): boolean => !isDisposed() && switcher.abandonRemoved(listed),
  /** abandonAll() for the sources that hold an unsent edit only. */
  abandonUnsent: (): boolean => !isDisposed() && switcher.abandonUnsent(),
});

/** getState() keeps returning the same object until a field changes. */
const createSnapshot = (read: () => MappingSyncState, online: boolean) => {
  let snapshot: MappingSyncState = { source: null, editor: null, overlayEnabled: false, online };
  return (): MappingSyncState => {
    const next = read();
    if (!sameState(snapshot, next)) snapshot = next;
    return snapshot;
  };
};

const switcherDeps = (deps: MappingSyncDeps, nonce: string, feed: ReturnType<typeof createPluginFeed>, emit: (e: MappingSyncEvent) => void): SwitcherDeps => ({
  client: deps.client,
  feed,
  now: deps.now,
  setTimer: deps.setTimer,
  clearTimer: deps.clearTimer,
  idleMs: deps.resyncIdleMs ?? RESYNC_IDLE_MS,
  sendIntervalMs: deps.sendIntervalMs ?? SEND_INTERVAL_MS,
  nextRequestId: createRequestIds(nonce),
  online: deps.online ?? false,
  emit,
});

/**
 * Construction, getState() and load() start nothing. watchRemote() / startResync() are the only long-running
 * effects and return their stop; open() switches source (draining the old one), dispatch() may send.
 */
export const createMappingSync = (deps: MappingSyncDeps) => {
  const events = createEmitter<MappingSyncEvent>();
  let disposed = false;
  const getState = createSnapshot(() => stateOf(switcher.current(), switcher.isOnline()), deps.online ?? false);

  const emit = (e: MappingSyncEvent): void => {
    if (disposed) return;
    getState();
    events.emit(e);
  };

  const nonce = deps.instanceNonce ?? randomNonce();
  const feed = createPluginFeed({
    client: deps.client,
    ...routeToActive(() => switcher.current(), nonce),
    onOverlay: (source, enabled) => switcher.overlayChanged(source, enabled),
  });

  const switcher = createSwitcher(switcherDeps(deps, nonce, feed, emit));

  const dispose = (): void => {
    if (disposed) return;
    switcher.dispose();
    feed.stop();
    disposed = true;
    events.clear();
  };

  const live = whenAlive(() => disposed);

  return {
    getState,
    subscribe: events.subscribe,
    /** One GetMapping, no effects. watchRemote() must already be running so its seq lets open() catch up (I3 guarantee). */
    load: loader(deps.client, feed),
    /** Switches source: flushes (or drains) the old one to itself, applies changes seen since load(), sends the selection. */
    open: live(switcher.open),
    close: live(switcher.close),
    /** The source goes on under a new name; whatever had that name before must have been abandoned. */
    renameSource: live(switcher.renameSource),
    /** An input was renamed: surfaces that show it follow, in the history and in edits not delivered yet too. */
    renameInput: live(switcher.renameInput),
    /** Tells later whether the session open now still is, under whatever name. */
    trackOpen: switcher.trackOpen,
    ...createAbandons(switcher, () => disposed),
    dispatch: (action: Action): void => switcher.current()?.dispatch(action),
    /** Marks offline: edits stay pending and nothing is sent until reconnect(). */
    goOffline: live(switcher.goOffline),
    /** Marks online, resends pending edits (also to a draining old source), then reloads or refreshes the overlay flag. */
    reconnect: (): Promise<void> => (!disposed ? switcher.reconnect() : Promise.resolve()),
    /** Applies the plugin's current mapping (GetMapping) to the active source, dropping the answer if an edit raced it. */
    reload: async (): Promise<void> => {
      await switcher.current()?.reload();
    },
    setOverlay: (enabled: boolean): void => switcher.current()?.setOverlay(enabled),
    applyImport: importer(switcher, emit),
    /** Subscribes MappingChanged/OverlayChanged of all sources until the returned stop (idempotent). */
    watchRemote: (): (() => void) => feed.watch(),
    /** Runs the idle and divergence resyncs on the active source (and the ones opened later) until the returned stop. */
    startResync: switcher.startResync,
    isDisposed: (): boolean => disposed,
    dispose,
    ...createTerminator(dispose),
  };
};

export type MappingSync = ReturnType<typeof createMappingSync>;
