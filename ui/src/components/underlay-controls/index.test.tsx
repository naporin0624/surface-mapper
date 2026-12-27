// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Provider, useAtomValue } from 'jotai';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lifecycleAtom } from '../../atoms/lifecycle';
import { connectAtom, selectSourceAtom } from '../../atoms/session';
import { shownNotices } from '../../test/notices';
import { underlayDepsAtom } from '../../atoms/underlay';
import { fakeObs, mapping, withCollections } from '../../test/fake-obs';
import { buildStore } from '../../test/store-harness';
import { createMemoryUnderlayStore } from '../../underlay/memory-store';
import type { UnderlayKey, UnderlayStore } from '../../underlay/store';
import { DEFAULT_URL } from '../../storage';
import { Editor } from '../editor';
import { UnderlayControlsView, type UnderlayView } from '.';

const Mounted = () => {
  useAtomValue(lifecycleAtom);
  return <Editor />;
};

const mapKey: UnderlayKey = { url: DEFAULT_URL, collection: 'Untitled', source: 'Map' };

const png = (name = 'floor.png'): File => new File(['x'], name, { type: 'image/png' });

const renderEditor = async (underlayStore: UnderlayStore = createMemoryUnderlayStore(), strict = false, obs = fakeObs(mapping(10))) => {
  const { store } = buildStore(obs);
  const createUrl = vi.fn((): string => `blob:${String(createUrl.mock.calls.length)}`);
  const revokeUrl = vi.fn();
  store.set(underlayDepsAtom, { store: underlayStore, canShow: async () => true, createUrl, revokeUrl });
  const tree = (
    <Provider store={store}>
      <Mounted />
    </Provider>
  );
  render(strict ? <StrictMode>{tree}</StrictMode> : tree);
  await act(() => vi.advanceTimersByTimeAsync(0));
  await act(async () => {
    store.set(selectSourceAtom, 'Map');
    await vi.advanceTimersByTimeAsync(0);
  });
  return { store, underlayStore, revokeUrl, createUrl, obs };
};

const choose = async (file = png()): Promise<void> => {
  await act(async () => {
    fireEvent.change(screen.getByLabelText('下地画像ファイル'), { target: { files: [file] } });
    await vi.advanceTimersByTimeAsync(0);
  });
};

const underlayImage = (): HTMLImageElement | null => screen.queryByAltText('下地画像');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn();
      disconnect = vi.fn();
      unobserve = vi.fn();
    },
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('underlay controls before and after choosing', () => {
  it('shows only the image chooser before an image is chosen', async () => {
    await renderEditor();
    expect(screen.getByRole('button', { name: '画像…' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '下地を表示' })).toBeNull();
    expect(screen.queryByRole('slider', { name: '濃さ' })).toBeNull();
    expect(screen.queryByRole('button', { name: '下地を削除' })).toBeNull();
    expect(underlayImage()).toBeNull();
  });

  it('accepts image files only', async () => {
    await renderEditor();
    expect(screen.getByLabelText('下地画像ファイル').getAttribute('accept')).toBe('image/*');
  });

  it('choosing a file draws the underlay at the default opacity and reveals the controls', async () => {
    await renderEditor();
    await choose();
    expect(underlayImage()?.getAttribute('src')).toBe('blob:1');
    expect(underlayImage()?.style.opacity).toBe('0.6');
    expect(screen.getByRole('button', { name: '下地を表示' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('slider', { name: '濃さ' }).getAttribute('aria-valuetext')).toBe('60%');
    expect(screen.getByRole('button', { name: '下地を削除' })).toBeTruthy();
  });
});

describe('underlay controls editing and persistence', () => {
  it('toggle hides the underlay and opacity changes it, both persisted', async () => {
    const { underlayStore } = await renderEditor();
    await choose();
    await act(async () => {
      fireEvent.keyDown(screen.getByRole('slider', { name: '濃さ' }), { key: 'ArrowLeft' });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(underlayImage()?.style.opacity).toBe('0.59');
    expect(screen.getByRole('slider', { name: '濃さ' }).getAttribute('aria-valuetext')).toBe('59%');
    expect((await underlayStore.load(mapKey))?.opacity).toBe(0.59);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '下地を表示' }));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(underlayImage()).toBeNull();
    expect((await underlayStore.load(mapKey))?.visible).toBe(false);
  });

  it('remove clears the underlay, hides the controls and deletes the stored data', async () => {
    const { underlayStore, revokeUrl } = await renderEditor();
    await choose();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '下地を削除' }));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(underlayImage()).toBeNull();
    expect(screen.queryByRole('slider', { name: '濃さ' })).toBeNull();
    expect(await underlayStore.load(mapKey)).toBeNull();
    expect(revokeUrl.mock.calls).toEqual([['blob:1']]);
  });
});

describe('underlay controls per source and on failure', () => {
  it('loads the stored underlay for a source on open and swaps it when the source changes', async () => {
    const stored = createMemoryUnderlayStore();
    await stored.saveImage(mapKey, { blob: new Blob(['m']), visible: true, opacity: 0.4 });
    const { store } = await renderEditor(stored);
    expect(underlayImage()).not.toBeNull();
    expect(screen.getByRole('slider', { name: '濃さ' }).getAttribute('aria-valuetext')).toBe('40%');
    await act(async () => {
      store.set(selectSourceAtom, 'Other');
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(underlayImage()).toBeNull();
    expect(screen.queryByRole('slider', { name: '濃さ' })).toBeNull();
  });

  it('keeps the session working and shows a toast when storage fails', async () => {
    const broken: UnderlayStore = {
      load: async () => null,
      saveImage: async () => {
        throw new Error('quota');
      },
      saveSettings: async () => undefined,
      remove: async () => undefined,
      rename: async () => undefined,
    };
    const { store } = await renderEditor(broken);
    await choose();
    expect(underlayImage()).not.toBeNull();
    expect(shownNotices(store)[0]).toMatch(/下地画像を保存できませんでした/);
  });
});

describe('underlay controls lifecycle and isolation', () => {
  it('loads the stored underlay once under StrictMode', async () => {
    const stored = createMemoryUnderlayStore();
    await stored.saveImage(mapKey, { blob: new Blob(['m']), visible: true, opacity: 0.4 });
    const { createUrl, revokeUrl } = await renderEditor(stored, true);
    expect(underlayImage()).not.toBeNull();
    expect(createUrl).toHaveBeenCalledTimes(1);
    expect(revokeUrl).not.toHaveBeenCalled();
  });

  it('never sends anything to the plugin while the underlay is edited', async () => {
    const { obs } = await renderEditor();
    await choose();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '下地を表示' }));
      fireEvent.click(screen.getByRole('button', { name: '下地を削除' }));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(obs.setMapping).not.toHaveBeenCalled();
    expect(obs.getMapping).toHaveBeenCalledTimes(1);
  });

  it('does not show a finished save on another source', async () => {
    const gate = Promise.withResolvers<void>();
    const memory = createMemoryUnderlayStore();
    const slow: UnderlayStore = {
      ...memory,
      saveImage: async (source, value) => {
        await gate.promise;
        return memory.saveImage(source, value);
      },
    };
    const { store } = await renderEditor(slow);
    await choose();
    await act(async () => {
      store.set(selectSourceAtom, 'Other');
      await vi.advanceTimersByTimeAsync(0);
    });
    gate.resolve();
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(underlayImage()).toBeNull();
    expect(await memory.load(mapKey)).not.toBeNull();
  });
});

describe('underlay controls across scene collections', () => {
  const start = async (names: readonly string[]) => {
    const obs = fakeObs(mapping(10));
    const world = withCollections(obs, Object.fromEntries(names.map((name) => [name, { Map: mapping(10) }])), 'A');
    const made = await renderEditor(createMemoryUnderlayStore(), false, obs);
    const switchTo = async (name: string): Promise<void> => {
      await act(async () => {
        world.switchTo(name);
        await vi.advanceTimersByTimeAsync(0);
      });
    };
    return { ...made, switchTo };
  };

  it('shows the image only in the collection it was chosen in, even under the same Mapping name', async () => {
    const { switchTo } = await start(['A', 'B']);
    await choose();
    expect(underlayImage()).not.toBeNull();
    await switchTo('B');
    expect(screen.getByRole('button', { name: '画像…' })).toBeTruthy();
    expect(underlayImage()).toBeNull();
    await switchTo('A');
    expect(underlayImage()).not.toBeNull();
  });

  it('loads nothing again when the same collection is listed again', async () => {
    const { obs, underlayStore } = await start(['A']);
    const load = vi.spyOn(underlayStore, 'load');
    await act(async () => {
      obs.changeInventory();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(load).not.toHaveBeenCalled();
  });
});

describe('underlay controls across OBS instances', () => {
  it('shows nothing of another OBS with the same collection and Mapping names', async () => {
    const { store } = await renderEditor();
    const connect = async (url: string): Promise<void> => {
      await act(async () => {
        store.set(connectAtom, { url, password: '' });
        await vi.advanceTimersByTimeAsync(0);
      });
    };
    await choose();
    await connect('ws://other:4455');
    expect(screen.getByRole('button', { name: '画像…' })).toBeTruthy();
    expect(underlayImage()).toBeNull();
    await connect(DEFAULT_URL);
    expect(underlayImage()).not.toBeNull();
  });
});

const pickButton = (): HTMLElement => screen.getByRole('button', { name: '画像…' });
const removeButton = (): HTMLElement => screen.getByRole('button', { name: '下地を削除' });

const pressRemove = async (): Promise<void> => {
  const button = removeButton();
  act(() => button.focus());
  await act(async () => {
    fireEvent.keyDown(button, { key: 'Enter' });
    fireEvent.keyUp(button, { key: 'Enter' });
    await vi.advanceTimersByTimeAsync(0);
  });
};

describe('underlay controls focus in the editor', () => {
  it('moves the focus to the image chooser after the image is removed', async () => {
    await renderEditor();
    await choose();
    const openPicker = vi.spyOn(screen.getByLabelText<HTMLInputElement>('下地画像ファイル'), 'click');
    await pressRemove();
    expect(screen.queryByRole('button', { name: '下地を削除' })).toBeNull();
    expect(document.activeElement).toBe(pickButton());
    expect(openPicker).not.toHaveBeenCalled();
  });

  it('moves the focus even when the stored image cannot be deleted, because the controls still go away', async () => {
    const failing: UnderlayStore = {
      ...createMemoryUnderlayStore(),
      remove: async () => {
        throw new Error('blocked');
      },
    };
    const { store } = await renderEditor(failing);
    await choose();
    await pressRemove();
    expect(shownNotices(store)).toHaveLength(1);
    expect(document.activeElement).toBe(pickButton());
  });

  it('does not take the focus when switching the Mapping hides the controls', async () => {
    const { store } = await renderEditor();
    await choose();
    act(() => removeButton().focus());
    await act(async () => {
      store.set(selectSourceAtom, 'Other');
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.queryByRole('button', { name: '下地を削除' })).toBeNull();
    expect(document.activeElement).not.toBe(pickButton());
  });
});

describe('underlay controls focus when the image stays', () => {
  const noop = (): void => undefined;
  const view = (underlay: UnderlayView | null, onRemove = noop) => <UnderlayControlsView underlay={underlay} onFile={noop} onToggle={noop} onOpacity={noop} onOpacityEnd={noop} onRemove={onRemove} />;

  it('keeps the focus on the remove button', async () => {
    const onRemove = vi.fn();
    render(view({ visible: true, opacity: 0.6 }, onRemove));
    await pressRemove();
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(removeButton());
  });

  it('does not move the focus later, when the controls go away for another reason', async () => {
    const { rerender } = render(view({ visible: true, opacity: 0.6 }));
    await pressRemove();
    rerender(view(null));
    expect(screen.queryByRole('button', { name: '下地を削除' })).toBeNull();
    expect(document.activeElement).not.toBe(pickButton());
  });
});
