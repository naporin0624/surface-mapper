// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Provider, useAtomValue } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lifecycleAtom } from '../../atoms/lifecycle';
import { selectSourceAtom } from '../../atoms/session';
import { messagesAtom } from '../../i18n/messages-atom';
import { fakeObs, mapping, withCollections, type Collections } from '../../test/fake-obs';
import { recordNotices } from '../../test/notices';
import { buildStore } from '../../test/store-harness';
import { Editor } from '.';

const Mounted = () => {
  useAtomValue(lifecycleAtom);
  return <Editor />;
};

const tick = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

const setup = async () => {
  const collections: Collections = { A: { Map: mapping(10), Other: mapping(20) }, B: { Map: mapping(40) } };
  const obs = fakeObs(mapping(10));
  const world = withCollections(obs, collections, 'A');
  const { store, instances } = buildStore(obs);
  const toasts = recordNotices(store);
  render(
    <Provider store={store}>
      <Mounted />
    </Provider>,
  );
  await tick();
  const select = (name: string) => act(async () => store.set(selectSourceAtom, name));
  await select('Map');
  await tick();
  const written = () => obs.setMapping.mock.calls.map(([name, m]) => [name, m.grid.size]);
  return { obs, world, select, instances, toasts, written, t: store.get(messagesAtom) };
};

type Made = Awaited<ReturnType<typeof setup>>;

/** Picks a file whose text arrives only when finish() is called. */
const pickSlowFile = async (made: Made) => {
  const reading = Promise.withResolvers<string>();
  await act(async () => {
    fireEvent.change(screen.getByLabelText(made.t.importFileLabel), { target: { files: [{ text: () => reading.promise }] } });
  });
  return {
    finish: async (text: string): Promise<void> => {
      await act(async () => reading.resolve(text));
      await tick();
    },
  };
};

const sameSize = JSON.stringify(mapping(70));
const otherSize = JSON.stringify({ ...mapping(70), canvas: { width: 1280, height: 720 } });

const switches: [string, (made: Made) => Promise<void>][] = [
  ['another Mapping is selected', (made) => made.select('Other')],
  ['the scene collection is switched', (made) => act(async () => made.world.switchTo('B'))],
];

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

describe('Editor import of a file that is still being read', () => {
  useEnvironment();

  it('writes to the Mapping the file was picked for', async () => {
    const made = await setup();
    const file = await pickSlowFile(made);
    await file.finish(sameSize);
    expect(made.written()).toEqual([['Map', 70]]);
    expect(made.toasts()).toEqual([]);
  });

  it('still writes after a reconnect to the same collection', async () => {
    const made = await setup();
    const file = await pickSlowFile(made);
    await act(async () => made.obs.dropSocket());
    await tick(500);
    await file.finish(sameSize);
    expect(made.written()).toEqual([['Map', 70]]);
  });

  describe.each(switches)('when %s', (_name, switchAway) => {
    it.each([
      ['the same resolution', sameSize],
      ['another resolution', otherSize],
      ['broken JSON', '{'],
    ])('writes nothing and tells once that the import was cancelled, for %s', async (_kind, text) => {
      const made = await setup();
      const file = await pickSlowFile(made);
      await switchAway(made);
      await tick();
      await file.finish(text);
      expect(made.written()).toEqual([]);
      expect(made.toasts()).toEqual([made.t.errorImportTargetChanged]);
      expect(screen.queryByText(made.t.importTitle)).toBeNull();
    });
  });
});

describe('Editor import while the selected Mapping is not open yet', () => {
  useEnvironment();

  it('writes nothing while the newly selected Mapping is still loading', async () => {
    const made = await setup();
    const file = await pickSlowFile(made);
    made.obs.getMapping.mockImplementationOnce(() => new Promise(() => undefined));
    await made.select('Other');
    await file.finish(sameSize);
    expect(made.instances.sync.getState().source).toBe('Map');
    expect(made.written()).toEqual([]);
    expect(made.toasts()).toEqual([made.t.errorImportTargetChanged]);
  });

  it('writes nothing to the Mapping still open after the picked one is selected again', async () => {
    const made = await setup();
    const file = await pickSlowFile(made);
    await made.select('Other');
    await tick();
    made.obs.getMapping.mockImplementationOnce(() => new Promise(() => undefined));
    await made.select('Map');
    await file.finish(sameSize);
    expect(made.instances.sync.getState().source).toBe('Other');
    expect(made.written()).toEqual([]);
    expect(made.toasts()).toEqual([made.t.errorImportTargetChanged]);
  });
});
