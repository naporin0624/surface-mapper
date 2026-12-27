import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createIdbUnderlayStore, type UnderlayKey } from './store';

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

  it('gives way to an image chosen later, also after a removal', async () => {
    const { store } = await setup();
    await store.remove(keyOf('Map'));
    await store.saveImage(keyOf('Map'), image('new'));
    expect(await (await store.load(keyOf('Map')))?.blob.text()).toBe('new');
    expect(await (await store.load(keyOf('Map', 'Other')))?.blob.text()).toBe('legacy');
  });
});
