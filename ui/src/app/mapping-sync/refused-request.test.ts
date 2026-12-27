import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lifecycleAtom } from '../../atoms/lifecycle';
import { importAtom, importTargetAtom } from '../../atoms/mapping';
import type { Mapping } from '../../model/mapping';
import type { VendorFailure } from '../../obs/client';
import { fakeObs, mapping, withCollections } from '../../test/fake-obs';
import { recordNotices } from '../../test/notices';
import { buildStore, settle } from '../../test/store-harness';

const RETRY_MS = 5000;
/** All the waits for OBS to become ready: 0.5, 1 and 2 seconds. */
const GIVE_UP_MS = 3500;
const notReady: VendorFailure = { ok: false, error: 'not ready', notReady: true };
const never = <T>(): Promise<T> => new Promise<T>(() => undefined);
const refused: VendorFailure = { ok: false, error: 'no vendor' };

/** The real wiring with `Map` (grid 10) open. */
const opened = async () => {
  const obs = fakeObs(mapping(10));
  const { store, instances } = buildStore(obs);
  const { sync } = instances;
  const notices = recordNotices(store);
  store.sub(lifecycleAtom, () => undefined);
  await settle();
  sync.open('Map', await sync.load('Map'));
  await settle();
  return {
    obs,
    store,
    sync,
    notices,
    edit: async (size: number): Promise<void> => {
      sync.dispatch({ type: 'setGrid', size });
      await settle(100);
    },
    startImport: (size: number): Promise<boolean> => store.set(importAtom, store.get(importTargetAtom)('Map'), mapping(size)),
    sent: (): number[] => obs.setMapping.mock.calls.map(([, m]) => m.grid.size),
  };
};

type Made = Awaited<ReturnType<typeof opened>>;

describe('a SetMapping that OBS refuses while the connection stays open', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is reported, and later edits are sent', async () => {
    const { obs, edit, sent, notices } = await opened();
    obs.setMapping.mockResolvedValueOnce(refused);
    await edit(20);
    expect(notices()).toEqual(['no vendor']);
    await edit(30);
    expect(sent()).toEqual([20, 30]);
    expect(obs.plugin.mapping.grid.size).toBe(30);
  });

  it('is sent again by itself when OBS was only not ready', async () => {
    const { obs, edit, sent, notices } = await opened();
    obs.setMapping.mockResolvedValueOnce(notReady);
    await edit(20);
    expect(sent()).toEqual([20]);
    await settle(500);
    expect(sent()).toEqual([20, 20]);
    expect(obs.plugin.mapping.grid.size).toBe(20);
    expect(notices()).toEqual([]);
  });

  it('is followed by the edit made while waiting for OBS to be ready', async () => {
    const { obs, edit, sent } = await opened();
    obs.setMapping.mockResolvedValueOnce(notReady);
    await edit(20);
    await edit(30);
    await settle(500);
    expect(sent()).toEqual([20, 20, 30]);
    expect(obs.plugin.mapping.grid.size).toBe(30);
  });

  it('is reported once OBS stays not ready, and later edits are sent', async () => {
    const { obs, edit, sent, notices } = await opened();
    for (const _ of Array(4)) obs.setMapping.mockResolvedValueOnce(notReady);
    await edit(20);
    await settle(GIVE_UP_MS);
    expect(sent()).toEqual([20, 20, 20, 20]);
    expect(notices()).toEqual(['not ready']);
    await edit(30);
    expect(obs.plugin.mapping.grid.size).toBe(30);
  });

  it('is kept and resent once when the connection drops during the wait', async () => {
    const { obs, sync, edit, sent, notices } = await opened();
    obs.setMapping.mockResolvedValueOnce(notReady);
    await edit(20);
    obs.dropSocket();
    await settle(RETRY_MS);
    expect(sent()).toEqual([20, 20]);
    expect(sync.getState().editor?.mapping.grid.size).toBe(20);
    expect(notices()).toEqual([]);
  });

  it('stays unsent while a reconnect resends it, whatever the wait given up then ends with', async () => {
    const { obs, sync, edit } = await opened();
    obs.setMapping.mockResolvedValueOnce(notReady).mockResolvedValueOnce(notReady);
    await edit(20);
    await settle(500);
    obs.setMapping.mockImplementation(never);
    obs.dropSocket();
    await settle(RETRY_MS);
    obs.dropSocket();
    await settle(RETRY_MS);
    expect(sync.getState().editor?.mapping.grid.size).toBe(20);
  });

  it('is sent again for an import too', async () => {
    const { obs, startImport, sync } = await opened();
    obs.setMapping.mockResolvedValueOnce(notReady);
    const imported = startImport(70);
    await settle(500);
    expect(await imported).toBe(true);
    expect(sync.getState().editor?.mapping.grid.size).toBe(70);
  });

  it('is not sent again for an import once a reconnect checks what became of it', async () => {
    const { obs, startImport, sent } = await opened();
    obs.setMapping.mockResolvedValueOnce(notReady).mockResolvedValueOnce(notReady);
    void startImport(70);
    await settle(600);
    obs.getMapping.mockImplementation(never);
    obs.dropSocket();
    await settle(RETRY_MS);
    expect(sent()).toEqual([70, 70]);
  });

  it.each<[string, (made: Made) => unknown]>([
    ['an edit', ({ edit }) => edit(20)],
    ['an import', ({ startImport }) => void startImport(20)],
  ])('is sent under the new name, not to the Mapping that took the old one, for %s', async (_name, write) => {
    const made = await opened();
    const sources: Record<string, Mapping> = { Map: mapping(10), Other: mapping(50) };
    const world = withCollections(made.obs, { A: sources }, 'A');
    made.obs.setMapping.mockResolvedValueOnce(notReady);
    await write(made);
    world.rename('Map', 'Wall');
    world.rename('Other', 'Map');
    await settle(500);
    expect(sources).toEqual({ Wall: mapping(20), Map: mapping(50) });
  });
});
