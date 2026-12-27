// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { Provider, useAtomValue } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lifecycleAtom } from '../../atoms/lifecycle';
import { activateMappingAtom, hasLiveEditorAtom, mappingViewAtom, retryLoadAtom } from '../../atoms/mapping';
import { onlineAtom } from '../../atoms/session';
import { recordNotices } from '../../test/notices';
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

const Panel = () => {
  useAtomValue(mappingViewAtom);
  return <p>the editor</p>;
};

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

describe('LoadBoundary', () => {
  it('keeps the panel, with one toast, for a child that keeps throwing while the source is live', async () => {
    const { store } = buildStore(fakeObs(mapping(10)));
    const raised = recordNotices(store);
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
    expect(raised()).toHaveLength(1);
  });
});

describe('LoadBoundary after a failed load', () => {
  it('clears the panel by itself once the source goes live without a disconnect', async () => {
    const obs = fakeObs(mapping(10));
    obs.getMapping.mockResolvedValueOnce({ ok: false, error: 'boom' });
    const { store } = buildStore(obs);
    const Mounted = () => {
      useAtomValue(lifecycleAtom);
      // like the Editor, the panel appears only once connected
      return useAtomValue(onlineAtom) ? (
        <LoadBoundary>
          <Panel />
        </LoadBoundary>
      ) : null;
    };
    render(
      <Provider store={store}>
        <Mounted />
      </Provider>,
    );
    await tick();
    await tick();
    const t = store.get(messagesAtom);
    expect(screen.queryByText(t.editorLoadFailed('boom'))).not.toBeNull();
    await act(async () => store.set(retryLoadAtom));
    await act(async () => store.set(activateMappingAtom));
    await tick();
    expect(screen.queryByText(t.editorLoadFailed('boom'))).toBeNull();
    expect(screen.queryByText('the editor')).not.toBeNull();
  });
});

describe('LoadBoundary while loading', () => {
  it('says so in a status region', () => {
    const { store } = buildStore(fakeObs(mapping(10)));
    const Pending = (): never => {
      throw new Promise(() => undefined);
    };
    render(
      <Provider store={store}>
        <LoadBoundary>
          <Pending />
        </LoadBoundary>
      </Provider>,
    );
    expect(screen.getByRole('status').textContent).toBe(store.get(messagesAtom).editorLoading);
  });
});
