import { vi } from 'vitest';
import { mapOf } from '../geometry/fixtures';
import type { Mapping } from '../model/mapping';
import type { MappingChangedHandler, ObsClient, ObsConnection, VendorResult } from '../obs/client';

export const mapping = (grid: number): Mapping => ({ ...mapOf(), grid: { size: grid } });

const listenerSlot = <F>() => {
  let current: F | null = null;
  return {
    listen: (cb: F): (() => void) => {
      current = cb;
      return () => {
        current = null;
      };
    },
    get: (): F | null => current,
  };
};

const fakeInventory = () => {
  const changed = listenerSlot<() => void>();
  const created = listenerSlot<(name: string) => void>();
  return {
    client: { onInventoryChanged: changed.listen, onInputCreated: created.listen },
    listener: changed.get,
    changeInventory: (): void => changed.get()?.(),
    createInput: (name: string): void => {
      changed.get()?.();
      created.get()?.(name);
    },
    watchingInventory: (): boolean => changed.get() !== null,
  };
};

const fakeCollectionEvents = (inventory: () => (() => void) | null) => {
  const changing = listenerSlot<() => void>();
  const changed = listenerSlot<() => void>();
  const renamed = listenerSlot<(from: string, to: string) => void>();
  const getSceneCollection = vi.fn(async (): Promise<string | null> => 'Untitled');
  const listSceneCollections = vi.fn(async (): Promise<string[] | null> => ['Untitled']);

  return {
    client: { getSceneCollection, listSceneCollections, onCollectionChanging: changing.listen, onCollectionChanged: changed.listen, onInputRenamed: renamed.listen },
    getSceneCollection,
    listSceneCollections,
    startCollectionChange: (): void => changing.get()?.(),
    finishCollectionChange: (): void => changed.get()?.(),
    renameInput: (from: string, to: string): void => {
      inventory()?.();
      renamed.get()?.(from, to);
    },
  };
};

export const fakeObs = (initial: Mapping) => {
  const plugin = { mapping: initial };
  const close = listenerSlot<(code: number) => void>();
  const mappingChanged = listenerSlot<MappingChangedHandler>();
  const { client: inventoryClient, listener: inventoryListener, ...inventory } = fakeInventory();
  const { client: collectionClient, ...collectionEvents } = fakeCollectionEvents(inventoryListener);
  const listInputs = vi.fn(async (): Promise<string[]> => []);
  const listMappingSources = vi.fn(async () => ({ ok: true, sources: [{ name: 'Map', width: 1920, height: 1080 }] }) as VendorResult<{ sources: { name: string; width: number; height: number }[] }>);
  const listMappingUuids = vi.fn(async (): Promise<ReadonlyMap<string, string> | null | 'failed'> => null);
  const setMapping = vi.fn(async (_n: string, m: Mapping, requestId?: string) => {
    plugin.mapping = m;
    mappingChanged.get()?.('Map', m, undefined, requestId ?? null);
    return { ok: true } as VendorResult<{}>;
  });
  const getMapping = vi.fn(async (_name: string) => ({ ok: true, mapping: plugin.mapping, overlayEnabled: false }) as VendorResult<{ mapping: Mapping; overlayEnabled: boolean }>);
  const setOverlay = vi.fn(async () => ({ ok: true }) as VendorResult<{}>);
  const client: ObsClient = {
    listMappingSources,
    listMappingUuids,
    getMapping,
    setMapping,
    setOverlay,
    screenshot: async () => '',
    listInputs,
    onMappingChanged: mappingChanged.listen,
    onOverlayChanged: () => () => undefined,
    ...inventoryClient,
    ...collectionClient,
  };
  const connection: ObsConnection = { client, connect: async () => undefined, disconnect: async () => undefined, onClose: close.listen };
  return {
    connection,
    client,
    getMapping,
    setOverlay,
    plugin,
    setMapping,
    listMappingSources,
    listMappingUuids,
    listInputs,
    dropSocket: () => close.get()?.(1006),
    ...inventory,
    ...collectionEvents,
    emit: (m: Mapping, requestId: string | null = null) => mappingChanged.get()?.('Map', m, undefined, requestId),
  };
};

export type FakeObs = ReturnType<typeof fakeObs>;

export type Collections = Record<string, Record<string, Mapping>>;

/** One uuid per name and collection until it is renewed. */
const fakeUuids = (collection: () => string) => {
  const changed = new Map<string, string>();
  const keyOf = (name: string): string => `${collection()}/${name}`;
  const of = (name: string): string => changed.get(keyOf(name)) ?? keyOf(name);
  return {
    of,
    renew: (name: string): void => void changed.set(keyOf(name), `${of(name)}+`),
    carry: (from: string, to: string): void => void changed.set(keyOf(to), of(from)),
  };
};

/** Makes the fake answer per scene collection: unknown names fail like the plugin's GetMapping/SetMapping. */
export const withCollections = (obs: FakeObs, collections: Collections, initial: string) => {
  const state = { current: initial };
  const sourcesOf = (): Record<string, Mapping> => collections[state.current] ?? {};
  const uuids = fakeUuids(() => state.current);
  const missing = (name: string) => ({ ok: false, error: `source not found: ${name}` }) as const;

  obs.getSceneCollection.mockImplementation(async () => state.current);
  obs.listSceneCollections.mockImplementation(async () => Object.keys(collections));
  obs.listMappingSources.mockImplementation(async () => ({ ok: true, sources: Object.keys(sourcesOf()).map((name) => ({ name, width: 1920, height: 1080 })) }));
  obs.listMappingUuids.mockImplementation(async () => new Map(Object.keys(sourcesOf()).map((name) => [name, uuids.of(name)])));
  obs.getMapping.mockImplementation(async (name: string) => {
    const found = sourcesOf()[name];
    return found === undefined ? missing(name) : { ok: true, mapping: found, overlayEnabled: false };
  });
  obs.setMapping.mockImplementation(async (name: string, m: Mapping) => {
    if (sourcesOf()[name] === undefined) return missing(name);
    sourcesOf()[name] = m;
    return { ok: true };
  });

  /** Switches without any event, as when it happens while the dock is disconnected. */
  const moveTo = (name: string): void => {
    state.current = name;
  };

  const switchTo = (name: string): void => {
    obs.startCollectionChange();
    moveTo(name);
    obs.finishCollectionChange();
  };

  /** Puts another source in the place of `name`, without any event. */
  const recreate = (name: string, m: Mapping): void => {
    sourcesOf()[name] = m;
    uuids.renew(name);
  };

  /** Renames a source, which keeps its uuid, and announces it. */
  const rename = (from: string, to: string): void => {
    const sources = sourcesOf();
    const moved = sources[from];
    if (moved === undefined) return;
    sources[to] = moved;
    delete sources[from];
    uuids.carry(from, to);
    obs.renameInput(from, to);
  };

  return { moveTo, switchTo, recreate, rename };
};
