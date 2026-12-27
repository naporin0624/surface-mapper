import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { messagesAtom } from '../../i18n/messages-atom';
import type { Mapping } from '../../model/mapping';
import { fakeObs, mapping, withCollections, type Collections, type FakeObs } from '../../test/fake-obs';
import { recordNotices } from '../../test/notices';
import { buildStore, settle } from '../../test/store-harness';
import { activateMappingAtom, importAtom, importTargetAtom, mappingViewAtom, setOverlayAtom } from '../mapping';
import { loadGenerationAtom, selectSourceAtom } from '../session';
import { lifecycleAtom } from '.';

const RETRY_MS = 5000;
const noop = (): void => undefined;
const never = <T>(): Promise<T> => new Promise<T>(noop);

/** `Map` (grid 10) open next to `Other` (grid 20), as the app mounts it. */
const opened = async (prepare: (obs: FakeObs) => unknown = noop) => {
  const sources: Record<string, Mapping> = { Map: mapping(10), Other: mapping(20) };
  const obs = fakeObs(mapping(10));
  const collections: Collections = { A: sources, B: { Map: mapping(40) } };
  const world = withCollections(obs, collections, 'A');
  prepare(obs);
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
  await open('Map');
  return {
    obs,
    world,
    collections,
    sources,
    store,
    sync,
    notices,
    open,
    edit: (size: number): void => sync.dispatch({ type: 'setGrid', size }),
    reconnect: (): Promise<void> => settle(RETRY_MS),
    grid: (): number | undefined => sync.getState().editor?.mapping.grid.size,
    sent: (): [string, number][] => obs.setMapping.mock.calls.map(([name, m]) => [name, m.grid.size]),
    discarded: store.get(messagesAtom).errorDiscardedRecreated,
    unconfirmed: store.get(messagesAtom).errorDiscardedUnidentified,
    noAnswer: store.get(messagesAtom).errorEmptyResponse,
  };
};

type Made = Awaited<ReturnType<typeof opened>>;

/** 30 is sent without an answer and 40 queued behind it when 70 is imported, unanswered too. */
const importOverQueuedEdit = (made: Made) => {
  const { obs, edit, store } = made;
  obs.setMapping.mockImplementationOnce(never);
  edit(30);
  edit(40);
  obs.setMapping.mockImplementationOnce(never);
  return store.set(importAtom, store.get(importTargetAtom)('Map'), mapping(70));
};

describe('a Mapping recreated under the same name', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is not overwritten by the edit held while disconnected, and is shown instead', async () => {
    const { obs, world, sources, edit, reconnect, grid, sent, notices, discarded, sync } = await opened();
    obs.dropSocket();
    edit(30);
    world.recreate('Map', mapping(77));
    await reconnect();
    expect(sent()).toEqual([]);
    expect(sources['Map']?.grid.size).toBe(77);
    expect(grid()).toBe(77);
    expect(sync.getState().editor?.past).toEqual([]);
    expect(notices()).toEqual([discarded]);
    edit(50);
    await settle(100);
    expect(sent()).toEqual([['Map', 50]]);
  });

  it('is not overwritten by the edit of a Mapping left before the reconnect', async () => {
    const { obs, world, sources, open, edit, reconnect, grid, sent, notices, discarded } = await opened();
    obs.setMapping.mockImplementationOnce(never);
    edit(30);
    edit(40);
    await open('Other');
    obs.dropSocket();
    world.recreate('Map', mapping(77));
    await reconnect();
    expect(sent()).toEqual([['Map', 30]]);
    expect(sources['Map']?.grid.size).toBe(77);
    expect(grid()).toBe(20);
    expect(notices()).toEqual([discarded]);
  });

  it('is not overwritten by the edit an unanswered import had displaced, and the import fails', async () => {
    const made = await opened();
    const outcome = importOverQueuedEdit(made);
    await settle();
    made.obs.dropSocket();
    made.world.recreate('Map', mapping(77));
    await made.reconnect();
    expect(await outcome).toBe(false);
    expect(made.sent().map(([, size]) => size)).toEqual([30, 70]);
    expect(made.sources['Map']?.grid.size).toBe(77);
    expect(made.grid()).toBe(77);
    expect(made.notices()).toEqual([made.noAnswer, made.discarded]);
  });

  it('is not overwritten either when the import belongs to a Mapping left before the reconnect', async () => {
    const made = await opened();
    const outcome = importOverQueuedEdit(made);
    await made.open('Other');
    made.obs.dropSocket();
    made.world.recreate('Map', mapping(77));
    await made.reconnect();
    expect(await outcome).toBe(false);
    expect(made.sent().map(([, size]) => size)).toEqual([30, 70]);
    expect(made.sources['Map']?.grid.size).toBe(77);
  });

  it('is shown quietly when nothing was unsent', async () => {
    const { obs, world, reconnect, grid, notices } = await opened();
    obs.dropSocket();
    world.recreate('Map', mapping(77));
    await reconnect();
    expect(grid()).toBe(77);
    expect(notices()).toEqual([]);
  });

  it('is shown when it was replaced while connected', async () => {
    const { obs, world, edit, grid, sent } = await opened();
    world.recreate('Map', mapping(77));
    obs.changeInventory();
    await settle();
    expect(grid()).toBe(77);
    edit(50);
    await settle(100);
    expect(sent()).toEqual([['Map', 50]]);
  });

  it('keeps the edit held for another Mapping', async () => {
    const { obs, world, edit, reconnect, grid, sent, notices } = await opened();
    obs.dropSocket();
    edit(30);
    world.recreate('Other', mapping(77));
    await reconnect();
    expect(sent()).toEqual([['Map', 30]]);
    expect(grid()).toBe(30);
    expect(notices()).toEqual([]);
  });

  it('is not overwritten when another Mapping takes its name before the first list after the reconnect', async () => {
    const { obs, world, sources, edit, reconnect, grid, sent, notices, discarded } = await opened();
    obs.dropSocket();
    edit(30);
    delete sources['Map'];
    obs.listMappingSources.mockResolvedValueOnce({ ok: false, error: 'not ready' });
    await settle(600);
    world.rename('Other', 'Map');
    await reconnect();
    expect(sent()).toEqual([]);
    expect(sources['Map']?.grid.size).toBe(20);
    expect(grid()).toBe(20);
    expect(notices()).toContain(discarded);
  });

  it('is shown when another Mapping takes its name at once while connected', async () => {
    const { world, sources, edit, grid, sent } = await opened();
    delete sources['Map'];
    world.rename('Other', 'Map');
    await settle();
    expect(grid()).toBe(20);
    edit(50);
    await settle(100);
    expect(sent()).toEqual([['Map', 50]]);
  });

  it('does not disturb what another Mapping still waits for when replaced while connected', async () => {
    const { obs, world, open, edit, grid, sent, notices } = await opened();
    obs.setMapping.mockImplementationOnce(never);
    edit(30);
    await open('Other');
    world.recreate('Other', mapping(77));
    obs.changeInventory();
    await settle(100);
    expect(grid()).toBe(77);
    expect(sent()).toEqual([['Map', 30]]);
    expect(notices()).toEqual([]);
  });

  it.each([
    ['is left alone after the Mapping was recreated', true, 0],
    ['is switched off when it is still the same Mapping', false, 1],
  ])('an overlay this dock had turned on %s', async (_case, recreated, switchOffs) => {
    const { obs, world, store, open, reconnect } = await opened();
    store.set(setOverlayAtom, true);
    obs.dropSocket();
    if (recreated) world.recreate('Map', mapping(77));
    obs.getMapping.mockImplementation(async (name) => ({ ok: true, mapping: mapping(77), overlayEnabled: name === 'Map' }));
    await reconnect();
    await open('Other');
    const off = obs.setOverlay.mock.calls.filter((args: unknown[]) => args[0] === 'Map' && JSON.stringify(args[1]).includes('"enabled":false'));
    expect(off).toHaveLength(switchOffs);
  });
});

describe('a Mapping that is still the same source', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('gets the held edit even when its content changed meanwhile', async () => {
    const { obs, sources, edit, reconnect, sent, notices } = await opened();
    obs.dropSocket();
    edit(30);
    sources['Map'] = mapping(55);
    await reconnect();
    expect(sent()).toEqual([['Map', 30]]);
    expect(notices()).toEqual([]);
  });

  it('gets the held edit under the name it was given before the disconnect', async () => {
    const { obs, world, open, edit, reconnect, sent, notices } = await opened();
    world.rename('Map', 'Wall');
    await open('Wall');
    obs.dropSocket();
    edit(30);
    await reconnect();
    expect(sent()).toEqual([['Wall', 30]]);
    expect(notices()).toEqual([]);
  });

  /** Without uuids nothing tells the new source from the old one. */
  const sendsAsBefore = async ({ obs, world, edit, reconnect, sent, notices }: Made): Promise<void> => {
    obs.dropSocket();
    edit(30);
    world.recreate('Map', mapping(77));
    await reconnect();
    expect(sent()).toEqual([['Map', 30]]);
    expect(notices()).toEqual([]);
  };

  it('gets the held edit as before when OBS never names uuids', async () => {
    await sendsAsBefore(await opened((obs) => obs.listMappingUuids.mockResolvedValue(null)));
  });

  it('gets the held edit as before when the client cannot ask for uuids', async () => {
    await sendsAsBefore(await opened((obs) => delete obs.client.listMappingUuids));
  });

  it('gets the held edit as before when the OBS that comes back names no uuids', async () => {
    const made = await opened();
    made.obs.listMappingUuids.mockResolvedValue(null);
    await sendsAsBefore(made);
  });
});

describe('a Mapping whose uuid cannot be read after a reconnect', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Reopened after 0.5 seconds, then asked 4 times within 3.5 seconds. */
  const REOPENED_MS = 500;
  const GIVE_UP_MS = 3500;

  it('is not overwritten by the held edit when it was recreated and the next request tells so', async () => {
    const { obs, world, edit, reconnect, grid, sent, notices, discarded } = await opened();
    obs.dropSocket();
    edit(30);
    world.recreate('Map', mapping(77));
    obs.listMappingUuids.mockResolvedValueOnce('failed');
    await reconnect();
    expect(sent()).toEqual([]);
    expect(grid()).toBe(77);
    expect(notices()).toEqual([discarded]);
  });

  it('gets the held edit when the next request shows that it is still the same', async () => {
    const { obs, edit, reconnect, sent, notices } = await opened();
    obs.dropSocket();
    edit(30);
    obs.listMappingUuids.mockResolvedValueOnce('failed');
    await reconnect();
    expect(sent()).toEqual([['Map', 30]]);
    expect(notices()).toEqual([]);
  });

  it('is read from OBS instead of getting the held edit once every request has failed', async () => {
    const { obs, edit, grid, sent, notices, unconfirmed } = await opened();
    obs.dropSocket();
    edit(30);
    obs.listMappingUuids.mockResolvedValue('failed');
    await settle(REOPENED_MS + GIVE_UP_MS - 1);
    expect(notices()).toEqual([]);
    await settle(1);
    expect(sent()).toEqual([]);
    expect(grid()).toBe(10);
    expect(notices()).toEqual([unconfirmed]);
    edit(50);
    await settle(100);
    expect(sent()).toEqual([['Map', 50]]);
  });

  it('is not overwritten by the held edit when every request fails again after a later disconnect', async () => {
    const { obs, world, edit, reconnect, grid, sent, notices, unconfirmed } = await opened();
    obs.listMappingUuids.mockResolvedValue('failed');
    obs.dropSocket();
    await reconnect();
    expect(notices()).toEqual([]);
    obs.dropSocket();
    edit(60);
    world.recreate('Map', mapping(77));
    await reconnect();
    expect(sent()).toEqual([]);
    expect(grid()).toBe(77);
    expect(notices()).toEqual([unconfirmed]);
  });

  it('does not get the edit of a Mapping left before the reconnect either, and the open one stays', async () => {
    const { obs, open, edit, sync, reconnect, sent, notices, unconfirmed } = await opened();
    obs.setMapping.mockImplementationOnce(never);
    edit(30);
    await open('Other');
    const isSameOpen = sync.trackOpen();
    obs.dropSocket();
    obs.listMappingUuids.mockResolvedValue('failed');
    await reconnect();
    expect(sent()).toEqual([['Map', 30]]);
    expect(isSameOpen()).toBe(true);
    expect(notices()).toEqual([unconfirmed]);
  });

  it('keeps the undo history when nothing was unsent', async () => {
    const { obs, edit, sync, reconnect, notices } = await opened();
    edit(30);
    await settle(100);
    obs.dropSocket();
    obs.listMappingUuids.mockResolvedValue('failed');
    await reconnect();
    expect(sync.getState().editor?.past).toHaveLength(1);
    expect(notices()).toEqual([]);
  });

  it('still has its overlay switched off when this dock had turned it on', async () => {
    const { obs, store, open, edit, reconnect } = await opened();
    store.set(setOverlayAtom, true);
    obs.dropSocket();
    edit(30);
    obs.listMappingUuids.mockResolvedValue('failed');
    obs.getMapping.mockImplementation(async (name) => ({ ok: true, mapping: mapping(10), overlayEnabled: name === 'Map' }));
    await reconnect();
    await open('Other');
    expect(obs.setOverlay).toHaveBeenCalledWith('Map', expect.objectContaining({ enabled: false }));
  });

  it('does not hold up a switch to another collection', async () => {
    const { obs, world, store } = await opened();
    obs.dropSocket();
    world.moveTo('B');
    obs.listMappingUuids.mockResolvedValue('failed');
    await settle(REOPENED_MS);
    expect(store.get(loadGenerationAtom)).toBe(1);
  });

  it('gets the edit made while the renamed collection was read, once the next request answers', async () => {
    const uuids = new Map([
      ['Map', 'u1'],
      ['Other', 'u2'],
    ]);
    const { obs, collections, sources, world, edit, sent, notices } = await opened((made) => made.listMappingUuids.mockResolvedValue(uuids));
    collections['Renamed'] = sources;
    delete collections['A'];
    world.moveTo('Renamed');
    obs.listMappingUuids.mockResolvedValueOnce('failed');
    obs.finishCollectionChange();
    edit(30);
    await settle(499);
    expect(sent()).toEqual([]);
    await settle(1);
    expect(sent()).toEqual([['Map', 30]]);
    expect(notices()).toEqual([]);
  });
});
