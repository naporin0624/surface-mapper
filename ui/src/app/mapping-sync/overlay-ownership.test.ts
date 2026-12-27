import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ObsClient, OverlayState } from '../../obs/client';
import { fakeObs, mapping } from '../../test/fake-obs';
import { createMappingSync, type MappingSync } from '.';

const missing = (name: string) => ({ ok: false, error: `source not found: ${name}` }) as const;

/** OBS with an overlay flag per Mapping: requests under a name that is gone are refused, as the plugin does. */
const obsWith = (...names: string[]) => {
  const flags = new Map(names.map((name) => [name, false]));
  const overlayListeners = new Set<(name: string, enabled: boolean) => void>();
  const renameListeners = new Set<(from: string, to: string) => void>();

  const setFlag = (name: string, enabled: boolean): void => {
    if (flags.get(name) === enabled) return;
    flags.set(name, enabled);
    overlayListeners.forEach((cb) => cb(name, enabled));
  };
  const setOverlay = vi.fn(async (name: string, { enabled }: OverlayState) => {
    if (!flags.has(name)) return missing(name);
    if (enabled !== undefined) setFlag(name, enabled);
    return { ok: true } as const;
  });
  const client: ObsClient = {
    ...fakeObs(mapping(10)).client,
    getMapping: async (name) => {
      const overlayEnabled = flags.get(name);
      return overlayEnabled === undefined ? missing(name) : { ok: true, mapping: mapping(10), overlayEnabled };
    },
    setOverlay,
    onOverlayChanged: (cb) => {
      overlayListeners.add(cb);
      return () => overlayListeners.delete(cb);
    },
    onInputRenamed: (cb) => {
      renameListeners.add(cb);
      return () => renameListeners.delete(cb);
    },
  };
  const rename = (from: string, to: string): void => {
    const flag = flags.get(from);
    flags.delete(from);
    if (flag !== undefined) flags.set(to, flag);
    renameListeners.forEach((cb) => cb(from, to));
  };
  return { client, setOverlay, setFlag, rename, shown: (): string[] => [...flags].filter(([, on]) => on).map(([name]) => name) };
};

const settle = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(0);
};

const open = async (sync: MappingSync, source: string): Promise<void> => {
  sync.open(source, await sync.load(source));
  await settle();
};

const mount = async (obs: ReturnType<typeof obsWith>) => {
  const sync = createMappingSync({
    client: obs.client,
    now: () => Date.now(),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    online: true,
  });
  const errors: string[] = [];
  sync.subscribe((e) => {
    if (e.type === 'error') errors.push(e.message);
  });
  sync.watchRemote();
  obs.client.onInputRenamed(sync.renameSource);
  await open(sync, 'Map');
  return { sync, errors };
};

const mountShown = async (obs: ReturnType<typeof obsWith>) => {
  const made = await mount(obs);
  made.sync.setOverlay(true);
  await settle();
  expect(obs.shown()).toEqual(['Map']);
  return made;
};

describe('the overlay this dock turned on', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('when the Mapping is renamed', () => {
    it('stays on under the new name and goes off with the next Mapping', async () => {
      const obs = obsWith('Map', 'Other');
      const { sync, errors } = await mountShown(obs);
      obs.rename('Map', 'Wall');
      await open(sync, 'Wall');
      expect(obs.shown()).toEqual(['Wall']);
      expect(sync.getState().overlayEnabled).toBe(true);
      await open(sync, 'Other');
      expect(obs.shown()).toEqual([]);
      expect(errors).toEqual([]);
    });

    it('goes off when another Mapping is opened before the new name was', async () => {
      const obs = obsWith('Map', 'Other');
      const { sync } = await mountShown(obs);
      obs.rename('Map', 'Wall');
      await open(sync, 'Other');
      expect(obs.shown()).toEqual([]);
    });

    it('is followed through a second rename', async () => {
      const obs = obsWith('Map', 'Other');
      const { sync } = await mountShown(obs);
      obs.rename('Map', 'Wall');
      obs.rename('Wall', 'Floor');
      await open(sync, 'Floor');
      await open(sync, 'Other');
      expect(obs.shown()).toEqual([]);
    });

    it('is given up when it was turned off before the new name was opened', async () => {
      const obs = obsWith('Map', 'Other');
      const { sync } = await mountShown(obs);
      obs.rename('Map', 'Wall');
      obs.setFlag('Wall', false);
      await open(sync, 'Wall');
      obs.setFlag('Wall', true);
      await open(sync, 'Other');
      expect(obs.shown()).toEqual(['Wall']);
    });

    it('is left to whoever turned it on again before the new name was opened', async () => {
      const obs = obsWith('Map', 'Other');
      const { sync } = await mountShown(obs);
      obs.rename('Map', 'Wall');
      obs.setFlag('Wall', false);
      obs.setFlag('Wall', true);
      await open(sync, 'Wall');
      await open(sync, 'Other');
      expect(obs.shown()).toEqual(['Wall']);
    });

    it('goes off after a disconnect that came before the new name was opened', async () => {
      const obs = obsWith('Map', 'Other');
      const { sync, errors } = await mountShown(obs);
      obs.rename('Map', 'Wall');
      sync.goOffline();
      sync.abandonRemoved(['Wall', 'Other']);
      await sync.reconnect();
      await open(sync, 'Wall');
      expect(sync.getState().overlayEnabled).toBe(true);
      await open(sync, 'Other');
      expect(obs.shown()).toEqual([]);
      expect(errors).toEqual([]);
    });

    it('is given up when the Mapping was removed under the new name before the reconnect', async () => {
      const obs = obsWith('Map', 'Other');
      const { sync } = await mountShown(obs);
      obs.rename('Map', 'Wall');
      sync.goOffline();
      sync.abandonRemoved(['Other']);
      await sync.reconnect();
      await open(sync, 'Wall');
      await open(sync, 'Other');
      expect(obs.shown()).toEqual(['Wall']);
    });

    it('is not affected by the rename of another source', async () => {
      const obs = obsWith('Map', 'Other');
      const { sync } = await mountShown(obs);
      obs.rename('Other', 'Second');
      await open(sync, 'Second');
      expect(obs.shown()).toEqual([]);
    });
  });

  it('leaves an overlay someone else turned on alone after a rename', async () => {
    const obs = obsWith('Map', 'Other');
    const { sync } = await mount(obs);
    obs.setFlag('Map', true);
    obs.rename('Map', 'Wall');
    await open(sync, 'Wall');
    await open(sync, 'Other');
    expect(obs.shown()).toEqual(['Wall']);
  });

  describe('when the scene collection is renamed', () => {
    it('goes off with the next Mapping when the session was kept', async () => {
      const obs = obsWith('Map', 'Other');
      const { sync } = await mountShown(obs);
      sync.goOffline();
      await sync.reconnect();
      await open(sync, 'Other');
      expect(obs.shown()).toEqual([]);
    });

    const abandoned = async (obs: ReturnType<typeof obsWith>) => {
      const made = await mountShown(obs);
      made.sync.goOffline();
      made.sync.abandonAll();
      await made.sync.reconnect();
      return made;
    };

    it('goes off with the next Mapping when the rename was taken for a switch', async () => {
      const obs = obsWith('Map', 'Other');
      const { sync } = await abandoned(obs);
      await open(sync, 'Map');
      expect(sync.getState().overlayEnabled).toBe(true);
      await open(sync, 'Other');
      expect(obs.shown()).toEqual([]);
    });

    it('is still known when the Mapping is renamed before it is opened again', async () => {
      const obs = obsWith('Map', 'Other');
      const { sync } = await abandoned(obs);
      obs.rename('Map', 'Wall');
      await open(sync, 'Wall');
      await open(sync, 'Other');
      expect(obs.shown()).toEqual([]);
    });

    it('is left to whoever turned it on again before the Mapping was opened', async () => {
      const obs = obsWith('Map', 'Other');
      const { sync } = await abandoned(obs);
      obs.setFlag('Map', false);
      obs.setFlag('Map', true);
      await open(sync, 'Map');
      await open(sync, 'Other');
      expect(obs.shown()).toEqual(['Map']);
    });

    it('is given up when the Mapping of that name opens without an overlay', async () => {
      const obs = obsWith('Map', 'Other');
      const { sync } = await abandoned(obs);
      obs.setFlag('Map', false);
      await open(sync, 'Map');
      await open(sync, 'Other');
      obs.setFlag('Map', true);
      await open(sync, 'Map');
      await open(sync, 'Other');
      expect(obs.shown()).toEqual(['Map']);
    });
  });

  describe('when the dock moves to another OBS that has a Mapping of the same name', () => {
    /** `Map` is shown there too, by someone else. */
    const moved = async (sync: MappingSync): Promise<void> => {
      sync.goOffline();
      sync.abandonOrigin();
      await sync.reconnect();
    };

    it('leaves the overlay of that Mapping alone', async () => {
      const obs = obsWith('Map', 'Other');
      const { sync } = await mountShown(obs);
      await moved(sync);
      await open(sync, 'Map');
      expect(sync.getState().overlayEnabled).toBe(true);
      await open(sync, 'Other');
      expect(obs.shown()).toEqual(['Map']);
    });

    it('forgets the overlays left from an earlier scene collection too', async () => {
      const obs = obsWith('Map', 'Other');
      const { sync } = await mountShown(obs);
      sync.goOffline();
      sync.abandonAll();
      await sync.reconnect();
      await open(sync, 'Other');
      await moved(sync);
      await open(sync, 'Map');
      await open(sync, 'Other');
      expect(obs.shown()).toEqual(['Map']);
    });

    it('sends nothing for the Mappings left before', async () => {
      const obs = obsWith('Map', 'Other');
      const { sync } = await mountShown(obs);
      obs.setOverlay.mockResolvedValueOnce({ ok: false, error: 'not ready', notReady: true } as never);
      sync.setOverlay(false);
      await settle();
      sync.goOffline();
      sync.dispatch({ type: 'setGrid', size: 30 });
      await open(sync, 'Other');
      obs.setOverlay.mockClear();
      expect(sync.abandonOrigin()).toBe(true);
      await sync.reconnect();
      await vi.advanceTimersByTimeAsync(5000);
      expect(obs.setOverlay).not.toHaveBeenCalled();
    });
  });
});
