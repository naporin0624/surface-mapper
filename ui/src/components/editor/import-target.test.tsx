// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Provider, useAtomValue } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lifecycleAtom } from '../../atoms/lifecycle';
import { selectSourceAtom, sourceUuidsAtom } from '../../atoms/session';
import { messagesAtom } from '../../i18n/messages-atom';
import { fakeObs, mapping, withCollections, type Collections, type FakeObs } from '../../test/fake-obs';
import { recordNotices } from '../../test/notices';
import { buildStore } from '../../test/store-harness';
import { Editor } from '.';

const Mounted = () => {
  useAtomValue(lifecycleAtom);
  return <Editor />;
};

const tick = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

const setup = async (prepare: (obs: FakeObs) => unknown = () => undefined) => {
  const collections: Collections = { A: { Map: mapping(10), Other: mapping(20) }, B: { Map: mapping(40) } };
  const obs = fakeObs(mapping(10));
  const world = withCollections(obs, collections, 'A');
  prepare(obs);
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
  /** Without any event, as `world.recreate`. */
  const removeMap = (): void => void delete collections['A']?.['Map'];
  const written = () => obs.setMapping.mock.calls.map(([name, m]) => [name, m.grid.size]);
  return { obs, store, world, removeMap, select, instances, toasts, written, t: store.get(messagesAtom) };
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

/** As OBS reports it: the lists change after each inventory event. */
const inventoryChanged = async ({ obs }: Made): Promise<void> => {
  await act(async () => obs.changeInventory());
  await tick();
};

const recreate = async (made: Made): Promise<void> => {
  made.world.recreate('Map', mapping(77));
  await inventoryChanged(made);
};

const recreations: [string, (made: Made) => Promise<void>][] = [
  ['in one step', recreate],
  [
    'after it was listed as deleted',
    async (made) => {
      made.removeMap();
      await inventoryChanged(made);
      await recreate(made);
      await made.select('Map');
      await tick();
    },
  ],
  [
    'while another Mapping is selected',
    async (made) => {
      await made.select('Other');
      await tick();
      await recreate(made);
      await made.select('Map');
      await tick();
    },
  ],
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

describe.each(recreations)('Editor import when the Mapping is recreated under its name %s', (_name, recreateMap) => {
  useEnvironment();

  it('writes nothing once the file is read', async () => {
    const made = await setup();
    const file = await pickSlowFile(made);
    await recreateMap(made);
    await file.finish(sameSize);
    expect(made.written()).toEqual([]);
    expect(made.toasts()).toEqual([made.t.errorImportTargetChanged]);
  });

  it('writes to the new one a file picked for it', async () => {
    const made = await setup();
    await recreateMap(made);
    const file = await pickSlowFile(made);
    await file.finish(sameSize);
    expect(made.written()).toEqual([['Map', 70]]);
    expect(made.toasts()).toEqual([]);
  });
});

describe('Editor import when the Mapping is recreated while the resolution mismatch is shown', () => {
  useEnvironment();

  it('writes nothing when the resolution mismatch is decided', async () => {
    const made = await setup();
    const file = await pickSlowFile(made);
    await file.finish(otherSize);
    await recreate(made);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: made.t.importOverwrite })));
    await tick();
    expect(made.written()).toEqual([]);
    expect(made.toasts()).toEqual([made.t.errorImportTargetChanged]);
  });
});

const setupUnknown = async (): Promise<Made> => {
  const made = await setup((obs) => obs.listMappingUuids.mockResolvedValueOnce('failed'));
  expect(made.store.get(sourceUuidsAtom).size).toBe(0);
  return made;
};

const createInput = async (made: Made, name: string): Promise<void> => {
  await act(async () => made.obs.createInput(name));
  await tick();
  expect(made.store.get(sourceUuidsAtom).has('Map')).toBe(true);
};

const takeovers: [string, (made: Made) => Promise<void>][] = [
  [
    'was recreated',
    async (made) => {
      made.world.recreate('Map', mapping(77));
      await createInput(made, 'Map');
    },
  ],
  [
    'gave its name to another one',
    async (made) => {
      await act(async () => made.world.rename('Map', 'Old'));
      await act(async () => made.world.rename('Other', 'Map'));
      await made.select('Map');
      await tick();
    },
  ],
  [
    'may have been recreated while disconnected',
    async (made) => {
      await act(async () => made.obs.dropSocket());
      made.world.recreate('Map', mapping(77));
      await tick(500);
    },
  ],
];

describe('Editor import into a Mapping whose uuid is not known yet', () => {
  useEnvironment();

  it('goes on when the uuid becomes known while the file is read', async () => {
    const made = await setupUnknown();
    const file = await pickSlowFile(made);
    await createInput(made, 'Camera');
    await file.finish(sameSize);
    expect(made.written()).toEqual([['Map', 70]]);
    expect(made.toasts()).toEqual([]);
  });

  it('goes on when the uuid becomes known while the resolution mismatch is shown', async () => {
    const made = await setupUnknown();
    const file = await pickSlowFile(made);
    await file.finish(otherSize);
    await createInput(made, 'Camera');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: made.t.importOverwrite })));
    await tick();
    expect(made.written()).toEqual([['Map', 70]]);
    expect(made.toasts()).toEqual([]);
  });

  it.each(takeovers)('writes nothing when the Mapping %s meanwhile', async (_name, change) => {
    const made = await setupUnknown();
    const file = await pickSlowFile(made);
    await change(made);
    expect(made.store.get(sourceUuidsAtom).has('Map')).toBe(true);
    await file.finish(sameSize);
    expect(made.written()).toEqual([]);
    expect(made.toasts()).toEqual([made.t.errorImportTargetChanged]);
  });
});

describe('Editor import when the Mapping goes away while the resolution mismatch is shown', () => {
  useEnvironment();

  const openMismatch = async (): Promise<Made> => {
    const made = await setup();
    const file = await pickSlowFile(made);
    await file.finish(otherSize);
    expect(screen.queryByText(made.t.importTitle)).not.toBeNull();
    return made;
  };

  const remove = async (made: Made): Promise<void> => {
    made.removeMap();
    await inventoryChanged(made);
  };

  it.each<[string, (made: Made) => Promise<void>]>([
    ['it is deleted', remove],
    ['it is renamed', (made) => act(async () => made.world.rename('Map', 'Wall'))],
    ['the scene collection is switched', (made) => act(async () => made.world.switchTo('B'))],
  ])('closes the dialog and tells once that the import was cancelled when %s', async (_name, change) => {
    const made = await openMismatch();
    await change(made);
    await tick();
    expect(screen.queryByText(made.t.importTitle)).toBeNull();
    expect(made.toasts()).toEqual([made.t.errorImportTargetChanged]);
    expect(made.written()).toEqual([]);
  });

  it('does not show the dialog again for a new Mapping of that name', async () => {
    const made = await openMismatch();
    await remove(made);
    await recreate(made);
    await made.select('Map');
    await tick();
    expect(screen.queryByText(made.t.importTitle)).toBeNull();
    expect(made.toasts()).toEqual([made.t.errorImportTargetChanged]);
  });

  it('tells nothing when the import was called off before', async () => {
    const made = await openMismatch();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: made.t.importCancel })));
    await remove(made);
    expect(made.toasts()).toEqual([]);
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
