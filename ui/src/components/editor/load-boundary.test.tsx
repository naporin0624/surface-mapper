// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { Provider, useAtomValue } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lifecycleAtom } from '../../atoms/lifecycle';
import { activateMappingAtom, hasLiveEditorAtom } from '../../atoms/mapping';
import { toastAtom } from '../../atoms/toast';
import { messagesAtom } from '../../i18n/messages-atom';
import { fakeObs, mapping } from '../../test/fake-obs';
import { buildStore } from '../../test/store-harness';
import { LoadBoundary } from './load-boundary';

const BrokenWhenLive = () => {
  if (useAtomValue(hasLiveEditorAtom)) throw new Error('broken editor');
  return null;
};

const Dock = () => {
  useAtomValue(lifecycleAtom);
  return (
    <>
      <p>rest of the dock</p>
      <LoadBoundary>
        <BrokenWhenLive />
      </LoadBoundary>
    </>
  );
};

const tick = () => act(() => vi.advanceTimersByTimeAsync(0));

describe('LoadBoundary', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    // React logs every error a boundary catches
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('keeps the panel, with one toast, for a child that keeps throwing while the source is live', async () => {
    const { store } = buildStore(fakeObs(mapping(10)));
    let toasts: readonly number[] = [];
    store.sub(toastAtom, () => {
      const toast = store.get(toastAtom);
      if (toast !== null) toasts = [...toasts, toast.id];
    });
    render(
      <Provider store={store}>
        <Dock />
      </Provider>,
    );
    await tick();
    await act(async () => store.set(activateMappingAtom));
    await tick();
    const t = store.get(messagesAtom);
    expect(screen.queryByText('rest of the dock')).not.toBeNull();
    expect(screen.queryByRole('button', { name: t.editorRetry })).not.toBeNull();
    expect(toasts).toHaveLength(1);
  });
});
