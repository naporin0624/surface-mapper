import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { messagesAtom } from '../../i18n/messages-atom';
import type { Mapping } from '../../model/mapping';
import { fakeObs, mapping, withCollections } from '../../test/fake-obs';
import { recordNotices } from '../../test/notices';
import { buildStore, settle } from '../../test/store-harness';
import { activateMappingAtom, importAtom, mappingViewAtom, setOverlayAtom } from '../mapping';
import { loadGenerationAtom, selectedSourceAtom, selectSourceAtom } from '../session';
import { lifecycleAtom } from '.';

const RETRY_MS = 5000;
const noop = (): void => undefined;
const never = <T>(): Promise<T> => new Promise<T>(noop);

/** `Map` open next to the others, as the app mounts it. */
const opened = async (others: Record<string, Mapping> = { Other: mapping(20) }) => {
  const sources: Record<string, Mapping> = { Map: mapping(10), ...others };
  const obs = fakeObs(mapping(10));
  withCollections(obs, { A: sources }, 'A');
  const { store, instances } = buildStore(obs);
  const { sync } = instances;
  const notices = recordNotices(store);
  store.sub(mappingViewAtom, noop);
  store.sub(lifecycleAtom, noop);
  await settle();
  const open = async (name: string): Promise<void> => {
    store.set(selectSourceAtom, name);
    await store.set(activateMappingAtom);
    await settle();
  };
  const requests = [obs.getMapping, obs.setMapping, obs.setOverlay];
  await open('Map');
  return {
    obs,
    sources,
    store,
    sync,
    notices,
    open,
    edit: (size: number): void => sync.dispatch({ type: 'setGrid', size }),
    /** From here on only what is asked after the disconnect counts. */
    drop: (): void => {
      obs.dropSocket();
      requests.forEach((request) => request.mockClear());
    },
    reconnect: (): Promise<void> => settle(RETRY_MS),
    asked: (name: string): number => requests.flatMap((request) => request.mock.calls as unknown[][]).filter(([source]) => source === name).length,
    selected: (): string | null => store.get(selectedSourceAtom),
    discarded: store.get(messagesAtom).errorDiscardedRemoved,
    noAnswer: store.get(messagesAtom).errorEmptyResponse,
  };
};

describe('a Mapping removed while disconnected', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is left without asking for it, quietly when nothing was unsent', async () => {
    const { sources, drop, reconnect, asked, selected, store, sync, notices } = await opened();
    drop();
    delete sources['Map'];
    await reconnect();
    expect(asked('Map')).toBe(0);
    expect(notices()).toEqual([]);
    expect(selected()).toBe('Other');
    await store.set(activateMappingAtom);
    expect(sync.getState()).toMatchObject({ source: 'Other', online: true });
  });

  it.each([
    ['another one is selected', { Other: mapping(20) }, 'Other'],
    ['none can be selected', { Other: mapping(20), Third: mapping(30) }, null],
    ['none is left', {}, null],
  ])('tells that its unsent edit is discarded when %s', async (_case, others, next) => {
    const { sources, edit, drop, reconnect, asked, selected, notices, discarded } = await opened(others);
    drop();
    edit(30);
    delete sources['Map'];
    await reconnect();
    expect(asked('Map')).toBe(0);
    expect(notices()).toEqual([discarded]);
    expect(selected()).toBe(next);
  });

  it('tells the same for one left before the disconnect, and keeps the open one', async () => {
    const { obs, sources, open, edit, drop, reconnect, asked, sync, notices, discarded } = await opened();
    obs.setMapping.mockImplementationOnce(never);
    edit(30);
    edit(40);
    await open('Other');
    drop();
    edit(50);
    delete sources['Map'];
    await reconnect();
    expect(asked('Map')).toBe(0);
    expect(sources['Other']?.grid.size).toBe(50);
    expect(sync.getState().source).toBe('Other');
    expect(notices()).toEqual([discarded]);
  });

  it('fails the import it had not answered', async () => {
    const { obs, store, sources, drop, reconnect, asked, notices, noAnswer } = await opened();
    obs.setMapping.mockImplementationOnce(never);
    const outcome = store.set(importAtom, { source: 'Map', generation: store.get(loadGenerationAtom) }, mapping(70));
    await settle();
    drop();
    delete sources['Map'];
    await reconnect();
    expect(await outcome).toBe(false);
    expect(asked('Map')).toBe(0);
    expect(notices()).toEqual([noAnswer]);
  });

  it('is left without switching off the overlay this dock had turned on', async () => {
    const { store, sources, drop, reconnect, asked, notices } = await opened();
    store.set(setOverlayAtom, true);
    drop();
    delete sources['Map'];
    await reconnect();
    expect(asked('Map')).toBe(0);
    expect(notices()).toEqual([]);
  });
});

describe('a Mapping that may still be there', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('gets its unsent edit when only the others were removed', async () => {
    const { sources, edit, drop, reconnect, notices } = await opened();
    drop();
    edit(30);
    delete sources['Other'];
    await reconnect();
    expect(sources['Map']?.grid.size).toBe(30);
    expect(notices()).toEqual([]);
  });

  it('gets its unsent edit when the list cannot be read', async () => {
    const { obs, sources, edit, drop, reconnect, notices, discarded } = await opened();
    drop();
    edit(30);
    obs.listMappingSources.mockResolvedValue({ ok: false, error: 'not ready' });
    await settle(60_000);
    await reconnect();
    expect(sources['Map']?.grid.size).toBe(30);
    expect(notices()).not.toContain(discarded);
  });
});
