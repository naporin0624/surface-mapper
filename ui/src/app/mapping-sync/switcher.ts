import type { Mapping } from '../../model/mapping';
import type { ObsClient } from '../../obs/client';
import { initialEditorState, type EditorState } from '../../editor/state';
import type { createPluginFeed } from './plugin-feed';
import { createConnectivity } from './connectivity';
import type { RequestIds } from './request-ids';
import { createDrainSet } from './drain-set';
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

type Opening = { source: string; editor: EditorState; overlayEnabled: boolean; online: boolean };

const createSession = (d: SwitcherDeps, draining: ReturnType<typeof createDrainSet>, o: Opening): SourceSession => {
  const session: SourceSession = createSourceSession({
    ...d,
    source: o.source,
    initial: { editor: o.editor, overlayEnabled: o.overlayEnabled },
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

/** Owns the active source session, the old ones still delivering their last edit, and the online flag. */
export const createSwitcher = (d: SwitcherDeps) => {
  const slot = createActiveSlot();
  const draining = createDrainSet();
  const connectivity = createConnectivity({ initial: d.online, active: slot.current, draining, onChange: (online) => d.emit({ type: 'onlineChanged', online }) });

  const leave = (): void => {
    const leaving = slot.take();
    if (leaving === null) return;
    draining.add(leaving);
    if (!leaving.close()) draining.remove(leaving);
  };

  const activate = (source: string, loaded: LoadResult, handed: Mapping | null): void => {
    const updates = d.feed.since(source, loaded.seq);
    const editor = handed === null ? loaded.editor : initialEditorState(handed);
    const created = createSession(d, draining, { source, editor, overlayEnabled: updates.overlay ?? loaded.overlayEnabled, online: connectivity.isOnline() });
    slot.put(created);
    d.emit({ type: 'sourceChanged', source });
    if (slot.current() !== created) return;
    created.begin(handed === null ? updates.mapping : undefined);
    if (handed !== null) created.adopt(handed);
  };

  const open = (source: string, loaded: LoadResult): void => {
    if (slot.current()?.source === source) return;
    leave();
    activate(source, loaded, draining.takeOver(source));
  };

  const close = (): void => {
    if (slot.current() === null) return;
    leave();
    d.emit({ type: 'sourceChanged', source: null });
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
    abandonAll: (): boolean => abandonSessions(slot.take(), draining, d.emit),
    goOffline: connectivity.goOffline,
    reconnect: connectivity.reconnect,
    startResync: slot.startResync,
    dispose,
  };
};
