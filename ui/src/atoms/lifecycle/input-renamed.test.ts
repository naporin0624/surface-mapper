import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mapOf, surf } from '../../geometry/fixtures';
import type { Mapping } from '../../model/mapping';
import type { VendorResult } from '../../obs/client';
import { fakeObs, mapping, withCollections } from '../../test/fake-obs';
import { buildStore, settle } from '../../test/store-harness';
import { activateMappingAtom, mappingViewAtom } from '../mapping';
import { selectSourceAtom } from '../session';
import { lifecycleAtom } from '.';

const RETRY_MS = 5000;
const QUIET_MS = 3000;
const noop = (): void => undefined;

type Order = 'the rename first' | 'the mapping first';
const ORDERS: readonly Order[] = ['the rename first', 'the mapping first'];

const inputsIn = (m: Mapping | undefined): string[] => (m?.surfaces ?? []).map((s) => s.source);

const rewritten = (m: Mapping, from: string, to: string): Mapping => ({ ...m, surfaces: m.surfaces.map((s) => (s.source === from ? { ...s, source: to } : s)) });

/** `Map`, whose surface shows the input `src`, open next to `Other`; the plugin echoes what it is sent. */
const opened = async () => {
  const sources: Record<string, Mapping> = { Map: mapOf(surf('a', 0, 0)), Other: mapping(20) };
  const obs = fakeObs(mapping(10));
  withCollections(obs, { A: sources }, 'A');
  const take = (name: string, m: Mapping, requestId?: string): VendorResult<{}> => {
    sources[name] = m;
    if (name === 'Map') obs.emit(m, requestId ?? null);
    return { ok: true };
  };
  obs.setMapping.mockImplementation(async (name, m, requestId) => take(name, m, requestId));
  const { store, instances } = buildStore(obs);
  store.sub(mappingViewAtom, noop);
  store.sub(lifecycleAtom, noop);
  const { sync } = instances;
  const open = async (name: string): Promise<void> => {
    store.set(selectSourceAtom, name);
    await store.set(activateMappingAtom);
    await settle();
  };
  await settle();
  await open('Map');

  const rewrite = (from: string, to: string): void => {
    const before = sources['Map'];
    if (before === undefined || !inputsIn(before).includes(from)) return;
    const after = rewritten(before, from, to);
    sources['Map'] = after;
    obs.emit(after);
  };

  return {
    obs,
    sync,
    open,
    plugin: (): Mapping | undefined => sources['Map'],
    editor: () => sync.getState().editor,
    edit: (size: number): void => sync.dispatch({ type: 'setGrid', size }),
    move: (dx: number): void => sync.dispatch({ type: 'dragSurface', surfaceId: 'a', dx, dy: 0 }),
    /** OBS renames an input and the plugin rewrites its copy; the two events arrive in this order. */
    rename: (order: Order, from = 'src', to = 'renamed'): void => {
      if (order === 'the mapping first') rewrite(from, to);
      obs.renameInput(from, to);
      if (order === 'the rename first') rewrite(from, to);
    },
    /** The next SetMapping reaches the plugin, or is refused, only when told so. */
    holdNext: () => {
      const answer = Promise.withResolvers<'taken' | 'refused'>();
      obs.setMapping.mockImplementationOnce(async (name, m, requestId) => ((await answer.promise) === 'taken' ? take(name, m, requestId) : { ok: false, error: 'refused' }));
      return answer.resolve;
    },
  };
};

type Opened = Awaited<ReturnType<typeof opened>>;

const expectAgreed = ({ editor, plugin }: Opened): void => {
  expect(inputsIn(plugin())).toEqual(['renamed']);
  expect(editor()?.mapping).toEqual(plugin());
};

describe('an input shown by the open Mapping is renamed', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  describe.each(ORDERS)('with %s', (order) => {
    it('sends nothing when no edit is under way', async () => {
      const w = await opened();
      w.rename(order);
      await settle(QUIET_MS);
      expect(w.obs.setMapping).not.toHaveBeenCalled();
      expect(w.editor()?.past).toEqual([]);
      expectAgreed(w);
    });

    it('undoes and redoes with the new name', async () => {
      const w = await opened();
      w.edit(30);
      await settle(QUIET_MS);
      w.rename(order);
      await settle(QUIET_MS);
      w.sync.dispatch({ type: 'undo' });
      await settle(QUIET_MS);
      expect(w.editor()?.mapping.grid.size).toBe(10);
      expectAgreed(w);
      w.sync.dispatch({ type: 'redo' });
      await settle(QUIET_MS);
      expect(w.editor()?.mapping.grid.size).toBe(30);
      expectAgreed(w);
    });

    it('redoes with the new name what was undone before the rename', async () => {
      const w = await opened();
      w.edit(30);
      w.sync.dispatch({ type: 'undo' });
      await settle(QUIET_MS);
      w.rename(order);
      w.sync.dispatch({ type: 'redo' });
      await settle(QUIET_MS);
      expect(w.editor()?.mapping.grid.size).toBe(30);
      expectAgreed(w);
    });

    it('keeps the new name through a drag in progress, and through its undo', async () => {
      const w = await opened();
      w.sync.dispatch({ type: 'dragStart' });
      w.move(5);
      await settle(100);
      w.rename(order);
      w.move(5);
      w.sync.dispatch({ type: 'dragEnd' });
      await settle(QUIET_MS);
      expect(w.plugin()?.surfaces[0]?.corners[0]).toEqual([10, 0]);
      expect(w.editor()?.past).toHaveLength(1);
      expectAgreed(w);
      w.sync.dispatch({ type: 'undo' });
      await settle(QUIET_MS);
      expect(w.plugin()?.surfaces[0]?.corners[0]).toEqual([0, 0]);
      expectAgreed(w);
    });

    it('keeps the new name when the drag had made its last move', async () => {
      const w = await opened();
      w.sync.dispatch({ type: 'dragStart' });
      w.move(5);
      await settle(100);
      w.rename(order);
      w.sync.dispatch({ type: 'dragEnd' });
      await settle(QUIET_MS);
      expect(w.plugin()?.surfaces[0]?.corners[0]).toEqual([5, 0]);
      expectAgreed(w);
    });

    it('sends nothing when a surface was only pressed', async () => {
      const w = await opened();
      w.sync.dispatch({ type: 'dragStart' });
      w.rename(order);
      w.sync.dispatch({ type: 'dragEnd' });
      await settle(QUIET_MS);
      expect(w.obs.setMapping).not.toHaveBeenCalled();
      expect(w.editor()?.past).toEqual([]);
      expectAgreed(w);
    });

    it('renames a throttled move that has not been sent yet', async () => {
      const w = await opened();
      w.sync.dispatch({ type: 'dragStart' });
      w.move(5);
      await settle();
      w.move(5);
      w.rename(order);
      await settle(QUIET_MS);
      expect(inputsIn(w.plugin())).toEqual(['renamed']);
      w.sync.dispatch({ type: 'dragEnd' });
      await settle(QUIET_MS);
      expect(w.plugin()?.surfaces[0]?.corners[0]).toEqual([10, 0]);
      expectAgreed(w);
    });

    it('sends again an edit the plugin takes only after the rename', async () => {
      const w = await opened();
      const answer = w.holdNext();
      w.edit(30);
      w.rename(order);
      answer('taken');
      await settle(QUIET_MS);
      expect(w.plugin()?.grid.size).toBe(30);
      expectAgreed(w);
    });

    it('renames the edit that a Mapping left behind still has to deliver', async () => {
      const w = await opened();
      const answer = w.holdNext();
      w.edit(30);
      w.edit(40);
      await w.open('Other');
      w.rename(order);
      answer('taken');
      await settle(QUIET_MS);
      expect(w.plugin()?.grid.size).toBe(40);
      expect(inputsIn(w.plugin())).toEqual(['renamed']);
    });

    it('keeps the history when it happens before the mapping is read after a reconnect', async () => {
      const w = await opened();
      w.edit(30);
      await settle(QUIET_MS);
      const read = Promise.withResolvers<void>();
      w.obs.dropSocket();
      w.obs.getMapping.mockImplementationOnce(async () => {
        await read.promise;
        return { ok: true, mapping: w.plugin() ?? mapping(0), overlayEnabled: false };
      });
      await settle(RETRY_MS);
      w.rename(order);
      read.resolve();
      await settle(QUIET_MS);
      expect(w.editor()?.past).toHaveLength(1);
      expectAgreed(w);
    });
  });

  it('gives back under the new name an edit that a refused import had displaced', async () => {
    const w = await opened();
    const edit = w.holdNext();
    w.sync.dispatch({ type: 'patchSurface', surfaceId: 'a', patch: { source: 'cam' } });
    const imported = w.holdNext();
    const outcome = w.sync.applyImport(mapping(70));
    w.rename('the rename first', 'cam', 'renamed');
    edit('refused');
    imported('refused');
    expect(await outcome).toBe(false);
    await settle(QUIET_MS);
    expectAgreed(w);
  });
});
