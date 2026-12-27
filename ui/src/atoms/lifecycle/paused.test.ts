import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { messagesAtom } from '../../i18n/messages-atom';
import { fakeObs, mapping, withCollections, type Collections, type FakeObs } from '../../test/fake-obs';
import { buildStore, memoryStorage, settle } from '../../test/store-harness';
import { activateMappingAtom, dispatchAtom, importAtom, importTargetAtom, mappingViewAtom, retryLoadAtom, setOverlayAtom } from '../mapping';
import { connectAtom, reloadSourcesAtom, selectedSourceAtom, selectSourceAtom } from '../session';
import { recordNotices } from '../../test/notices';
import { lifecycleAtom } from '.';

const noop = (): void => undefined;

type Start = { stored?: Record<string, string>; prepare?: (obs: FakeObs) => void };

const start = async (collections: Collections, { stored = {}, prepare }: Start = {}) => {
  const obs = fakeObs(mapping(10));
  const world = withCollections(obs, collections, 'A');
  prepare?.(obs);
  const storage = memoryStorage(stored);
  const built = buildStore(obs, storage);
  const toasts = recordNotices(built.store);
  built.store.sub(selectedSourceAtom, noop);
  built.store.sub(mappingViewAtom, noop);
  built.store.sub(lifecycleAtom, noop);
  await settle();
  const t = () => built.store.get(messagesAtom);
  return { ...built, obs, world, storage, toasts, t };
};

type Made = Awaited<ReturnType<typeof start>>;

/** `Map` open in collection A; B also has a `Map`, with other content. */
const opened = async (options?: Start): Promise<Made> => {
  const made = await start({ A: { Map: mapping(10) }, B: { Map: mapping(40) } }, options);
  await made.store.set(activateMappingAtom);
  return made;
};

const two = (): Collections => ({ A: { Map: mapping(10), Other: mapping(20) }, B: { Map: mapping(40), Other: mapping(50) } });

const written = (made: Made): number[] => made.obs.setMapping.mock.calls.map(([, m]) => m.grid.size);
const requested = (made: Made): string[] => made.obs.getMapping.mock.calls.map(([name]) => name);
const openGrid = (made: Made): number | undefined => made.instances.sync.getState().editor?.mapping.grid.size;
const remembered = (made: Made): unknown => JSON.parse(made.storage.data.get('surface-mapper.sources') ?? '{}');
const edit = (made: Made, size: number): void => made.store.set(dispatchAtom, { type: 'setGrid', size });

/** Reconnects with the next source list held back until release(). */
const reconnectWithoutList = async (made: Made, names: readonly string[]) => {
  const list = Promise.withResolvers<{ ok: true; sources: { name: string; width: number; height: number }[] }>();
  made.obs.listMappingSources.mockReturnValueOnce(list.promise);
  made.obs.dropSocket();
  await settle(500);
  return {
    release: async (): Promise<void> => {
      list.resolve({ ok: true, sources: names.map((name) => ({ name, width: 1, height: 1 })) });
      await settle();
    },
  };
};

describe('while paused', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('import', () => {
    it('is refused during a collection change', async () => {
      const made = await opened();
      made.obs.startCollectionChange();
      made.world.moveTo('B');
      expect(await made.store.set(importAtom, made.store.get(importTargetAtom)('Map'), mapping(70))).toBe(false);
      expect(made.obs.setMapping).not.toHaveBeenCalled();
      expect(made.toasts()).toEqual([made.t().errorImportChecking]);
    });

    it('is refused right after a reconnect', async () => {
      const made = await opened();
      const list = await reconnectWithoutList(made, ['Map']);
      expect(await made.store.set(importAtom, made.store.get(importTargetAtom)('Map'), mapping(70))).toBe(false);
      expect(made.obs.setMapping).not.toHaveBeenCalled();
      expect(made.toasts()).toEqual([made.t().errorImportChecking]);
      await list.release();
    });

    it('does not reload when a change starts before the plugin answers', async () => {
      const made = await opened();
      const reply = Promise.withResolvers<{ ok: true }>();
      made.obs.setMapping.mockReturnValueOnce(reply.promise);
      const importing = made.store.set(importAtom, made.store.get(importTargetAtom)('Map'), mapping(70));
      made.obs.startCollectionChange();
      made.obs.getMapping.mockClear();
      reply.resolve({ ok: true });
      await importing;
      expect(made.obs.getMapping).not.toHaveBeenCalled();
    });
  });

  describe('picking and retrying', () => {
    it('loads a pick made after a reconnect only once the list has arrived', async () => {
      const made = await start(two(), { stored: { 'surface-mapper.source': 'Map' } });
      await made.store.set(activateMappingAtom);
      const list = await reconnectWithoutList(made, ['Map', 'Other']);
      made.obs.getMapping.mockClear();
      made.store.set(selectSourceAtom, 'Other');
      await settle();
      expect(made.obs.getMapping).not.toHaveBeenCalled();
      await list.release();
      expect(requested(made)).toContain('Other');
      expect(openGrid(made)).toBe(20);
    });

    it('asks for nothing on Retry during a change', async () => {
      const made = await start({ A: { Map: mapping(10) } }, { prepare: (obs) => obs.getMapping.mockResolvedValueOnce({ ok: false, error: 'boom' }) });
      made.obs.startCollectionChange();
      made.obs.getMapping.mockClear();
      made.store.set(retryLoadAtom);
      await settle();
      expect(made.obs.getMapping).not.toHaveBeenCalled();
    });

    it('remembers a pick made during a change under the new collection', async () => {
      const made = await start(two(), { stored: { 'surface-mapper.sources': '{"A":"Map","B":"Map"}' } });
      made.obs.startCollectionChange();
      made.store.set(selectSourceAtom, 'Other');
      made.world.moveTo('B');
      made.obs.finishCollectionChange();
      await settle();
      expect(made.store.get(selectedSourceAtom)).toBe('Other');
      expect(remembered(made)).toEqual({ A: 'Map', B: 'Map', '["ws://127.0.0.1:4455","B"]': 'Other' });
    });

    it('lets a later choice override a pick that no list has settled', async () => {
      const made = await start({ A: { Map: mapping(10), Other: mapping(20), Third: mapping(30) } });
      made.obs.listMappingSources.mockResolvedValueOnce({ ok: false, error: 'not ready' });
      made.obs.dropSocket();
      made.store.set(selectSourceAtom, 'Other');
      await settle(500);
      made.store.set(selectSourceAtom, 'Third');
      await made.store.set(reloadSourcesAtom);
      await settle();
      expect(made.store.get(selectedSourceAtom)).toBe('Third');
      expect(remembered(made)).toEqual({ '["ws://127.0.0.1:4455","A"]': 'Third' });
    });

    it('forgets a pick that the new collection does not list', async () => {
      const made = await start({ A: { Map: mapping(10), Other: mapping(20) }, B: { X: mapping(1), Y: mapping(2) } });
      made.obs.startCollectionChange();
      made.store.set(selectSourceAtom, 'Other');
      made.world.moveTo('B');
      made.obs.finishCollectionChange();
      await settle();
      expect(made.store.get(selectedSourceAtom)).toBeNull();
      expect(remembered(made)).toEqual({});
    });
  });

  describe('a collection that could not be named', () => {
    const unnamedOnce = (obs: FakeObs): void => void obs.getSceneCollection.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    const unnamedAtStart: Start = { prepare: unnamedOnce };

    const dropEditReconnect = async (made: Made, to: string): Promise<void> => {
      made.obs.dropSocket();
      edit(made, 20);
      made.world.moveTo(to);
      await settle(500);
    };

    it('drops the held edit when the side before the disconnect had no name', async () => {
      const made = await opened(unnamedAtStart);
      await dropEditReconnect(made, 'B');
      expect(written(made)).toEqual([]);
      expect(openGrid(made)).toBe(40);
      expect(made.toasts()).toEqual([made.t().errorDiscardedUnconfirmed]);
    });

    it('drops the held edit when the side after the disconnect has no name', async () => {
      const made = await opened();
      unnamedOnce(made.obs);
      await dropEditReconnect(made, 'B');
      expect(written(made)).toEqual([]);
      expect(made.toasts()).toEqual([made.t().errorDiscardedUnconfirmed]);
    });

    it('asks for the name once more before counting a reconnect as a switch', async () => {
      const made = await opened();
      made.obs.getSceneCollection.mockResolvedValueOnce(null);
      await dropEditReconnect(made, 'A');
      expect(written(made)).toEqual([20]);
      expect(made.toasts()).toEqual([]);
    });

    it('adopts a name quietly without an interruption', async () => {
      const made = await opened(unnamedAtStart);
      made.obs.changeInventory();
      await settle();
      expect(made.instances.sync.getState().source).toBe('Map');
      expect(made.toasts()).toEqual([]);
    });
  });

  describe('switches that keep the name', () => {
    it('counts another URL as another collection', async () => {
      const made = await opened();
      made.obs.dropSocket();
      edit(made, 20);
      made.store.set(connectAtom, { url: 'ws://other:4455', password: '' });
      await settle();
      expect(written(made)).toEqual([]);
      expect(made.toasts()).toEqual([made.t().errorDiscardedOriginChanged]);
    });

    it('keeps the held edit for the same URL with another password', async () => {
      const made = await opened();
      made.obs.dropSocket();
      edit(made, 20);
      made.store.set(connectAtom, { url: 'ws://127.0.0.1:4455', password: 'new' });
      await settle();
      expect(written(made)).toEqual([20]);
    });

    it('drops the held edit when the collection changes during a disconnect', async () => {
      const made = await opened();
      made.obs.startCollectionChange();
      edit(made, 20);
      made.obs.dropSocket();
      made.world.moveTo('B');
      await settle(500);
      expect(written(made)).toEqual([]);
      expect(openGrid(made)).toBe(40);
      expect(made.toasts()).toEqual([made.t().errorDiscardedSwitched]);
    });

    it('drops the held edit on A to B to A before B is listed', async () => {
      const made = await opened();
      made.obs.startCollectionChange();
      edit(made, 20);
      made.world.moveTo('B');
      made.obs.finishCollectionChange();
      made.obs.startCollectionChange();
      made.world.moveTo('A');
      made.obs.finishCollectionChange();
      await settle();
      expect(written(made)).toEqual([]);
      expect(openGrid(made)).toBe(10);
      expect(made.toasts()).toEqual([made.t().errorDiscardedSwitched]);
    });
  });

  describe('a reload after the pause has stalled', () => {
    it('discards the edit held through an unfinished change, even in the same collection', async () => {
      const made = await opened();
      made.obs.startCollectionChange();
      edit(made, 20);
      await settle(5000);
      await made.store.set(reloadSourcesAtom);
      await settle();
      expect(written(made)).toEqual([]);
      expect(made.toasts()).toEqual([made.t().errorDiscardedSwitched]);
    });

    it('sends the edit held through a reconnect in the same collection', async () => {
      const made = await opened();
      made.obs.listMappingSources.mockReturnValueOnce(new Promise(() => undefined));
      made.obs.dropSocket();
      await settle(500);
      edit(made, 20);
      await settle(5000);
      expect(made.instances.session.getState().stalled).toBe(true);
      await made.store.set(reloadSourcesAtom);
      await settle();
      expect(written(made)).toEqual([20]);
      expect(made.toasts()).toEqual([]);
    });
  });

  describe('leftovers', () => {
    it('leaves a change that has just started alone when the reload button is pressed', async () => {
      const made = await opened();
      made.obs.startCollectionChange();
      made.obs.listMappingSources.mockClear();
      await settle(4999);
      await made.store.set(reloadSourcesAtom);
      await settle();
      expect(made.obs.listMappingSources).not.toHaveBeenCalled();
      expect(made.instances.sync.getState().online).toBe(false);
    });

    it('lets the reload button settle a change that never finishes', async () => {
      const made = await opened();
      made.obs.startCollectionChange();
      made.obs.listMappingSources.mockClear();
      await settle(5000);
      await made.store.set(reloadSourcesAtom);
      await settle();
      expect(made.obs.listMappingSources).toHaveBeenCalledTimes(1);
      expect(made.instances.sync.getState().online).toBe(true);
    });

    it('shows no error for an overlay refusal that arrives after the switch', async () => {
      const made = await opened();
      const reply = Promise.withResolvers<{ ok: false; error: string }>();
      vi.mocked(made.obs.client.setOverlay).mockReturnValueOnce(reply.promise);
      made.store.set(setOverlayAtom, true);
      made.world.switchTo('B');
      await settle();
      reply.resolve({ ok: false, error: 'source not found: Map' });
      await settle();
      expect(made.toasts()).toEqual([]);
    });

    it('sends no overlay switch-off while paused', async () => {
      const made = await opened();
      made.store.set(setOverlayAtom, true);
      await settle();
      made.obs.startCollectionChange();
      vi.mocked(made.obs.client.setOverlay).mockClear();
      made.store.set(selectSourceAtom, null);
      await settle();
      expect(made.obs.client.setOverlay).not.toHaveBeenCalled();
    });
  });
});
