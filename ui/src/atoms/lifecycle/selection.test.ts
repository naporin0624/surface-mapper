import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeObs, mapping, withCollections, type Collections } from '../../test/fake-obs';
import { buildStore, memoryStorage, settle } from '../../test/store-harness';
import { messagesAtom } from '../../i18n/messages-atom';
import { activateMappingAtom, dispatchAtom, mappingViewAtom, retryLoadAtom } from '../mapping';
import { selectedSourceAtom } from '../session';
import { toastAtom } from '../toast';
import { lifecycleAtom } from '.';

const noop = (): void => undefined;

/** The store as the app mounts it: selection, mapping view and toast are all subscribed. */
const start = async (collections: Collections, stored: Record<string, string> = {}) => {
  const obs = fakeObs(mapping(10));
  const world = withCollections(obs, collections, 'A');
  const storage = memoryStorage(stored);
  const built = buildStore(obs, storage);
  const toasts: string[] = [];
  built.store.sub(toastAtom, () => {
    const toast = built.store.get(toastAtom);
    if (toast !== null) toasts.push(toast.text);
  });
  built.store.sub(selectedSourceAtom, noop);
  built.store.sub(mappingViewAtom, noop);
  built.store.sub(lifecycleAtom, noop);
  await settle();
  return { ...built, obs, world, storage, toasts };
};

const requested = (obs: ReturnType<typeof fakeObs>): string[] => obs.getMapping.mock.calls.map(([name]) => name);

describe('Mapping selection across scene collections', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('asks for nothing when the restored name is not in this collection', async () => {
    const { store, obs, toasts } = await start({ A: { Map: mapping(10), Other: mapping(20) } }, { 'surface-mapper.source': 'Gone' });
    expect(obs.getMapping).not.toHaveBeenCalled();
    expect(toasts).toEqual([]);
    expect(store.get(selectedSourceAtom)).toBeNull();
  });

  it('selects from the new collection and never asks for the old name', async () => {
    const { store, obs, world } = await start({ A: { Map: mapping(10), Other: mapping(20) }, B: { NewMap: mapping(40) } }, { 'surface-mapper.source': 'Map' });
    await store.set(activateMappingAtom);
    obs.getMapping.mockClear();
    world.switchTo('B');
    await settle(5000);
    expect(store.get(selectedSourceAtom)).toBe('NewMap');
    expect(requested(obs)).not.toContain('Map');
  });

  it('drops an edit made offline instead of writing it into the other collection', async () => {
    const { store, instances, obs, world, toasts } = await start({ A: { Map: mapping(10) }, B: { Map: mapping(40) } }, { 'surface-mapper.source': 'Map' });
    await store.set(activateMappingAtom);
    obs.dropSocket();
    store.set(dispatchAtom, { type: 'setGrid', size: 20 });
    world.moveTo('B');
    await settle(500);
    expect(obs.setMapping).not.toHaveBeenCalled();
    expect(instances.sync.getState().editor?.mapping.grid.size).toBe(40);
    expect(toasts).toEqual([store.get(messagesAtom).errorEditsDiscarded]);
  });

  /** `Map` open in collection A, which B also has with other content. */
  const sameName = async () => {
    const made = await start({ A: { Map: mapping(10) }, B: { Map: mapping(40) } });
    await made.store.set(activateMappingAtom);
    return made;
  };

  const gridOf = (made: Awaited<ReturnType<typeof sameName>>): number | undefined => made.instances.sync.getState().editor?.mapping.grid.size;

  it('reopens a Mapping of the same name with the new content, quietly when nothing was unsent', async () => {
    const made = await sameName();
    made.world.switchTo('B');
    await settle(5000);
    expect(gridOf(made)).toBe(40);
    expect(made.toasts).toEqual([]);
    made.store.set(dispatchAtom, { type: 'setGrid', size: 50 });
    await settle();
    expect(made.obs.setMapping.mock.calls.map(([, m]) => m.grid.size)).toEqual([50]);
  });

  it('does not open content fetched from the previous collection, however late it arrives', async () => {
    const { store, instances, obs, world } = await start({ A: { Map: mapping(10) }, B: { Map: mapping(40) } });
    const answer = (grid: number) => {
      const arrival = Promise.withResolvers<void>();
      obs.getMapping.mockImplementationOnce(async () => {
        await arrival.promise;
        return { ok: true, mapping: mapping(grid), overlayEnabled: false };
      });
      return arrival;
    };
    const old = answer(10);
    store.set(retryLoadAtom);
    const activation = store.set(activateMappingAtom);
    const fresh = answer(40);
    world.switchTo('B');
    await settle();
    old.resolve();
    await activation;
    expect(instances.sync.getState().source).toBeNull();
    fresh.resolve();
    await settle();
    expect(instances.sync.getState().editor?.mapping.grid.size).toBe(40);
  });

  it('sends the unsent edit as before when the collection is the same on reconnect', async () => {
    const made = await sameName();
    made.obs.dropSocket();
    made.store.set(dispatchAtom, { type: 'setGrid', size: 20 });
    await settle(500);
    expect(made.obs.setMapping.mock.calls.map(([, m]) => m.grid.size)).toEqual([20]);
    expect(made.toasts).toEqual([]);
  });

  it('neither reads nor writes after a reconnect until the list has arrived', async () => {
    const made = await sameName();
    const list = Promise.withResolvers<{ ok: true; sources: { name: string; width: number; height: number }[] }>();
    made.obs.listMappingSources.mockReturnValueOnce(list.promise);
    made.obs.dropSocket();
    made.store.set(dispatchAtom, { type: 'setGrid', size: 20 });
    made.obs.getMapping.mockClear();
    await settle(5000);
    expect(made.obs.getMapping).not.toHaveBeenCalled();
    expect(made.obs.setMapping).not.toHaveBeenCalled();
    list.resolve({ ok: true, sources: [{ name: 'Map', width: 1, height: 1 }] });
    await settle();
    expect(made.obs.setMapping).toHaveBeenCalledTimes(1);
  });

  it('holds edits and ignores partial lists while the collection is changing', async () => {
    const made = await sameName();
    made.obs.startCollectionChange();
    made.obs.listMappingSources.mockClear();
    made.obs.changeInventory();
    made.obs.renameInput('Map', 'Half');
    made.store.set(dispatchAtom, { type: 'setGrid', size: 20 });
    await settle(5000);
    expect(made.obs.listMappingSources).not.toHaveBeenCalled();
    expect(made.obs.setMapping).not.toHaveBeenCalled();
    expect(made.store.get(selectedSourceAtom)).toBe('Map');
    made.world.moveTo('B');
    made.obs.finishCollectionChange();
    await settle(5000);
    expect(made.obs.setMapping).not.toHaveBeenCalled();
    expect(gridOf(made)).toBe(40);
    expect(made.toasts).toEqual([made.store.get(messagesAtom).errorEditsDiscarded]);
  });

  it('closes the session when the selected Mapping is deleted', async () => {
    const collections = { A: { Map: mapping(10), Other: mapping(20), Third: mapping(30) } };
    const { store, instances, obs } = await start(collections, { 'surface-mapper.source': 'Map' });
    await store.set(activateMappingAtom);
    delete (collections.A as Partial<typeof collections.A>).Map;
    obs.changeInventory();
    await settle(5000);
    expect(store.get(selectedSourceAtom)).toBeNull();
    expect(instances.sync.getState().source).toBeNull();
  });

  it('closes the previous Mapping when listing the new collection fails', async () => {
    const made = await sameName();
    made.obs.startCollectionChange();
    made.world.moveTo('B');
    made.obs.listMappingSources.mockResolvedValueOnce({ ok: false, error: 'not ready' });
    made.obs.getMapping.mockClear();
    made.obs.finishCollectionChange();
    await settle(5000);
    expect(made.store.get(selectedSourceAtom)).toBeNull();
    expect(made.instances.sync.getState().source).toBeNull();
    expect(made.obs.getMapping).not.toHaveBeenCalled();
  });

  it('continues under the new name when the selected Mapping is renamed', async () => {
    const collections: Record<'A', Record<string, ReturnType<typeof mapping>>> = { A: { Map: mapping(10), Other: mapping(20) } };
    const { store, obs, storage, toasts } = await start(collections, { 'surface-mapper.source': 'Map' });
    await store.set(activateMappingAtom);
    collections.A = { Wall: mapping(10), Other: mapping(20) };
    obs.renameInput('Map', 'Wall');
    await settle(5000);
    expect(store.get(selectedSourceAtom)).toBe('Wall');
    expect(storage.data.get('surface-mapper.sources')).toBe('{"A":"Wall"}');
    expect(toasts).toEqual([]);
  });
});
