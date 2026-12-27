// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Provider, useAtomValue } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lifecycleAtom } from '../../atoms/lifecycle';
import { selectSourceAtom } from '../../atoms/session';
import { messagesAtom } from '../../i18n/messages-atom';
import { fakeObs, mapping, withCollections, type Collections, type FakeObs } from '../../test/fake-obs';
import { buildStore } from '../../test/store-harness';
import { Editor } from '.';

const Mounted = () => {
  useAtomValue(lifecycleAtom);
  return <Editor />;
};

const tick = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

const two: Collections = { A: { Map: mapping(10), Other: mapping(20) }, B: { Map: mapping(40), Other: mapping(50) } };

const setup = async (collections: Collections, prepare?: (obs: FakeObs) => void) => {
  const obs = fakeObs(mapping(10));
  const world = withCollections(obs, collections, 'A');
  prepare?.(obs);
  const { store, instances } = buildStore(obs);
  render(
    <Provider store={store}>
      <Mounted />
    </Provider>,
  );
  await tick();
  return { obs, world, store, instances, t: store.get(messagesAtom) };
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

/** Opens the resolution dialog of an import: state that lives inside the editor. */
const openImportDialog = async (made: Awaited<ReturnType<typeof setup>>) => {
  const json = JSON.stringify({ ...mapping(10), canvas: { width: 1280, height: 720 } });
  await act(async () => {
    fireEvent.change(screen.getByLabelText(made.t.importFileLabel), { target: { files: [{ text: async () => json }] } });
  });
  await tick();
};

const reconnect = async (made: Awaited<ReturnType<typeof setup>>) => {
  await act(async () => made.obs.dropSocket());
  await tick(500);
};

describe('Editor across a collection change', () => {
  useEnvironment();

  it('replaces the error of a failed load once a same-named Mapping has loaded', async () => {
    const made = await setup({ A: { Map: mapping(10) }, B: { Map: mapping(40) } }, (obs) => obs.getMapping.mockResolvedValueOnce({ ok: false, error: 'boom' }));
    expect(screen.queryByText(made.t.editorLoadFailed('boom'))).not.toBeNull();
    await act(async () => made.world.switchTo('B'));
    await tick();
    expect(screen.queryByText(made.t.editorLoadFailed('boom'))).toBeNull();
    expect(made.instances.sync.getState().editor?.mapping.grid.size).toBe(40);
  });

  it('shows the editor for a source picked while the change was under way', async () => {
    const made = await setup(two);
    await act(async () => made.obs.startCollectionChange());
    await act(async () => made.store.set(selectSourceAtom, 'Other'));
    await tick();
    expect(screen.queryByText(made.t.editorLoading)).not.toBeNull();
    made.world.moveTo('B');
    await act(async () => made.obs.finishCollectionChange());
    await tick();
    expect(screen.queryByText(made.t.editorLoading)).toBeNull();
    expect(made.instances.sync.getState().source).toBe('Other');
    expect(made.instances.sync.getState().editor?.mapping.grid.size).toBe(50);
  });
});

describe('Editor across a reconnect', () => {
  useEnvironment();

  it('keeps the local state of the editor through a reconnect to the same collection', async () => {
    const made = await setup({ A: { Map: mapping(10) } });
    await openImportDialog(made);
    await reconnect(made);
    expect(screen.queryByText(made.t.importTitle)).not.toBeNull();
  });

  it('resets the local state of the editor on a switch', async () => {
    const made = await setup({ A: { Map: mapping(10) }, B: { Map: mapping(40) } });
    await openImportDialog(made);
    await act(async () => made.world.switchTo('B'));
    await tick();
    expect(screen.queryByText(made.t.importTitle)).toBeNull();
    expect(made.instances.sync.getState().editor?.mapping.grid.size).toBe(40);
  });

  it('removes the error of a failed load once a reconnect has loaded the Mapping', async () => {
    const made = await setup({ A: { Map: mapping(10) } }, (obs) => obs.getMapping.mockResolvedValueOnce({ ok: false, error: 'boom' }));
    expect(screen.queryByText(made.t.editorLoadFailed('boom'))).not.toBeNull();
    await reconnect(made);
    expect(screen.queryByText(made.t.editorLoadFailed('boom'))).toBeNull();
    expect(made.instances.sync.getState().source).toBe('Map');
  });
});

describe('Editor while the scene collection is being checked', () => {
  useEnvironment();

  const blocked = (made: Awaited<ReturnType<typeof setup>>, reason = made.t.reasonCheckingCollection) =>
    [made.t.toolbarOverlay, made.t.importButton].map((name) => screen.queryByRole('button', { name, description: reason })?.getAttribute('aria-disabled') ?? null);

  it('keeps Overlay and Import unavailable with the reason during a change', async () => {
    const made = await setup({ A: { Map: mapping(10) }, B: { Map: mapping(40) } });
    expect(blocked(made)).toEqual([null, null]);
    await act(async () => made.obs.startCollectionChange());
    expect(blocked(made)).toEqual(['true', 'true']);
    fireEvent.click(screen.getByRole('button', { name: made.t.toolbarOverlay }));
    expect(made.obs.setOverlay).not.toHaveBeenCalledWith('Map', expect.objectContaining({ enabled: true }));
    made.world.moveTo('B');
    await act(async () => made.obs.finishCollectionChange());
    await tick();
    expect(blocked(made)).toEqual([null, null]);
  });

  it('keeps them unavailable after a reconnect until the list arrives', async () => {
    const made = await setup({ A: { Map: mapping(10) } });
    made.obs.listMappingSources.mockImplementationOnce(() => new Promise(() => undefined));
    await reconnect(made);
    expect(blocked(made)).toEqual(['true', 'true']);
  });

  it('tells that they are unavailable because the dock is not connected', async () => {
    const made = await setup({ A: { Map: mapping(10) } });
    await act(async () => made.obs.dropSocket());
    expect(blocked(made, made.t.connectIdle)).toEqual(['true', 'true']);
  });
});
