import { atom, type Getter, type Setter } from 'jotai';
import type { MappingSync } from '../../app/mapping-sync';
import type { ObsSession, ObsSessionEvent } from '../../app/obs-session';
import { EDITS_DISCARDED } from '../../i18n/localize-error';
import { instancesAtom } from '../instances';
import { activateUnopenedMappingAtom } from '../mapping';
import { reportErrorAtom } from '../toast';

const reloadCatalog = (session: ObsSession) => (): void => {
  void session.reloadSources();
  void session.reloadInputs();
};

const reportDiscarded = (set: Setter, dropped: boolean): void => {
  if (dropped) set(reportErrorAtom, EDITS_DISCARDED);
};

/** Nothing is asked of a source that is gone; a list that could not be read tells nothing. */
const reconnectListed = (session: ObsSession, sync: MappingSync, set: Setter): void => {
  const { sources, sourcesError } = session.getState();
  if (sourcesError === null) reportDiscarded(set, sync.abandonRemoved(sources.map((s) => s.name)));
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

const followSession =
  (session: ObsSession, sync: MappingSync, set: Setter) =>
  (e: ObsSessionEvent): void => {
    switch (e.type) {
      case 'connChanged':
        return followConnection(session, sync, e.conn.kind === 'open');
      case 'collectionSwitched':
        return reportDiscarded(set, sync.abandonAll());
      case 'sourcesRecreated':
        return reportDiscarded(set, sync.abandonReplaced(e.names));
      case 'sourceRenamed':
        return sync.renameSource(e.from, e.to);
      case 'selectedSourceChanged':
        return closeUnselected(sync, e.source);
      case 'listSettled':
        return resume(session, sync, set, e);
      case 'paused':
      case 'sourcesChanged':
      case 'inputsChanged':
        return;
    }
  };

const watchObs = (session: ObsSession, sync: MappingSync): (() => void)[] => [
  session.client.onInventoryChanged(session.inventoryChanged),
  session.client.onInputRenamed(session.renameSource),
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
  const offErrors = sync.subscribe((e) => e.type === 'error' && set(reportErrorAtom, e.message));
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
