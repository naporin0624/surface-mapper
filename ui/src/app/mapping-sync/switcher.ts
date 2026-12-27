import type { Mapping } from '../../model/mapping';
import type { ObsClient } from '../../obs/client';
import { initialEditorState, type EditorState } from '../../editor/state';
import type { createPluginFeed } from './plugin-feed';
import { createConnectivity } from './connectivity';
import type { RequestIds } from './request-ids';
import { createDrainSet } from './drain-set';
import { createOverlayClaims } from './overlay-claims';
import { createResyncMode } from './resync-mode';
import { createSourceSession, type LoadResult, type SessionEvent, type SourceSession } from './source-session';

export type SwitcherEvent = SessionEvent | { type: 'sourceChanged'; source: string | null } | { type: 'onlineChanged'; online: boolean };

export type SwitcherDeps = {
  client: ObsClient;
  feed: ReturnType<typeof createPluginFeed>;
  now: () => number;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
  idleMs: number;
  sendIntervalMs: number;
  nextRequestId: RequestIds;
  online: boolean;
  emit: (e: SwitcherEvent) => void;
};

type Opening = { source: string; editor: EditorState; overlayEnabled: boolean; overlayClaimed: boolean; online: boolean };

const createSession = (d: SwitcherDeps, draining: ReturnType<typeof createDrainSet>, o: Opening): SourceSession => {
  const session: SourceSession = createSourceSession({
    ...d,
    source: o.source,
    initial: { editor: o.editor, overlayEnabled: o.overlayEnabled, overlayClaimed: o.overlayClaimed },
    online: o.online,
    onDrained: () => draining.remove(session),
  });
  return session;
};

/** Retires the sessions without sending; true when any of them lost an unsent edit. */
const abandonSessions = (leaving: SourceSession | null, draining: ReturnType<typeof createDrainSet>, emit: SwitcherDeps['emit']): boolean => {
  const droppedActive = leaving?.abandon() ?? false;
  const droppedOld = draining.abandonAll();
  if (leaving !== null) emit({ type: 'sourceChanged', source: null });
  return droppedActive || droppedOld;
};

/** The active session and the resyncs that follow it. */
const createActiveSlot = () => {
  let active: SourceSession | null = null;
  const resyncMode = createResyncMode(() => active);

  return {
    current: (): SourceSession | null => active,
    put: (session: SourceSession): void => {
      active = session;
      resyncMode.attach(session);
    },
    take: (): SourceSession | null => {
      const leaving = active;
      resyncMode.detach();
      active = null;
      return leaving;
    },
    startResync: resyncMode.start,
    dispose: resyncMode.dispose,
  };
};

type OpenerParts = {
  slot: ReturnType<typeof createActiveSlot>;
  draining: ReturnType<typeof createDrainSet>;
  claims: ReturnType<typeof createOverlayClaims>;
  isOnline: () => boolean;
};

/** Moves the active slot from one source to the next, along with what the old session still owes. */
const createOpener = (d: SwitcherDeps, { slot, draining, claims, isOnline }: OpenerParts) => {
  const leave = (): void => {
    const leaving = slot.take();
    if (leaving === null) return;
    draining.add(leaving);
    if (!leaving.close()) draining.remove(leaving);
  };

  const activate = (source: string, loaded: LoadResult, handed: Mapping | null): void => {
    const updates = d.feed.since(source, loaded.seq);
    const editor = handed === null ? loaded.editor : initialEditorState(handed);
    const overlayEnabled = updates.overlay ?? loaded.overlayEnabled;
    const created = createSession(d, draining, { source, editor, overlayEnabled, overlayClaimed: claims.take(source), online: isOnline() });
    slot.put(created);
    d.emit({ type: 'sourceChanged', source });
    if (slot.current() !== created) return;
    created.begin(handed === null ? updates.mapping : undefined);
    if (handed !== null) created.adopt(handed);
  };

  const open = (source: string, loaded: LoadResult): void => {
    const leaving = slot.current();
    if (leaving?.source === source) return;
    if (leaving?.ownedOverlay() === source) {
      claims.keep(source);
      leaving.disownOverlay();
    }
    leave();
    activate(source, loaded, draining.takeOver(source));
  };

  return { leave, open };
};

/** abandonSessions() for the sources that others have replaced under their names. */
const createReplacement =
  ({ slot, draining, claims }: Omit<OpenerParts, 'isOnline'>, emit: SwitcherDeps['emit']) =>
  (sources: readonly string[]): boolean => {
    // the overlay this dock turned on went away with the source
    sources.forEach(claims.take);
    const droppedOld = draining.abandonReplaced(sources);
    const active = slot.current();
    if (active === null || !sources.includes(active.source)) return droppedOld;
    slot.take();
    const dropped = active.abandonReplaced();
    emit({ type: 'sourceChanged', source: null });
    return dropped || droppedOld;
  };

/** abandonReplaced() for the open and draining sources that are not listed any more. */
const createRemoval =
  ({ slot, draining, claims }: Omit<OpenerParts, 'isOnline'>, abandonReplaced: ReturnType<typeof createReplacement>) =>
  (listed: readonly string[]): boolean => {
    const isGone = (source: string): boolean => !listed.includes(source);
    const active = slot.current();
    const left = active !== null && isGone(active.source) ? active : null;
    const overlay = left?.ownedOverlay() ?? null;
    // renamed right before the disconnect: the overlay is still on under the new name
    if (overlay !== null && !isGone(overlay)) claims.keep(overlay);
    return abandonReplaced([...(left === null ? [] : [left.source]), ...draining.sources().filter(isGone)]);
  };

/** Owns the active source session, the old ones still delivering their last edit, and the online flag. */
export const createSwitcher = (d: SwitcherDeps) => {
  const slot = createActiveSlot();
  const draining = createDrainSet();
  const claims = createOverlayClaims();
  const connectivity = createConnectivity({ initial: d.online, active: slot.current, draining, onChange: (online) => d.emit({ type: 'onlineChanged', online }) });

  const { leave, open } = createOpener(d, { slot, draining, claims, isOnline: connectivity.isOnline });

  const close = (): void => {
    if (slot.current() === null) return;
    leave();
    d.emit({ type: 'sourceChanged', source: null });
  };

  const abandonAll = (): boolean => {
    claims.keep(slot.current()?.ownedOverlay() ?? null);
    return abandonSessions(slot.take(), draining, d.emit);
  };

  const abandonReplaced = createReplacement({ slot, draining, claims }, d.emit);

  const sourceRenamed = (from: string, to: string): void => {
    slot.current()?.sourceRenamed(from, to);
    claims.sourceRenamed(from, to);
  };

  /** An overlay turned off elsewhere is no longer this dock's, even with no session open under its name. */
  const overlayChanged = (source: string, enabled: boolean): void => {
    const active = slot.current();
    if (active?.source === source) active.adoptOverlay(enabled);
    if (enabled) return;
    claims.take(source);
    if (active?.ownedOverlay() === source) active.disownOverlay();
  };

  const dispose = (): void => {
    leave();
    slot.dispose();
    draining.abandonAll();
  };

  return {
    current: slot.current,
    isOnline: connectivity.isOnline,
    open,
    close,
    abandonAll,
    abandonReplaced,
    abandonRemoved: createRemoval({ slot, draining, claims }, abandonReplaced),
    sourceRenamed,
    overlayChanged,
    goOffline: connectivity.goOffline,
    reconnect: connectivity.reconnect,
    startResync: slot.startResync,
    dispose,
  };
};
