import type { Mapping } from '../../model/mapping';
import type { ObsClient } from '../../obs/client';
import type { Action } from '../../editor/reducer';
import { canonicalJson, type EditorState } from '../../editor/state';
import { createDispatcher } from './dispatcher';
import { createImports, type HandedImports, type Verdict } from './imports';
import { createInputRename } from './input-rename';
import { createOutbox } from './outbox';
import { createOverlayControl } from './overlay';
import { createReloader } from './reloader';
import { createResync } from './resync';
import type { RequestIds } from './request-ids';
import { createSessionState, type ResyncSnapshot, type SessionState } from './session-state';
import { createSourceName, type SourceName } from './source-name';

export type LoadResult = { editor: EditorState; overlayEnabled: boolean; seq: number };

export type SessionEvent = { type: 'editorChanged'; editor: EditorState } | { type: 'overlayChanged'; enabled: boolean } | { type: 'error'; message: string };

export type SessionDeps = {
  client: ObsClient;
  source: string;
  initial: { editor: EditorState; overlayEnabled: boolean; overlayClaimed: boolean };
  online: boolean;
  now: () => number;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
  idleMs: number;
  sendIntervalMs: number;
  nextRequestId: RequestIds;
  emit: (e: SessionEvent) => void;
  /** Called once a closed session has delivered its last unsent edit and settled its imports. */
  onDrained: () => void;
};

const PLUGIN_ACTIONS: ReadonlySet<Action['type']> = new Set(['load', 'remote', 'resynced', 'staleEcho', 'sent', 'inputRenamed']);

const selectionChanged = (a: EditorState, b: EditorState): boolean =>
  a.selection.surfaceIds !== b.selection.surfaceIds || a.selection.groupIds !== b.selection.groupIds || a.selection.corner !== b.selection.corner;

/** Undo steps from before the disconnect would overwrite a mapping that changed meanwhile, so only an equal one keeps them. */
const reconnectAction = (atDisconnect: Mapping | null, mapping: Mapping): Action => {
  const unchanged = atDisconnect !== null && canonicalJson(atDisconnect) === canonicalJson(mapping);
  return { type: unchanged ? 'resynced' : 'load', mapping };
};

/** Shown only now, but already in the plugin: it was held while a drag was in progress. */
const adoptsHeldRemote = (prev: EditorState, next: EditorState): boolean => next.mapping === prev.pendingRemote;

const isLocalEdit = (prev: EditorState, next: EditorState, action: Action): boolean => !PLUGIN_ACTIONS.has(action.type) && next.mapping !== prev.mapping && !adoptsHeldRemote(prev, next);

type CommitParts = {
  state: SessionState;
  overlay: ReturnType<typeof createOverlayControl>;
  reloader: ReturnType<typeof createReloader>;
  outbox: ReturnType<typeof createOutbox>;
  resync: ReturnType<typeof createResync>;
};

/** Side effects of one reduced action: selection to the plugin, local edits to the outbox, resync bookkeeping. */
const commit = (p: CommitParts, prev: EditorState, next: EditorState, action: Action): void => {
  if (selectionChanged(prev, next)) p.overlay.sendSelection();
  if (isLocalEdit(prev, next, action)) {
    p.state.setMappingAtDisconnect(null);
    p.reloader.invalidate();
    p.outbox.submit(next.mapping, next.dragging);
  }
  if (prev.dragging && !next.dragging) p.outbox.flush();
  p.resync.update();
};

type DeliveryDeps = { session: SessionDeps; source: SourceName; state: SessionState; onSent: (requestId: string, json: string) => void; onSettled: () => void; fail: (message: string) => void };

/** The two ways to the plugin: edits through the outbox, and imports that displace what it holds. */
const createDelivery = ({ session, source, state, onSent, onSettled, fail }: DeliveryDeps) => {
  const { client, now, setTimer, clearTimer, nextRequestId, onDrained } = session;
  const outbox = createOutbox({
    client,
    source,
    state,
    intervalMs: session.sendIntervalMs,
    now,
    setTimer,
    clearTimer,
    nextRequestId,
    onSent,
    onSettled,
    onSubmit: () => imports.overtake(),
    onDrained,
    importing: () => imports.pending(),
    fail,
  });
  const imports = createImports({
    client,
    source,
    state,
    restore: (edit) => outbox.submit(edit, false),
    onSettled: () => {
      onSettled();
      outbox.finishDrain();
    },
    fail,
  });
  return { outbox, imports };
};

/** The collaborating parts of one source session, wired together. Starts nothing. */
const createSessionParts = (d: SessionDeps) => {
  const { client } = d;
  const state = createSessionState(d.initial.editor, d.online);
  // After close() a late refusal of the final flush is still worth showing, so errors skip the closed guard.
  const fail = (message: string): void => d.emit({ type: 'error', message });
  const timers = { setTimer: d.setTimer, clearTimer: d.clearTimer };
  const source = createSourceName({ initial: d.source, ...timers });

  const emitOverlay = (enabled: boolean): void => {
    if (!state.closed()) d.emit({ type: 'overlayChanged', enabled });
  };
  const overlay = createOverlayControl({ client, source, state, initial: d.initial.overlayEnabled, claimed: d.initial.overlayClaimed, emit: emitOverlay, fail });
  const dispatcher = createDispatcher({
    state,
    onCommit: (prev, next, action) => commit({ state, overlay, reloader, outbox, resync }, prev, next, action),
    emit: (editor) => d.emit({ type: 'editorChanged', editor }),
  });
  const applyPlugin = (action: Action): void => dispatcher.dispatch(action);
  const read = (): ResyncSnapshot => ({ editor: state.editor(), online: state.online(), unsent: state.unsent() ?? imports.displaced() });
  const resync = createResync({ client, source, idleMs: d.idleMs, ...timers, read, applyRemote: (mapping) => applyPlugin({ type: 'resynced', mapping }) });
  const { outbox, imports } = createDelivery({ session: d, source, state, onSent: (requestId, json) => applyPlugin({ type: 'sent', requestId, json }), onSettled: () => resync.update(), fail });
  const applyFetched = (action: Action): void => {
    state.setMappingAtDisconnect(null);
    applyPlugin(action);
  };
  const reloader = createReloader({
    client,
    source,
    state,
    applyLoad: (mapping) => applyFetched({ type: 'load', mapping }),
    applyReconnect: (mapping) => applyFetched(reconnectAction(state.mappingAtDisconnect(), mapping)),
    adoptOverlay: overlay.adopt,
    fail,
  });

  return { source, state, dispatcher, overlay, outbox, imports, reloader, resync, applyPlugin };
};

type Parts = ReturnType<typeof createSessionParts>;

/** The import supersedes whatever the queue was holding, which would otherwise overwrite it later. */
const importMapping = (p: Parts, mapping: Mapping): Promise<boolean> => p.imports.send(mapping, p.outbox.discard());

const goOffline = (p: Parts): void => {
  p.state.setOnline(false);
  p.state.setMappingAtDisconnect(p.state.mappingAtDisconnect() ?? p.state.editor().mapping);
  p.reloader.invalidate();
  p.resync.update();
};

const refreshLive = async (p: Parts): Promise<void> => {
  if (p.state.unsent() === null) {
    await p.reloader.reloadAfterReconnect();
    return;
  }
  p.state.setMappingAtDisconnect(null);
  await p.reloader.refreshOverlay();
};

const NO_IMPORTS: Verdict = { copy: null, error: '' };

const reconnect = async (p: Parts): Promise<void> => {
  p.state.setOnline(true);
  p.overlay.reconnected();
  p.resync.update();
  p.overlay.sendSelection();
  // checked before anything is resent, or the plugin would no longer hold what the import left
  const verdict = p.imports.pending() ? await p.imports.check() : NO_IMPORTS;
  if (verdict === null) return;
  p.outbox.reconnect();
  p.imports.conclude(verdict);
  if (!p.state.closed()) await refreshLive(p);
};

const begin = (p: Parts, cachedMapping: Mapping | undefined): void => {
  p.overlay.sendSelection();
  if (cachedMapping === undefined) p.dispatcher.run();
  else p.applyPlugin({ type: 'remote', mapping: cachedMapping, requestId: null });
  p.overlay.announce();
};

/** Flushes the outbox and detaches; true while an unanswered edit or import keeps it alive until settled with this source. */
const close = (p: Parts): boolean => {
  p.state.markClosed();
  p.reloader.invalidate();
  p.resync.dispose();
  const draining = p.outbox.release();
  p.overlay.release();
  return draining;
};

/** What a closed session still owes to its source, for the session that opens it again. */
export type HandedOver = { unsent: Mapping | null; imports: HandedImports };

/** Ends all sending, that of an import waiting to be sent again included; returns the edit that was not delivered. */
const stopSending = (p: Parts): Mapping | null => {
  p.imports.overtake();
  const unsent = p.outbox.discard();
  p.outbox.dispose();
  return unsent;
};

const handOver = (p: Parts): HandedOver => {
  const imports = p.imports.handOver();
  return { unsent: stopSending(p), imports };
};

/** Takes over imports; the check that a hand-over cut short starts again here. */
const adoptImports = async (p: Parts, imports: HandedImports): Promise<void> => {
  p.imports.adopt(imports);
  if (!imports.checking || !p.state.online()) return;
  const verdict = await p.imports.check();
  if (verdict !== null) p.imports.conclude(verdict);
};

/** Retires the session without sending anything, for a source that may no longer be the one it was; true when an edit was lost. */
const abandon = (p: Parts): boolean => {
  p.state.markClosed();
  p.reloader.invalidate();
  p.resync.dispose();
  const displaced = p.imports.abandon();
  return stopSending(p) !== null || displaced;
};

/** abandon() for a source that was replaced under its name: the imports it owed an answer end here. */
const abandonReplaced = (p: Parts): boolean => {
  const lost = abandon(p);
  p.imports.lose();
  return lost;
};

/** The editor starts over under the new name, so a drag in progress never gets its end from there. */
const rename = (p: Parts, from: string, to: string): boolean => {
  const renamed = p.source.rename(from, to);
  if (renamed && p.state.editor().dragging) p.applyPlugin({ type: 'dragEnd' });
  return renamed;
};

const followOverlay = (p: Parts, overlayEnabled: boolean | undefined): void => {
  if (overlayEnabled !== undefined) p.overlay.follow(overlayEnabled);
};

const applyRemote = (p: Parts, mapping: Mapping, overlayEnabled: boolean | undefined, requestId: string | null): void => {
  p.applyPlugin({ type: 'remote', mapping, requestId, unsent: p.state.unsent() !== null });
  followOverlay(p, overlayEnabled);
};

const applyStaleEcho = (p: Parts, overlayEnabled: boolean | undefined): void => {
  p.applyPlugin({ type: 'staleEcho' });
  followOverlay(p, overlayEnabled);
};

/**
 * Everything bound to one OBS source, whatever its name. Nothing runs until commanded: begin() sends the selection and
 * announces the state, dispatch() may send via the throttled queue, close() flushes (or drains) to this source.
 */
export const createSourceSession = (d: SessionDeps) => {
  const p = createSessionParts(d);
  return {
    source: p.source.current,
    rename: (from: string, to: string): boolean => rename(p, from, to),
    /** An input that the mapping may show was renamed, whatever this source itself is called. */
    renameInput: createInputRename({ ...p, dispatch: p.applyPlugin }),
    getEditor: p.state.editor,
    getOverlayEnabled: p.overlay.enabled,
    dispatch: p.applyPlugin,
    begin: (cachedMapping: Mapping | undefined): void => begin(p, cachedMapping),
    goOffline: (): void => goOffline(p),
    reconnect: (): Promise<void> => reconnect(p),
    reload: p.reloader.reload,
    startResync: p.resync.start,
    setOverlay: p.overlay.toggle,
    applyRemote: (mapping: Mapping, overlayEnabled: boolean | undefined, requestId: string | null): void => applyRemote(p, mapping, overlayEnabled, requestId),
    applyStaleEcho: (overlayEnabled: boolean | undefined): void => applyStaleEcho(p, overlayEnabled),
    adoptOverlay: p.overlay.adopt,
    ownsOverlay: p.overlay.owned,
    applyImport: (mapping: Mapping): Promise<boolean> => importMapping(p, mapping),
    /** Whether an edit is still to be sent, or to be given back by an import. */
    holdsEdit: (): boolean => (p.state.unsent() ?? p.imports.displaced()) !== null,
    close: (): boolean => close(p),
    handOver: (): HandedOver => handOver(p),
    adoptImports: (imports: HandedImports): void => void adoptImports(p, imports),
    /** Takes over an edit another session of this source had not delivered yet. */
    adopt: (mapping: Mapping): void => p.outbox.submit(mapping, false),
    abandon: (): boolean => abandon(p),
    abandonReplaced: (): boolean => abandonReplaced(p),
  };
};

export type SourceSession = ReturnType<typeof createSourceSession>;
