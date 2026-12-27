// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { Provider } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { fakeObs, mapping } from './test/fake-obs';
import { buildStore } from './test/store-harness';

const advance = () => act(() => vi.advanceTimersByTimeAsync(0));

describe('App connection status', () => {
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

  it('shows the pause of the session as the check of the scene collection', async () => {
    const obs = fakeObs(mapping(10));
    const { store } = buildStore(obs);
    render(
      <Provider store={store}>
        <App />
      </Provider>,
    );
    await advance();
    const form = screen.getByRole('button', { name: '切断' }).closest('form') as HTMLFormElement;
    const status = within(form).getByRole('status');
    expect(status.textContent).toBe('接続済み');
    await act(async () => obs.startCollectionChange());
    expect(status.textContent).toBe('シーンコレクションを確認中…');
  });
});
