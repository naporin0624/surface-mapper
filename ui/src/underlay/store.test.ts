import { IDBFactory, IDBKeyRange, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MappingRename } from '../mapping-key';
import { createMemoryUnderlayStore } from './memory-store';
import { createIdbUnderlayStore, type UnderlayKey, type UnderlayStore } from './store';

vi.stubGlobal('IDBKeyRange', IDBKeyRange);

afterEach(() => vi.restoreAllMocks());

const keyOf = (source: string, collection: string | null = 'Main', url = 'ws://one'): UnderlayKey => ({ url, collection, source });

const image = (text: string, visible = true, opacity = 0.6) => ({ blob: new Blob([text], { type: 'image/png' }), visible, opacity });

describe('IndexedDB underlay store', () => {
  it('round-trips the blob and settings per source', async () => {
    const store = createIdbUnderlayStore(new IDBFactory());
    await store.saveImage(keyOf('A'), image('abc', false, 0.3));
    const loaded = await store.load(keyOf('A'));
    expect(loaded).toMatchObject({ visible: false, opacity: 0.3 });
    expect(await loaded?.blob.text()).toBe('abc');
    expect(await store.load(keyOf('B'))).toBeNull();
  });

  it('removes a source without touching others', async () => {
    const store = createIdbUnderlayStore(new IDBFactory());
    await store.saveImage(keyOf('A'), image('a'));
    await store.saveImage(keyOf('B'), image('b'));
    await store.remove(keyOf('A'));
    expect(await store.load(keyOf('A'))).toBeNull();
    expect(await store.load(keyOf('B'))).not.toBeNull();
  });

  it('rejects when IndexedDB cannot open and retries on the next call', async () => {
    const real = new IDBFactory();
    const open = vi.fn(real.open.bind(real));
    open.mockImplementationOnce(() => {
      throw new Error('blocked');
    });
    const store = createIdbUnderlayStore({ open } as unknown as IDBFactory);
    await expect(store.load(keyOf('A'))).rejects.toThrow('blocked');
    expect(await store.load(keyOf('A'))).toBeNull();
  });
});

describe('IndexedDB underlay store settings', () => {
  it('saveSettings changes the settings without writing the blob again', async () => {
    const store = createIdbUnderlayStore(new IDBFactory());
    await store.saveImage(keyOf('A'), image('abc'));
    const put = vi.spyOn(IDBObjectStore.prototype, 'put');
    await store.saveSettings(keyOf('A'), { visible: false, opacity: 0.2 });
    expect(put).toHaveBeenCalledTimes(1);
    expect(put.mock.calls[0]?.[0]).not.toBeInstanceOf(Blob);
    expect(await store.load(keyOf('A'))).toMatchObject({ visible: false, opacity: 0.2 });
  });
});

describe('IndexedDB underlay store commit failures', () => {
  const abortAfterEveryWrite = (): void => {
    const put = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args: Parameters<typeof put>) {
      const request = put.apply(this, args);
      request.addEventListener('success', () => this.transaction.abort());
      return request;
    });
  };

  it('rejects saveImage when the transaction aborts after the request succeeded (quota)', async () => {
    const store = createIdbUnderlayStore(new IDBFactory());
    abortAfterEveryWrite();
    await expect(store.saveImage(keyOf('A'), image('abc'))).rejects.toBeDefined();
  });

  it('rejects saveSettings on a failed commit and keeps the earlier data', async () => {
    const store = createIdbUnderlayStore(new IDBFactory());
    await store.saveImage(keyOf('A'), image('abc', true, 0.6));
    abortAfterEveryWrite();
    await expect(store.saveSettings(keyOf('A'), { visible: false, opacity: 0.1 })).rejects.toBeDefined();
    vi.restoreAllMocks();
    expect(await store.load(keyOf('A'))).toMatchObject({ visible: true, opacity: 0.6 });
  });
});

describe('IndexedDB underlay store scope', () => {
  it.each([
    ['scene collection', keyOf('Map', 'Other')],
    ['OBS', keyOf('Map', 'Main', 'ws://two')],
    ['unnamed collection', keyOf('Map', null)],
  ])('keeps the same Mapping name of another %s apart', async (_label, other) => {
    const store = createIdbUnderlayStore(new IDBFactory());
    await store.saveImage(keyOf('Map'), image('main'));
    expect(await store.load(other)).toBeNull();
    await store.saveImage(other, image('other'));
    await store.remove(keyOf('Map'));
    expect(await (await store.load(other))?.blob.text()).toBe('other');
  });
});

const RENAMES: [string, MappingRename, UnderlayKey][] = [
  ['a Mapping', { kind: 'source', url: 'ws://one', collection: 'Main', from: 'Map', to: 'Wall' }, keyOf('Wall')],
  ['a collection', { kind: 'collection', url: 'ws://one', from: 'Main', to: 'Renamed' }, keyOf('Map', 'Renamed')],
];

const textAt = async (store: UnderlayStore, key: UnderlayKey): Promise<string | null> => (await (await store.load(key))?.blob.text()) ?? null;

describe.each([
  ['IndexedDB', () => createIdbUnderlayStore(new IDBFactory())],
  ['memory', createMemoryUnderlayStore],
])('%s underlay store renames', (_label, create) => {
  it.each(RENAMES)('%s with its image and settings, over what was left there, and nothing else', async (_name, rename, renamed) => {
    const store = create();
    const others = [keyOf('Other', 'Else'), keyOf('Map', 'Else'), keyOf('Map', 'Main', 'ws://two'), keyOf('Map', null), keyOf('Main', null)];
    for (const key of others) await store.saveImage(key, image(JSON.stringify(key)));
    await store.saveImage(keyOf('Map'), image('own', false, 0.3));
    await store.saveImage(renamed, image('leftover'));
    await store.rename(rename);
    expect(await store.load(renamed)).toMatchObject({ visible: false, opacity: 0.3 });
    expect(await textAt(store, renamed)).toBe('own');
    expect(await store.load(keyOf('Map'))).toBeNull();
    for (const key of others) expect(await textAt(store, key)).toBe(JSON.stringify(key));
  });

  it.each(RENAMES)('%s without an image, and leaves nothing of what was there', async (_name, rename, renamed) => {
    const store = create();
    await store.saveImage(renamed, image('leftover'));
    await store.rename(rename);
    expect(await store.load(renamed)).toBeNull();
  });
});

describe('IndexedDB underlay store shared by two docks', () => {
  const setup = () => {
    const clock = { now: 1_000_000 };
    const factory = new IDBFactory();
    const dock = () => createIdbUnderlayStore(factory, () => clock.now, clock.now);
    return { clock, one: dock(), two: dock() };
  };

  it.each(RENAMES)('keeps the image when both tell of the same rename of %s', async (_name, rename, renamed) => {
    const { clock, one, two } = setup();
    await one.saveImage(keyOf('Map'), image('own'));
    await one.rename(rename);
    clock.now += 5000;
    await two.rename(rename);
    expect(await textAt(one, renamed)).toBe('own');
  });

  it.each(RENAMES)('follows the names back and forth when both tell of every rename of %s', async (_name, rename, renamed) => {
    const { one, two } = setup();
    const back = { ...rename, from: rename.to, to: rename.from };
    await one.saveImage(keyOf('Map'), image('own'));
    for (const step of [rename, back, rename]) {
      await one.rename(step);
      await two.rename(step);
    }
    expect(await textAt(one, renamed)).toBe('own');
    expect(await one.load(keyOf('Map'))).toBeNull();
  });

  it.each(RENAMES)('replaces the image when %s of the same names is renamed later', async (_name, rename, renamed) => {
    const { clock, one } = setup();
    await one.saveImage(keyOf('Map'), image('leftover'));
    await one.rename(rename);
    clock.now += 60_000;
    await one.rename(rename);
    expect(await one.load(renamed)).toBeNull();
  });
});

/** Two Mappings trade names by way of a third. */
const SWAP: MappingRename[] = [
  ['Map', 'Temp'],
  ['Wall', 'Map'],
  ['Temp', 'Wall'],
].map(([from = '', to = '']) => ({ kind: 'source', url: 'ws://one', collection: 'Main', from, to }));

describe('IndexedDB underlay store of a dock that tells of renames late', () => {
  const setup = () => {
    const clock = { now: 1_000_000 };
    const factory = new IDBFactory();
    const dock = () => createIdbUnderlayStore(factory, () => clock.now, clock.now);
    return { clock, dock, early: dock(), late: dock() };
  };
  const renameAll = async (store: UnderlayStore, renames: readonly MappingRename[]): Promise<void> => {
    for (const rename of renames) await store.rename(rename);
  };

  it.each(RENAMES)('keeps an image chosen after %s without one was renamed', async (_name, rename, renamed) => {
    const { early, late } = setup();
    await early.rename(rename);
    await early.saveImage(renamed, image('chosen'));
    await late.rename(rename);
    expect(await textAt(early, renamed)).toBe('chosen');
  });

  it('keeps an image chosen after renames in a row', async () => {
    const { early, late } = setup();
    const renames = SWAP.slice(0, 1).concat({ kind: 'source', url: 'ws://one', collection: 'Main', from: 'Temp', to: 'Last' });
    await renameAll(early, renames);
    await early.saveImage(keyOf('Last'), image('chosen'));
    await renameAll(late, renames);
    expect(await textAt(early, keyOf('Last'))).toBe('chosen');
  });

  it('keeps the images of a collection whose renames in a row it takes for one', async () => {
    const { early, late } = setup();
    const renameCollection = (from: string, to: string): MappingRename => ({ kind: 'collection', url: 'ws://one', from, to });
    await early.saveImage(keyOf('Map', 'A'), image('own'));
    await renameAll(early, [renameCollection('A', 'B'), renameCollection('B', 'C')]);
    await late.rename(renameCollection('A', 'C'));
    expect(await textAt(early, keyOf('Map', 'C'))).toBe('own');
    await late.rename(renameCollection('C', 'D'));
    expect(await textAt(early, keyOf('Map', 'D'))).toBe('own');
  });

  it('keeps the image when it tells of a Mapping before its collection, and the other dock after it', async () => {
    const { early, late } = setup();
    const collection: MappingRename = { kind: 'collection', url: 'ws://one', from: 'Main', to: 'Renamed' };
    const source = (of: string): MappingRename => ({ kind: 'source', url: 'ws://one', collection: of, from: 'Map', to: 'Wall' });
    await early.saveImage(keyOf('Map'), image('own'));
    await renameAll(early, [collection, source('Renamed')]);
    await renameAll(late, [source('Main'), collection]);
    expect(await textAt(early, keyOf('Wall', 'Renamed'))).toBe('own');
  });

  it.each([
    [
      'another one was renamed away from the name',
      [
        ['Wall', 'Temp'],
        ['Map', 'Wall'],
      ],
    ],
    [
      'two traded names',
      [
        ['Map', 'Temp'],
        ['Wall', 'Map'],
        ['Temp', 'Wall'],
      ],
    ],
  ])('keeps the image when %s and it was not told of the first rename', async (_name, names) => {
    const { early, late } = setup();
    const renames = names.map(([from = '', to = '']): MappingRename => ({ kind: 'source', url: 'ws://one', collection: 'Main', from, to }));
    await early.saveImage(keyOf('Map'), image('own'));
    await renameAll(early, renames);
    await renameAll(late, renames.slice(1));
    expect(await textAt(early, keyOf('Wall'))).toBe('own');
  });

  it('keeps swapped names swapped', async () => {
    const { early, late } = setup();
    await early.saveImage(keyOf('Map'), image('map'));
    await early.saveImage(keyOf('Wall'), image('wall'));
    await renameAll(early, SWAP);
    await renameAll(late, SWAP);
    expect(await textAt(early, keyOf('Wall'))).toBe('map');
    expect(await textAt(early, keyOf('Map'))).toBe('wall');
    expect(await early.load(keyOf('Temp'))).toBeNull();
  });

  it.each(RENAMES)('keeps the image when %s went back and forth', async (_name, rename, renamed) => {
    const { early, late } = setup();
    const renames = [rename, { ...rename, from: rename.to, to: rename.from }, rename];
    await early.saveImage(keyOf('Map'), image('own'));
    await renameAll(early, renames);
    await renameAll(late, renames);
    expect(await textAt(early, renamed)).toBe('own');
    expect(await early.load(keyOf('Map'))).toBeNull();
  });

  it('keeps the image when the docks take turns at being late', async () => {
    const { early: one, late: two } = setup();
    const there: MappingRename = { kind: 'source', url: 'ws://one', collection: 'Main', from: 'Map', to: 'Wall' };
    const back = { ...there, from: there.to, to: there.from };
    await one.saveImage(keyOf('Map'), image('own'));
    await one.rename(there);
    await two.rename(there);
    await two.rename(back);
    await one.rename(back);
    await one.rename(there);
    await one.rename(back);
    await two.rename(there);
    await two.rename(back);
    expect(await textAt(one, keyOf('Map'))).toBe('own');
  });

  it.each(RENAMES)('takes what the late dock does under the old name of %s to the new one', async (_name, rename, renamed) => {
    const { early, late } = setup();
    await early.saveImage(keyOf('Map'), image('own'));
    await early.rename(rename);
    expect(await textAt(late, keyOf('Map'))).toBe('own');
    await late.saveImage(keyOf('Map'), image('chosen late'));
    await late.saveSettings(keyOf('Map'), { visible: false, opacity: 0.2 });
    await late.rename(rename);
    expect(await early.load(renamed)).toMatchObject({ visible: false, opacity: 0.2 });
    expect(await textAt(early, renamed)).toBe('chosen late');
  });

  it.each(RENAMES)('takes a removal under the old name of %s to the new one', async (_name, rename, renamed) => {
    const { early, late } = setup();
    await early.saveImage(keyOf('Map'), image('own'));
    await early.rename(rename);
    await late.remove(keyOf('Map'));
    await late.rename(rename);
    expect(await early.load(renamed)).toBeNull();
  });

  it.each(RENAMES)('takes the names as they are in a dock opened after the rename of %s', async (_name, rename, renamed) => {
    const { clock, dock, early } = setup();
    await early.saveImage(keyOf('Map'), image('own'));
    await early.rename(rename);
    clock.now += 1;
    const opened = dock();
    await opened.saveImage(keyOf('Map'), image('new'));
    expect(await textAt(opened, renamed)).toBe('own');
    await opened.rename(rename);
    expect(await textAt(opened, renamed)).toBe('new');
  });
});

/** What versions before the scoped keys wrote: the Mapping name alone as the key. */
const seedLegacy = async (factory: IDBFactory): Promise<void> => {
  const request = factory.open('surface-mapper', 2);
  request.addEventListener('upgradeneeded', () => ['underlay-images', 'underlay-settings'].forEach((name) => request.result.createObjectStore(name)));
  await new Promise((resolve) => request.addEventListener('success', resolve));
  const tx = request.result.transaction(['underlay-images', 'underlay-settings'], 'readwrite');
  tx.objectStore('underlay-images').put(new Blob(['legacy'], { type: 'image/png' }), 'Map');
  tx.objectStore('underlay-settings').put({ visible: true, opacity: 0.4 }, 'Map');
  await new Promise((resolve) => tx.addEventListener('complete', resolve));
  request.result.close();
};

describe('IndexedDB underlay store with an image saved under the name alone', () => {
  const setup = async () => {
    const factory = new IDBFactory();
    await seedLegacy(factory);
    return { store: createIdbUnderlayStore(factory), reopen: () => createIdbUnderlayStore(factory) };
  };

  it.each([keyOf('Map'), keyOf('Map', null)])('still loads it for %o', async (key) => {
    const { store } = await setup();
    const loaded = await store.load(key);
    expect(loaded).toMatchObject({ visible: true, opacity: 0.4 });
    expect(await loaded?.blob.text()).toBe('legacy');
  });

  it('keeps changed settings to the collection they were changed in', async () => {
    const { store, reopen } = await setup();
    await store.saveSettings(keyOf('Map'), { visible: false, opacity: 0.1 });
    const loaded = await reopen().load(keyOf('Map'));
    expect(loaded).toMatchObject({ visible: false, opacity: 0.1 });
    expect(await loaded?.blob.text()).toBe('legacy');
    expect(await store.load(keyOf('Map', 'Other'))).toMatchObject({ visible: true, opacity: 0.4 });
  });

  it('stays removed in one collection and available in the others', async () => {
    const { store, reopen } = await setup();
    await store.remove(keyOf('Map'));
    expect(await reopen().load(keyOf('Map'))).toBeNull();
    expect(await (await store.load(keyOf('Map', 'Other')))?.blob.text()).toBe('legacy');
  });

  it('stays removed when settings are saved without a new image', async () => {
    const { store } = await setup();
    await store.remove(keyOf('Map'));
    await store.saveSettings(keyOf('Map'), { visible: false, opacity: 0.1 });
    expect(await store.load(keyOf('Map'))).toBeNull();
  });

  it('goes along with a renamed Mapping, and is not shown under its old name any more in that collection only', async () => {
    const { store, reopen } = await setup();
    await store.rename({ kind: 'source', url: 'ws://one', collection: 'Main', from: 'Map', to: 'Wall' });
    const renamed = await reopen().load(keyOf('Wall'));
    expect(renamed).toMatchObject({ visible: true, opacity: 0.4 });
    expect(await renamed?.blob.text()).toBe('legacy');
    expect(await store.load(keyOf('Map'))).toBeNull();
    expect(await store.load(keyOf('Map', 'Other'))).not.toBeNull();
  });

  it('is not shown for a Mapping without an image that takes its name', async () => {
    const { store } = await setup();
    await store.rename({ kind: 'source', url: 'ws://one', collection: 'Main', from: 'Wall', to: 'Map' });
    expect(await store.load(keyOf('Map'))).toBeNull();
    expect(await store.load(keyOf('Map', 'Other'))).not.toBeNull();
  });

  it('stays removed in a renamed collection', async () => {
    const { store } = await setup();
    await store.remove(keyOf('Map'));
    await store.rename({ kind: 'collection', url: 'ws://one', from: 'Main', to: 'Renamed' });
    expect(await store.load(keyOf('Map', 'Renamed'))).toBeNull();
    expect(await store.load(keyOf('Map'))).not.toBeNull();
  });

  it('gives way to an image chosen later, also after a removal', async () => {
    const { store } = await setup();
    await store.remove(keyOf('Map'));
    await store.saveImage(keyOf('Map'), image('new'));
    expect(await (await store.load(keyOf('Map')))?.blob.text()).toBe('new');
    expect(await (await store.load(keyOf('Map', 'Other')))?.blob.text()).toBe('legacy');
  });
});
