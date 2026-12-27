import { atom, type Getter, type Setter } from 'jotai';
import type { MappingSync, MappingSyncEvent } from '../../app/mapping-sync';
import type { ObsSession, ObsSessionEvent, SwitchReason } from '../../app/obs-session';
import {
  DISCARDED_ORIGIN_CHANGED,
  DISCARDED_RECREATED,
  DISCARDED_REMOVED,
  DISCARDED_SWITCHED,
  DISCARDED_UNCONFIRMED,
  DISCARDED_UNIDENTIFIED,
  IMPORT_CHECKING,
  IMPORT_DISCONNECTED,
} from '../../i18n/localize-error';
import type { MappingRename } from '../../mapping-key';
import { instancesAtom } from '../instances';
import { renameCollapsedAtom } from '../layers';
import { activateUnopenedMappingAtom, dropPendingImportAtom } from '../mapping';
import { reportErrorAtom } from '../toast';
import { renameUnderlayAtom } from '../underlay';

const reloadCatalog = (session: ObsSession) => (): void => {
  void session.reloadSources();
  void session.reloadInputs();
};

const switchText = (reason: SwitchReason): string => {
  switch (reason) {
    case 'collection':
      return DISCARDED_SWITCHED;
    case 'unconfirmed':
      return DISCARDED_UNCONFIRMED;
    case 'origin':
      return DISCARDED_ORIGIN_CHANGED;
  }
};

const reportDiscarded = (set: Setter, dropped: boolean, text: string): void => {
  if (dropped) set(reportErrorAtom, text);
};

/** Nothing is asked of a source that is gone; a list that could not be read tells nothing. */
const reconnectListed = (session: ObsSession, sync: MappingSync, set: Setter): void => {
  const { sources, sourcesError } = session.getState();
  if (sourcesError === null) reportDiscarded(set, sync.abandonRemoved(sources.map((s) => s.name)), DISCARDED_REMOVED);
  void sync.reconnect();
};

/** Unsent edits are resent and the selection loaded only now that the list agrees with the collection. */
const resume = (session: ObsSession, sync: MappingSync, set: Setter, e: Extract<ObsSessionEvent, { type: 'listSettled' }>): void => {
  if (session.getState().conn.kind !== 'open') return;
  const resuming = !sync.getState().online || e.switched;
  if (resuming) reconnectListed(session, sync, set);
  if (!resuming && !e.recreated) return;
  set(activateUnopenedMappingAtom, e.reselected);
};

const followConnection = (session: ObsSession, sync: MappingSync, open: boolean): void => (open ? reloadCatalog(session)() : sync.goOffline());

const closeUnselected = (sync: MappingSync, source: string | null): void => {
  if (source === null) sync.close();
};

const renameView = (set: Setter, rename: MappingRename): void => {
  set(renameCollapsedAtom, rename);
  void set(renameUnderlayAtom, rename);
};

const followSession =
  (session: ObsSession, sync: MappingSync, set: Setter) =>
  (e: ObsSessionEvent): void => {
    switch (e.type) {
      case 'connChanged':
        return followConnection(session, sync, e.conn.kind === 'open');
      case 'collectionSwitched':
        return reportDiscarded(set, e.reason === 'origin' ? sync.abandonOrigin() : sync.abandonAll(), switchText(e.reason));
      case 'sourcesRecreated':
        return reportDiscarded(set, sync.abandonReplaced(e.names), DISCARDED_RECREATED);
      case 'sourcesUnconfirmed':
        return reportDiscarded(set, sync.abandonUnsent(), DISCARDED_UNIDENTIFIED);
      case 'renaming':
        return renameView(set, e.rename);
      case 'sourceRenamed':
        return sync.renameSource(e.from, e.to);
      case 'selectedSourceChanged':
        set(dropPendingImportAtom);
        return closeUnselected(sync, e.source);
      case 'listSettled':
        set(dropPendingImportAtom);
        return resume(session, sync, set, e);
      default:
        return;
    }
  };

/** Decided when refused: the connection may be back while the list is still awaited. */
const refusalText = (session: ObsSession): string => (session.getState().conn.kind === 'open' ? IMPORT_CHECKING : IMPORT_DISCONNECTED);

const reportSync =
  (session: ObsSession, set: Setter) =>
  (e: MappingSyncEvent): void => {
    if (e.type === 'error') set(reportErrorAtom, e.message);
    if (e.type === 'importRefused') set(reportErrorAtom, refusalText(session));
  };

const watchObs = (session: ObsSession, sync: MappingSync): (() => void)[] => [
  session.client.onInventoryChanged(session.inventoryChanged),
  session.client.onInputCreated(session.inputCreated),
  session.client.onInputRenamed((from, to) => {
    session.renameSource(from, to);
    sync.renameInput(from, to);
  }),
  session.client.onCollectionChanging(() => {
    session.collectionChanging();
    sync.goOffline();
  }),
  session.client.onCollectionChanged(() => {
    session.collectionChanged();
    sync.goOffline();
    reloadCatalog(session)();
  }),
];

/** The only place that starts anything; returns the cleanup that stops it all. */
const start = (get: Getter, set: Setter): (() => void) => {
  const { session, sync } = get(instancesAtom);
  session.cancelTerminate();
  sync.cancelTerminate();
  const stops = [sync.watchRemote(), sync.startResync(), ...watchObs(session, sync)];
  const offSession = session.subscribe(followSession(session, sync, set));
  const offErrors = sync.subscribe(reportSync(session, set));
  session.start();
  return (): void => {
    offSession();
    offErrors();
    for (const stop of stops) stop();
    sync.terminate();
    session.terminate();
  };
};

/** Mount once from App: useAtomValue(lifecycleAtom). */
export const lifecycleAtom = atom(null, (get, set, _command: 'start') => start(get, set));
lifecycleAtom.onMount = (setAtom) => setAtom('start');
