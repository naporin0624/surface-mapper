import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mapping } from '../../model/mapping';
import { fakeObs, mapping, withCollections } from '../../test/fake-obs';
import { buildStore, settle } from '../../test/store-harness';
import { activateMappingAtom, mappingViewAtom, setOverlayAtom } from '../mapping';
import { connectAtom, selectSourceAtom, settingsAtom } from '../session';
import { lifecycleAtom } from '.';

const RETRY_MS = 5000;
const OTHER_OBS = { url: 'ws://other:4455', password: '' };
const noop = (): void => undefined;

/** `Map` open with its overlay turned on here; every Mapping named `Map` shows one, wherever it is. */
const shown = async () => {
  const sources = (): Record<string, Mapping> => ({ Map: mapping(10), Other: mapping(20) });
  const obs = fakeObs(mapping(10));
  const world = withCollections(obs, { A: sources(), B: sources() }, 'A');
  const overlays = new Set<string>();
  obs.getMapping.mockImplementation(async (name) => ({ ok: true, mapping: mapping(10), overlayEnabled: overlays.has(name) }));
  const { store } = buildStore(obs);
  store.sub(mappingViewAtom, noop);
  store.sub(lifecycleAtom, noop);
  await settle();
  const open = async (name: string): Promise<void> => {
    store.set(selectSourceAtom, name);
    await store.set(activateMappingAtom);
    await settle();
  };
  await open('Map');
  store.set(setOverlayAtom, true);
  await settle();
  overlays.add('Map');
  const { url, password } = store.get(settingsAtom);
  return {
    obs,
    world,
    connect: async (settings: { url: string; password: string }): Promise<void> => {
      store.set(connectAtom, settings);
      await settle(RETRY_MS);
    },
    first: { url, password },
    /** Opens `Map` and moves on; the Mappings whose overlay was turned off on the way. */
    visitMap: async (): Promise<string[]> => {
      obs.setOverlay.mockClear();
      await open('Map');
      await open('Other');
      const calls = obs.setOverlay.mock.calls as unknown as [string, { enabled?: boolean }][];
      return calls.filter(([, state]) => state.enabled === false).map(([name]) => name);
    },
  };
};

describe('the overlay turned on before a change of connection', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is not turned off for a Mapping of the same name at another address', async () => {
    const { connect, visitMap } = await shown();
    await connect(OTHER_OBS);
    expect(await visitMap()).toEqual([]);
  });

  it('is not turned off at another address that also has another collection', async () => {
    const { world, connect, visitMap } = await shown();
    world.moveTo('B');
    await connect(OTHER_OBS);
    expect(await visitMap()).toEqual([]);
  });

  it('is still turned off after a change of the scene collection', async () => {
    const { world, visitMap } = await shown();
    world.switchTo('B');
    await settle(RETRY_MS);
    expect(await visitMap()).toEqual(['Map']);
  });

  it('is still turned off after a reconnect that cannot name the collection', async () => {
    const { obs, visitMap } = await shown();
    obs.getSceneCollection.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    obs.dropSocket();
    await settle(RETRY_MS);
    expect(await visitMap()).toEqual(['Map']);
  });

  it('is still turned off after another address could not be reached and the first one is back', async () => {
    const { obs, connect, first, visitMap } = await shown();
    const connecting = vi.spyOn(obs.connection, 'connect').mockRejectedValue(new Error('unreachable'));
    await connect(OTHER_OBS);
    connecting.mockResolvedValue(undefined);
    await connect(first);
    expect(await visitMap()).toEqual(['Map']);
  });
});
