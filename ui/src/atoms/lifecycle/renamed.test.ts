import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mapping } from '../../model/mapping';
import type { VendorResult } from '../../obs/client';
import { mapOf, surf } from '../../geometry/fixtures';
import { fakeObs, mapping, withCollections } from '../../test/fake-obs';
import { recordNotices } from '../../test/notices';
import { buildStore, settle } from '../../test/store-harness';
import { activateMappingAtom, importAtom, mappingViewAtom, setOverlayAtom } from '../mapping';
import { loadGenerationAtom, selectedSourceAtom, selectSourceAtom } from '../session';
import { lifecycleAtom } from '.';

const RETRY_MS = 5000;
const noop = (): void => undefined;
const notFound = { ok: false, error: 'source not found: Map' } as const;

const withSurface = (size: number): Mapping => ({ ...mapOf(surf('a', 0, 0)), grid: { size } });

/** `Map` (grid 10) open next to `Other` (grid 20), as the app mounts it. */
const opened = async () => {
  const sources: Record<string, Mapping> = { Map: withSurface(10), Other: mapping(20) };
  const obs = fakeObs(mapping(10));
  const world = withCollections(obs, { A: sources }, 'A');
  const { store, instances } = buildStore(obs);
  const { sync } = instances;
  const notices = recordNotices(store);
  store.sub(mappingViewAtom, noop);
  store.sub(lifecycleAtom, noop);
  await settle();
  const open = async (name: string): Promise<void> => {
    store.set(selectSourceAtom, name);
    await store.set(activateMappingAtom);
    await settle();
  };
  await open('Map');
  return {
    obs,
    world,
    sources,
    store,
    sync,
    notices,
    open,
    edit: (size: number): void => sync.dispatch({ type: 'setGrid', size }),
    editor: () => sync.getState().editor,
    grid: (): number | undefined => sync.getState().editor?.mapping.grid.size,
    sent: (): [string, number][] => obs.setMapping.mock.calls.map(([name, m]) => [name, m.grid.size]),
    /** The next SetMapping waits for the answer given here. */
    holdAnswer: () => {
      const answer = Promise.withResolvers<VendorResult<{}>>();
      obs.setMapping.mockImplementationOnce(() => answer.promise);
      return answer;
    },
  };
};

describe('the open Mapping is renamed', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps the undo history, the selection and the overlay', async () => {
    const { world, store, sync, edit, editor, grid, sent, sources, notices } = await opened();
    edit(30);
    await settle();
    sync.dispatch({ type: 'select', selection: { surfaceIds: ['a'], groupIds: [], corner: null } });
    store.set(setOverlayAtom, true);
    await settle();
    const before = editor();
    world.rename('Map', 'Wall');
    expect(sync.getState()).toMatchObject({ source: 'Wall', overlayEnabled: true });
    expect(editor()).toBe(before);
    await settle(RETRY_MS);
    await store.set(activateMappingAtom);
    expect(store.get(selectedSourceAtom)).toBe('Wall');
    expect(sync.getState()).toMatchObject({ source: 'Wall', overlayEnabled: true });
    expect(editor()?.selection.surfaceIds).toEqual(['a']);
    sync.dispatch({ type: 'undo' });
    await settle();
    expect(grid()).toBe(10);
    expect(sent().at(-1)).toEqual(['Wall', 10]);
    expect(sources['Wall']?.grid.size).toBe(10);
    expect(notices()).toEqual([]);
  });

  it('switches the overlay off under the new name when another Mapping is opened', async () => {
    const { obs, world, store, open } = await opened();
    store.set(setOverlayAtom, true);
    world.rename('Map', 'Wall');
    obs.setOverlay.mockClear();
    await open('Other');
    expect((obs.setOverlay.mock.calls as unknown[][])[0]).toEqual(['Wall', { enabled: false, selectedSurfaceIds: [], selectedCorner: null }]);
  });

  it('sends the queued edit to the new name once the one before it was accepted', async () => {
    const { world, edit, sent, sources, notices, holdAnswer } = await opened();
    const answer = holdAnswer();
    edit(30);
    edit(40);
    world.rename('Map', 'Wall');
    answer.resolve({ ok: true });
    await settle();
    expect(sent()).toEqual([
      ['Map', 30],
      ['Wall', 40],
    ]);
    expect(sources['Wall']?.grid.size).toBe(40);
    expect(notices()).toEqual([]);
  });

  it.each([
    ['after the rename is known', false],
    ['before the rename is known', true],
  ])('sends an edit refused under the old name again, when the refusal arrives %s', async (_case, refusedFirst) => {
    const { obs, world, edit, editor, sources, notices, holdAnswer } = await opened();
    const answer = holdAnswer();
    edit(30);
    if (refusedFirst) {
      answer.resolve(notFound);
      await settle(20);
    }
    world.rename('Map', 'Wall');
    answer.resolve(notFound);
    await settle(RETRY_MS);
    expect(sources['Wall']?.grid.size).toBe(30);
    expect(new Set(obs.setMapping.mock.calls.map(([, , id]) => id)).size).toBe(1);
    expect(editor()?.past).toHaveLength(1);
    expect(notices()).toEqual([]);
  });

  it('never writes to another Mapping created under the old name, nor shows its changes', async () => {
    const { obs, world, edit, grid, sources, sent, notices, holdAnswer } = await opened();
    const answer = holdAnswer();
    edit(30);
    world.rename('Map', 'Wall');
    world.recreate('Map', mapping(77));
    obs.changeInventory();
    answer.resolve(notFound);
    await settle(RETRY_MS);
    obs.emit(mapping(78));
    expect(grid()).toBe(30);
    edit(50);
    await settle();
    expect(sent().slice(1)).toEqual([
      ['Wall', 30],
      ['Wall', 50],
    ]);
    expect(sources['Map']?.grid.size).toBe(77);
    expect(notices()).toEqual([]);
  });

  it('takes a name that a removed Mapping had, without losing the edit or the history', async () => {
    const { obs, world, edit, editor, sources, notices, holdAnswer } = await opened();
    delete sources['Other'];
    obs.changeInventory();
    await settle();
    const answer = holdAnswer();
    edit(30);
    world.rename('Map', 'Other');
    answer.resolve(notFound);
    await settle(RETRY_MS);
    expect(sources['Other']?.grid.size).toBe(30);
    expect(editor()?.past).toHaveLength(1);
    expect(notices()).toEqual([]);
  });

  it('gets the edit held while disconnected when it is renamed before the list arrives', async () => {
    const { obs, world, edit, editor, sent, notices } = await opened();
    obs.dropSocket();
    edit(30);
    obs.listMappingSources.mockResolvedValueOnce({ ok: false, error: 'not ready' });
    await settle(600);
    world.rename('Map', 'Wall');
    await settle(RETRY_MS);
    expect(sent()).toEqual([['Wall', 30]]);
    expect(editor()?.past).toHaveLength(1);
    expect(notices().filter((n) => n.includes('source not found'))).toEqual([]);
  });

  it('ends a drag in progress as one undo step, since the stage starts over under the new name', async () => {
    const { world, sync, editor, grid, sources } = await opened();
    const cornerX = (m: Mapping | undefined) => m?.surfaces[0]?.corners[0][0];
    sync.dispatch({ type: 'dragStart' });
    sync.dispatch({ type: 'dragCorner', surfaceId: 'a', index: 0, to: [3, 0] });
    sync.dispatch({ type: 'dragCorner', surfaceId: 'a', index: 0, to: [5, 0] });
    world.rename('Map', 'Wall');
    await settle();
    expect(editor()).toMatchObject({ dragging: false });
    expect(editor()?.past).toHaveLength(1);
    expect(cornerX(sources['Wall'])).toBe(5);
    sync.dispatch({ type: 'undo' });
    await settle();
    expect(cornerX(sources['Wall'])).toBe(0);
    expect(grid()).toBe(10);
  });

  it('does not send an edit again that an import has replaced meanwhile', async () => {
    const { store, world, edit, sources, sent, notices, holdAnswer } = await opened();
    const answer = holdAnswer();
    edit(30);
    world.rename('Map', 'Wall');
    await store.set(importAtom, { source: 'Wall', generation: store.get(loadGenerationAtom) }, mapping(70));
    answer.resolve(notFound);
    await settle(RETRY_MS);
    expect(sent()).toEqual([
      ['Map', 30],
      ['Wall', 70],
    ]);
    expect(sources['Wall']?.grid.size).toBe(70);
    expect(notices()).toEqual([]);
  });

  it('turns on the overlay under the new name when the old one was refused', async () => {
    const { obs, world, store, sync, notices } = await opened();
    obs.setOverlay.mockResolvedValueOnce(notFound);
    store.set(setOverlayAtom, true);
    await settle(20);
    world.rename('Map', 'Wall');
    await settle(RETRY_MS);
    expect((obs.setOverlay.mock.calls as unknown[][]).at(-1)).toEqual(['Wall', { enabled: true, selectedSurfaceIds: [], selectedCorner: null }]);
    expect(sync.getState().overlayEnabled).toBe(true);
    expect(notices()).toEqual([]);
  });

  it('still tells once when an edit is refused and no rename explains it', async () => {
    const { edit, sent, notices, holdAnswer } = await opened();
    const answer = holdAnswer();
    edit(30);
    answer.resolve(notFound);
    await settle(RETRY_MS);
    expect(sent()).toEqual([['Map', 30]]);
    expect(notices()).toEqual([notFound.error]);
  });

  it('follows an import refused under the old name, and loads what it brought', async () => {
    const { store, world, editor, grid, sources, notices, holdAnswer } = await opened();
    const answer = holdAnswer();
    const outcome = store.set(importAtom, { source: 'Map', generation: store.get(loadGenerationAtom) }, mapping(70));
    await settle();
    world.rename('Map', 'Wall');
    answer.resolve(notFound);
    await settle();
    expect(await outcome).toBe(true);
    expect(sources['Wall']?.grid.size).toBe(70);
    expect(grid()).toBe(70);
    expect(editor()?.past).toEqual([]);
    expect(notices()).toEqual([]);
  });
});

/** 70 is imported into `Map`, which is renamed before the import is refused under the old name. */
const importedThenRenamed = async () => {
  const made = await opened();
  const { store, world, holdAnswer } = made;
  const answer = holdAnswer();
  const outcome = store.set(importAtom, { source: 'Map', generation: store.get(loadGenerationAtom) }, mapping(70));
  await settle();
  world.rename('Map', 'Wall');
  const refuse = async (): Promise<boolean> => {
    answer.resolve(notFound);
    await settle(RETRY_MS);
    return outcome;
  };
  return { ...made, refuse };
};

describe('an import refused under the old name', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('fails instead of overwriting an edit made after it', async () => {
    const { edit, editor, grid, sources, notices, refuse } = await importedThenRenamed();
    edit(50);
    await settle();
    expect(await refuse()).toBe(false);
    expect(sources['Wall']?.grid.size).toBe(50);
    expect(grid()).toBe(50);
    expect(editor()?.past).toHaveLength(1);
    expect(notices()).toEqual([notFound.error]);
  });

  it('fails instead of overwriting a later import', async () => {
    const { store, sources, grid, notices, refuse } = await importedThenRenamed();
    await store.set(importAtom, { source: 'Wall', generation: store.get(loadGenerationAtom) }, mapping(80));
    expect(await refuse()).toBe(false);
    expect(sources['Wall']?.grid.size).toBe(80);
    expect(grid()).toBe(80);
    expect(notices()).toEqual([notFound.error]);
  });

  it('fails instead of overwriting an edit made after the Mapping was left and opened again', async () => {
    const { open, edit, grid, sources, notices, refuse } = await importedThenRenamed();
    await open('Other');
    await open('Wall');
    edit(50);
    await settle();
    expect(await refuse()).toBe(false);
    expect(sources['Wall']?.grid.size).toBe(50);
    expect(grid()).toBe(50);
    expect(notices()).toEqual([notFound.error]);
  });
});

describe('a Mapping left with an unanswered edit is renamed', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('gets the edit under the new name, even with another Mapping under the old one', async () => {
    const { world, open, edit, sources, sent, notices, sync, holdAnswer } = await opened();
    const answer = holdAnswer();
    edit(30);
    edit(40);
    await open('Other');
    world.rename('Map', 'Wall');
    world.recreate('Map', mapping(77));
    answer.resolve(notFound);
    await settle();
    expect(sent().at(-1)).toEqual(['Wall', 40]);
    expect(sources['Wall']?.grid.size).toBe(40);
    expect(sources['Map']?.grid.size).toBe(77);
    expect(sync.getState().source).toBe('Other');
    expect(notices()).toEqual([]);
  });
});
