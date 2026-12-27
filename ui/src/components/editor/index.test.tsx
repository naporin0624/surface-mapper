// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Provider } from 'jotai';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeObs, mapping, type FakeObs } from '../../test/fake-obs';
import { dispatchAtom } from '../../atoms/mapping';
import { recordNotices } from '../../test/notices';
import { toastQueueAtom } from '../../atoms/toast';
import { ja } from '../../i18n/messages/ja';
import { Toast } from '../toast';
import { lifecycleAtom } from '../../atoms/lifecycle';
import { selectSourceAtom } from '../../atoms/session';
import { buildStore } from '../../test/store-harness';
import { useAtomValue } from 'jotai';
import { Editor } from '.';

vi.mock('../../io/export', () => ({ downloadMapping: vi.fn() }));

const Mounted = () => {
  useAtomValue(lifecycleAtom);
  return <Editor />;
};

const renderEditor = async (obs: FakeObs, strict = false) => {
  const { store, instances } = buildStore(obs);
  const raised = recordNotices(store);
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
  return Object.assign(store, { instances, raised });
};

const useEnvironment = (): void => {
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
};

describe('Editor first load', () => {
  useEnvironment();

  it('shows the Suspense fallback on the first load, then the editor', async () => {
    const obs = fakeObs(mapping(10));
    const release = Promise.withResolvers<void>();
    const reply = { ok: true, mapping: mapping(10), overlayEnabled: false } as const;
    obs.getMapping.mockImplementation(async () => {
      await release.promise;
      return reply;
    });
    await renderEditor(obs);
    expect(screen.getByText('Mapping を読み込み中…')).toBeTruthy();
    release.resolve();
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(screen.queryByText('Mapping を読み込み中…')).toBeNull();
    expect(screen.getByRole('button', { name: '元に戻す' })).toBeTruthy();
  });

  it('shows the error with Retry when the load fails and recovers on retry', async () => {
    const obs = fakeObs(mapping(10));
    obs.getMapping.mockResolvedValueOnce({ ok: false, error: 'plugin down' });
    await renderEditor(obs);
    expect(screen.getByText(/読み込みに失敗しました: plugin down/)).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '再試行' }));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByRole('button', { name: '元に戻す' })).toBeTruthy();
  });
});

describe('Editor later edits', () => {
  useEnvironment();

  it('never shows the fallback again on later edits', async () => {
    const obs = fakeObs(mapping(10));
    const store = await renderEditor(obs);
    const undo = (): HTMLButtonElement => screen.getByRole('button', { name: '元に戻す' });
    expect(undo().getAttribute('aria-disabled')).toBe('true');
    await act(async () => {
      store.set(dispatchAtom, { type: 'setGrid', size: 20 });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.queryByText('Mapping を読み込み中…')).toBeNull();
    expect(undo().getAttribute('aria-disabled')).toBeNull();
  });
});

describe('Editor history keys', () => {
  useEnvironment();

  const editGrid = async (store: Awaited<ReturnType<typeof renderEditor>>) => {
    await act(async () => {
      store.set(dispatchAtom, { type: 'setGrid', size: 20 });
      await vi.advanceTimersByTimeAsync(0);
    });
  };
  const undo = (): HTMLButtonElement => screen.getByRole('button', { name: '元に戻す' });

  it('undoes with Cmd+Z while focus is on a button outside the Stage', async () => {
    const store = await renderEditor(fakeObs(mapping(10)));
    await editGrid(store);
    const button = screen.getAllByRole('button').find((b) => !b.closest('[role="application"]') && b !== undo());
    if (button === undefined) throw new Error('no button');
    button.focus();
    act(() => {
      fireEvent.keyDown(button, { key: 'z', metaKey: true });
    });
    expect(undo().getAttribute('aria-disabled')).toBe('true');
  });

  it('leaves Cmd+Z in a number field to the browser', async () => {
    const store = await renderEditor(fakeObs(mapping(10)));
    await editGrid(store);
    const field = screen.getAllByRole('spinbutton')[0];
    if (field === undefined) throw new Error('no number field');
    field.focus();
    act(() => {
      fireEvent.keyDown(field, { key: 'z', metaKey: true });
    });
    expect(undo().getAttribute('aria-disabled')).toBeNull();
  });
});

describe('Editor reconnect and source switch', () => {
  useEnvironment();

  it('recovers from a failed load after a reconnect without clicking Retry', async () => {
    const obs = fakeObs(mapping(10));
    obs.getMapping.mockResolvedValueOnce({ ok: false, error: 'socket closed' });
    await renderEditor(obs);
    expect(screen.getByRole('button', { name: '再試行' })).toBeTruthy();
    await act(async () => {
      obs.dropSocket();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText(/OBS に接続すると/)).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(screen.queryByRole('button', { name: '再試行' })).toBeNull();
    expect(screen.getByRole('button', { name: '元に戻す' })).toBeTruthy();
    expect(obs.getMapping).toHaveBeenCalledTimes(2);
  });

  it('drops the previous source error when another source is selected', async () => {
    const obs = fakeObs(mapping(10));
    const ok = { ok: true, mapping: mapping(10), overlayEnabled: false } as const;
    obs.getMapping.mockImplementation(async (name: string) => (name === 'B' ? ({ ok: false, error: 'B is broken' } as const) : ok));
    const store = await renderEditor(obs);
    await act(async () => {
      store.set(selectSourceAtom, 'B');
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText(/B is broken/)).toBeTruthy();
    await act(async () => {
      store.set(selectSourceAtom, 'A');
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.queryByText(/B is broken/)).toBeNull();
    expect(screen.getByRole('button', { name: '元に戻す' })).toBeTruthy();
  });

  it('reports a load error to the toast exactly once', async () => {
    const obs = fakeObs(mapping(10));
    obs.getMapping.mockResolvedValueOnce({ ok: false, error: 'plugin down' });
    const store = await renderEditor(obs);
    expect(store.raised()).toEqual(['plugin down']);
  });
});

describe('Editor under StrictMode', () => {
  useEnvironment();

  it('opens the source once and loads it once', async () => {
    const obs = fakeObs(mapping(10));
    const store = await renderEditor(obs, true);
    expect(screen.getByRole('button', { name: '元に戻す' })).toBeTruthy();
    expect(obs.getMapping).toHaveBeenCalledTimes(1);
    expect(store.instances.sync.getState().source).toBe('Map');
  });
});

describe('Editor export', () => {
  useEnvironment();

  it('shows the success notice and leaves the focus on Export', async () => {
    const store = await renderEditor(fakeObs(mapping(10)));
    render(
      <Provider store={store}>
        <Toast />
      </Provider>,
    );
    const button = screen.getByRole('button', { name: ja.exportButton });
    await act(async () => {
      button.focus();
      fireEvent.keyDown(button, { key: 'Enter' });
      fireEvent.keyUp(button, { key: 'Enter' });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(store.get(toastQueueAtom).visibleToasts.map((toast) => toast.content)).toEqual([{ title: ja.exportButton, description: ja.exportedNotice, tone: 'ok' }]);
    expect(screen.getByText(ja.exportedNotice)).toBeTruthy();
    expect(document.activeElement).toBe(button);
  });
});
