import { createStore } from 'jotai';
import { describe, expect, it, vi } from 'vitest';
import { canShowImage } from '../../underlay/can-show-image';
import { createMemoryUnderlayStore } from '../../underlay/memory-store';
import type { UnderlayKey, UnderlayStore } from '../../underlay/store';
import { shownNotices } from '../../test/notices';
import {
  chooseUnderlayAtom,
  commitUnderlayOpacityAtom,
  loadUnderlayAtom,
  removeUnderlayAtom,
  renameUnderlayAtom,
  setUnderlayOpacityAtom,
  toggleUnderlayAtom,
  underlayAtom,
  underlayDepsAtom,
  type UnderlayDeps,
} from '.';

const keyOf = (source: string, collection: string | null = 'Main'): UnderlayKey => ({ url: 'ws://one', collection, source });

const png = (name = 'a.png'): File => new File(['x'], name, { type: 'image/png' });

const textFile = (): File => new File(['not an image'], 'a.png', { type: 'image/png' });

const build = (store: UnderlayStore = createMemoryUnderlayStore(), canShow: UnderlayDeps['canShow'] = async () => true) => {
  const createUrl = vi.fn((): string => `blob:${String(createUrl.mock.calls.length)}`);
  const revokeUrl = vi.fn();
  const jotai = createStore();
  jotai.set(underlayDepsAtom, { store, canShow, createUrl, revokeUrl });
  return { jotai, store, createUrl, revokeUrl };
};

const failing = (): UnderlayStore => ({
  load: vi.fn(async () => {
    throw new Error('read');
  }),
  saveImage: vi.fn(async () => {
    throw new Error('write');
  }),
  saveSettings: vi.fn(async () => {
    throw new Error('write');
  }),
  remove: vi.fn(async () => {
    throw new Error('delete');
  }),
  rename: vi.fn(async () => {
    throw new Error('rename');
  }),
});

describe('underlay atoms', () => {
  it('starts empty', () => {
    const { jotai } = build();
    expect(jotai.get(underlayAtom)).toEqual({ kind: 'none', key: null });
  });

  it('choosing a file shows it with the defaults and stores it', async () => {
    const { jotai, store } = build();
    await jotai.set(chooseUnderlayAtom, keyOf('Map'), png());
    expect(jotai.get(underlayAtom)).toMatchObject({ kind: 'image', key: keyOf('Map'), url: 'blob:1', visible: true, opacity: 0.6 });
    expect((await store.load(keyOf('Map')))?.opacity).toBe(0.6);
  });

  it('revokes the previous url when the image is replaced', async () => {
    const { jotai, revokeUrl } = build();
    await jotai.set(chooseUnderlayAtom, keyOf('Map'), png());
    await jotai.set(chooseUnderlayAtom, keyOf('Map'), png('b.png'));
    expect(revokeUrl.mock.calls).toEqual([['blob:1']]);
  });

  it('toggle and a committed opacity change the state and persist it', async () => {
    const { jotai, store } = build();
    await jotai.set(chooseUnderlayAtom, keyOf('Map'), png());
    jotai.set(setUnderlayOpacityAtom, 0.3);
    await jotai.set(commitUnderlayOpacityAtom, 0.25);
    await jotai.set(toggleUnderlayAtom);
    expect(jotai.get(underlayAtom)).toMatchObject({ visible: false, opacity: 0.25 });
    expect(await store.load(keyOf('Map'))).toMatchObject({ visible: false, opacity: 0.25 });
  });

  it('settings changes never write the image again', async () => {
    const memory = createMemoryUnderlayStore();
    const saveImage = vi.spyOn(memory, 'saveImage');
    const saveSettings = vi.spyOn(memory, 'saveSettings');
    const { jotai } = build(memory);
    await jotai.set(chooseUnderlayAtom, keyOf('Map'), png());
    await jotai.set(toggleUnderlayAtom);
    await jotai.set(commitUnderlayOpacityAtom, 0.1);
    expect(saveImage).toHaveBeenCalledTimes(1);
    expect(saveSettings).toHaveBeenCalledTimes(2);
  });

  it('remove clears the state, revokes the url and deletes the stored data', async () => {
    const { jotai, store, revokeUrl } = build();
    await jotai.set(chooseUnderlayAtom, keyOf('Map'), png());
    await jotai.set(removeUnderlayAtom);
    expect(jotai.get(underlayAtom)).toEqual({ kind: 'none', key: keyOf('Map') });
    expect(revokeUrl.mock.calls).toEqual([['blob:1']]);
    expect(await store.load(keyOf('Map'))).toBeNull();
  });
});

describe('underlay atoms across sources', () => {
  it('loading another source swaps the underlay and revokes the old url', async () => {
    const { jotai, store, revokeUrl } = build();
    await store.saveImage(keyOf('B'), { blob: new Blob(['b']), visible: false, opacity: 0.9 });
    await jotai.set(chooseUnderlayAtom, keyOf('A'), png());
    await jotai.set(loadUnderlayAtom, keyOf('B'));
    expect(jotai.get(underlayAtom)).toMatchObject({ kind: 'image', key: keyOf('B'), visible: false, opacity: 0.9 });
    expect(revokeUrl.mock.calls).toEqual([['blob:1']]);
    await jotai.set(loadUnderlayAtom, keyOf('C'));
    expect(jotai.get(underlayAtom)).toEqual({ kind: 'none', key: keyOf('C') });
  });

  it('treats the same name in another collection as another source', async () => {
    const { jotai, revokeUrl } = build();
    await jotai.set(chooseUnderlayAtom, keyOf('A'), png());
    await jotai.set(loadUnderlayAtom, keyOf('A', 'Other'));
    expect(jotai.get(underlayAtom)).toEqual({ kind: 'none', key: keyOf('A', 'Other') });
    expect(revokeUrl.mock.calls).toEqual([['blob:1']]);
  });

  it('loading no source releases the url', async () => {
    const { jotai, revokeUrl } = build();
    await jotai.set(chooseUnderlayAtom, keyOf('A'), png());
    await jotai.set(loadUnderlayAtom, null);
    expect(jotai.get(underlayAtom)).toEqual({ kind: 'none', key: null });
    expect(revokeUrl.mock.calls).toEqual([['blob:1']]);
  });

  it('reloading the source already showing keeps the in-session image', async () => {
    const { jotai, createUrl } = build();
    await jotai.set(chooseUnderlayAtom, keyOf('A'), png());
    await jotai.set(loadUnderlayAtom, keyOf('A'));
    expect(jotai.get(underlayAtom)).toMatchObject({ kind: 'image', key: keyOf('A'), url: 'blob:1' });
    expect(createUrl).toHaveBeenCalledTimes(1);
  });
});

describe('underlay atoms racing the store', () => {
  const slowLoad = (source: string) => {
    const memory = createMemoryUnderlayStore();
    const gate = Promise.withResolvers<void>();
    const store: UnderlayStore = {
      ...memory,
      load: async (s) => {
        if (s.source === source) await gate.promise;
        return memory.load(s);
      },
    };
    return { memory, store, release: () => gate.resolve() };
  };

  it('ignores a slow load that a newer load has overtaken', async () => {
    const { memory, store, release } = slowLoad('A');
    await memory.saveImage(keyOf('A'), { blob: new Blob(['a']), visible: true, opacity: 0.1 });
    const { jotai } = build(store);
    const first = jotai.set(loadUnderlayAtom, keyOf('A'));
    await jotai.set(loadUnderlayAtom, keyOf('B'));
    release();
    await first;
    expect(jotai.get(underlayAtom)).toEqual({ kind: 'none', key: keyOf('B') });
  });

  it('ignores a slow load that a choose for the same source has overtaken', async () => {
    const { memory, store, release } = slowLoad('A');
    await memory.saveImage(keyOf('A'), { blob: new Blob(['old']), visible: true, opacity: 0.1 });
    const { jotai } = build(store);
    const pending = jotai.set(loadUnderlayAtom, keyOf('A'));
    await jotai.set(chooseUnderlayAtom, keyOf('A'), png('new.png'));
    release();
    await pending;
    expect(jotai.get(underlayAtom)).toMatchObject({ kind: 'image', opacity: 0.6, url: 'blob:1' });
  });

  it('ignores a slow load that a remove has overtaken', async () => {
    const { memory, store, release } = slowLoad('A');
    await memory.saveImage(keyOf('A'), { blob: new Blob(['old']), visible: true, opacity: 0.1 });
    const { jotai } = build(store);
    const pending = jotai.set(loadUnderlayAtom, keyOf('A'));
    await jotai.set(removeUnderlayAtom);
    release();
    await pending;
    expect(jotai.get(underlayAtom)).toEqual({ kind: 'none', key: keyOf('A') });
  });

  it('leaves another source alone when a save finishes after the switch', async () => {
    const gate = Promise.withResolvers<void>();
    const memory = createMemoryUnderlayStore();
    const store: UnderlayStore = {
      ...memory,
      saveImage: async (s, v) => {
        await gate.promise;
        return memory.saveImage(s, v);
      },
    };
    const { jotai } = build(store);
    const saving = jotai.set(chooseUnderlayAtom, keyOf('A'), png());
    await jotai.set(loadUnderlayAtom, keyOf('B'));
    gate.resolve();
    await saving;
    expect(jotai.get(underlayAtom)).toEqual({ kind: 'none', key: keyOf('B') });
    expect(await memory.load(keyOf('A'))).not.toBeNull();
  });
});

describe('underlay atoms when things fail', () => {
  it('keeps working in-session and toasts when storage fails', async () => {
    const { jotai } = build(failing());
    await jotai.set(chooseUnderlayAtom, keyOf('Map'), png());
    expect(jotai.get(underlayAtom)).toMatchObject({ kind: 'image', key: keyOf('Map') });
    expect(shownNotices(jotai)[0]).toMatch(/下地画像を保存できませんでした/);
    await jotai.set(loadUnderlayAtom, keyOf('Other'));
    expect(jotai.get(underlayAtom)).toEqual({ kind: 'none', key: keyOf('Other') });
    expect(shownNotices(jotai)[0]).toMatch(/下地画像を読み込めませんでした/);
  });

  it('keeps showing the image under the new name and toasts when it cannot be moved in the store', async () => {
    const { jotai } = build({ ...createMemoryUnderlayStore(), rename: failing().rename });
    await jotai.set(chooseUnderlayAtom, keyOf('Map'), png());
    await jotai.set(renameUnderlayAtom, { kind: 'source', url: 'ws://one', collection: 'Main', from: 'Map', to: 'Wall' });
    expect(jotai.get(underlayAtom)).toMatchObject({ kind: 'image', key: keyOf('Wall') });
    expect(shownNotices(jotai)[0]).toMatch(/下地画像を引き継げませんでした/);
  });

  it('toasts when saving settings fails but keeps the new settings in-session', async () => {
    const { jotai } = build(failing());
    await jotai.set(chooseUnderlayAtom, keyOf('Map'), png());
    await jotai.set(toggleUnderlayAtom);
    expect(jotai.get(underlayAtom)).toMatchObject({ visible: false });
    expect(shownNotices(jotai)[0]).toMatch(/設定を保存できませんでした/);
  });

  it('toasts instead of throwing when the object url cannot be created', async () => {
    const { jotai, createUrl } = build();
    createUrl.mockImplementation(() => {
      throw new Error('no url');
    });
    await jotai.set(chooseUnderlayAtom, keyOf('Map'), png());
    expect(jotai.get(underlayAtom)).toEqual({ kind: 'none', key: keyOf('Map') });
    expect(shownNotices(jotai)[0]).toMatch(/下地画像を表示できませんでした/);
  });

  it('toasts instead of throwing when the store cannot be built', async () => {
    const jotai = createStore();
    jotai.set(underlayDepsAtom, {
      get store(): UnderlayStore {
        throw new ReferenceError('indexedDB is not defined');
      },
      canShow: async () => true,
      createUrl: () => 'blob:1',
      revokeUrl: () => undefined,
    });
    await jotai.set(chooseUnderlayAtom, keyOf('Map'), png());
    expect(jotai.get(underlayAtom)).toMatchObject({ kind: 'image' });
    expect(shownNotices(jotai)[0]).toMatch(/下地画像を保存できませんでした/);
  });
});

describe('choosing a file that is not an image', () => {
  it('stores nothing and tells why', async () => {
    const { jotai, store, createUrl } = build(undefined, async () => false);
    await jotai.set(chooseUnderlayAtom, keyOf('Map'), textFile());
    expect(shownNotices(jotai)[0]).toMatch(/画像として読み込めない/);
    expect(await store.load(keyOf('Map'))).toBeNull();
    expect(createUrl).not.toHaveBeenCalled();
  });

  it('keeps the image and settings already there', async () => {
    const good = png();
    const { jotai, store, revokeUrl } = build(undefined, async (blob) => blob === good);
    await jotai.set(chooseUnderlayAtom, keyOf('Map'), good);
    await jotai.set(commitUnderlayOpacityAtom, 0.25);
    await jotai.set(chooseUnderlayAtom, keyOf('Map'), textFile());
    expect(jotai.get(underlayAtom)).toMatchObject({ kind: 'image', url: 'blob:1', opacity: 0.25 });
    expect(revokeUrl).not.toHaveBeenCalled();
    expect(await store.load(keyOf('Map'))).toMatchObject({ blob: good, opacity: 0.25 });
  });

  it('does not cancel the stored image still loading', async () => {
    const memory = createMemoryUnderlayStore();
    await memory.saveImage(keyOf('Map'), { blob: new Blob(['old']), visible: true, opacity: 0.1 });
    const gate = Promise.withResolvers<void>();
    const load: UnderlayStore['load'] = async (key) => {
      await gate.promise;
      return memory.load(key);
    };
    const { jotai } = build({ ...memory, load }, async () => false);
    const loading = jotai.set(loadUnderlayAtom, keyOf('Map'));
    await jotai.set(chooseUnderlayAtom, keyOf('Map'), textFile());
    gate.resolve();
    await loading;
    expect(jotai.get(underlayAtom)).toMatchObject({ kind: 'image', opacity: 0.1 });
  });

  it('treats a failing check as an unreadable file', async () => {
    const { jotai, store } = build(undefined, async () => {
      throw new Error('check');
    });
    await jotai.set(chooseUnderlayAtom, keyOf('Map'), textFile());
    expect(shownNotices(jotai)[0]).toMatch(/画像として読み込めない/);
    expect(await store.load(keyOf('Map'))).toBeNull();
  });
});

describe('while a chosen file is being checked', () => {
  const slowCheck = () => {
    const slow = png('slow.png');
    const gate = Promise.withResolvers<void>();
    const canShow = async (blob: Blob): Promise<boolean> => {
      if (blob === slow) await gate.promise;
      return true;
    };
    return { ...build(undefined, canShow), slow, release: () => gate.resolve() };
  };

  it('switching the source stores the file for its own source without showing it', async () => {
    const { jotai, store, slow, release } = slowCheck();
    await jotai.set(loadUnderlayAtom, keyOf('A'));
    const choosing = jotai.set(chooseUnderlayAtom, keyOf('A'), slow);
    await jotai.set(loadUnderlayAtom, keyOf('B'));
    release();
    await choosing;
    expect(jotai.get(underlayAtom)).toEqual({ kind: 'none', key: keyOf('B') });
    expect((await store.load(keyOf('A')))?.blob).toBe(slow);
  });

  it('a file chosen later wins', async () => {
    const { jotai, store, slow, release } = slowCheck();
    const later = png('later.png');
    const choosing = jotai.set(chooseUnderlayAtom, keyOf('A'), slow);
    await jotai.set(chooseUnderlayAtom, keyOf('A'), later);
    release();
    await choosing;
    expect(jotai.get(underlayAtom)).toMatchObject({ kind: 'image', blob: later });
    expect((await store.load(keyOf('A')))?.blob).toBe(later);
  });

  it('removing the underlay drops the file', async () => {
    const { jotai, store, slow, release } = slowCheck();
    await jotai.set(chooseUnderlayAtom, keyOf('A'), png());
    const choosing = jotai.set(chooseUnderlayAtom, keyOf('A'), slow);
    await jotai.set(removeUnderlayAtom);
    release();
    await choosing;
    expect(jotai.get(underlayAtom)).toEqual({ kind: 'none', key: keyOf('A') });
    expect(await store.load(keyOf('A'))).toBeNull();
  });

  it('removing the underlay drops the file even after another source is edited', async () => {
    const { jotai, store, slow, release } = slowCheck();
    await jotai.set(loadUnderlayAtom, keyOf('A'));
    const choosing = jotai.set(chooseUnderlayAtom, keyOf('A'), slow);
    await jotai.set(removeUnderlayAtom);
    await jotai.set(loadUnderlayAtom, keyOf('B'));
    await jotai.set(chooseUnderlayAtom, keyOf('B'), png());
    release();
    await choosing;
    expect(await store.load(keyOf('A'))).toBeNull();
  });

  it('an unreadable file chosen later does not drop the file', async () => {
    const slow = png('slow.png');
    const gate = Promise.withResolvers<void>();
    const { jotai } = build(undefined, async (blob) => {
      if (blob === slow) await gate.promise;
      return blob === slow;
    });
    const choosing = jotai.set(chooseUnderlayAtom, keyOf('A'), slow);
    await jotai.set(chooseUnderlayAtom, keyOf('A'), textFile());
    gate.resolve();
    await choosing;
    expect(jotai.get(underlayAtom)).toMatchObject({ kind: 'image', blob: slow });
  });
});

it('checks files with the real image check by default', () => {
  expect(createStore().get(underlayDepsAtom).canShow).toBe(canShowImage);
});
