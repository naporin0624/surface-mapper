import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mapOf, surf } from '../../geometry/fixtures';
import type { Mapping } from '../../model/mapping';
import { lifecycleAtom } from '../../atoms/lifecycle';
import { fakeObs } from '../../test/fake-obs';
import { buildStore, settle } from '../../test/store-harness';

const RETRY_MS = 5000;
const QUIET_MS = 3000;

const copyOf = (m: Mapping): Mapping => JSON.parse(JSON.stringify(m)) as Mapping;

/** The real wiring with `Map` open, one delivered edit in the undo history and both surfaces selected. */
const editedMap = async () => {
  const obs = fakeObs(mapOf(surf('a', 0, 0), surf('b', 100, 0)));
  const { store, instances } = buildStore(obs);
  store.sub(lifecycleAtom, () => undefined);
  const { sync } = instances;
  await settle();
  sync.open('Map', await sync.load('Map'));
  sync.dispatch({ type: 'setGrid', size: 20 });
  sync.dispatch({ type: 'select', selection: { surfaceIds: ['a', 'b'], groupIds: [], corner: null } });
  await settle(QUIET_MS);
  const editor = () => sync.getState().editor;
  return { obs, sync, editor };
};

type Edited = Awaited<ReturnType<typeof editedMap>>;

const dropAndRetry = async ({ obs, sync }: Edited): Promise<void> => {
  obs.dropSocket();
  expect(sync.getState().online).toBe(false);
  await settle(RETRY_MS);
  expect(sync.getState().online).toBe(true);
};

describe('reconnect with nothing unsent', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps the history, the selection and the mapping reference when the plugin still holds the same mapping', async () => {
    const edited = await editedMap();
    const before = edited.editor();
    edited.obs.plugin.mapping = copyOf(edited.obs.plugin.mapping);
    edited.obs.getMapping.mockClear();
    await dropAndRetry(edited);
    expect(edited.obs.getMapping).toHaveBeenCalled();
    expect(before?.past).toHaveLength(1);
    expect(edited.editor()?.past).toEqual(before?.past);
    expect(edited.editor()?.selection).toEqual({ surfaceIds: ['a', 'b'], groupIds: [], corner: null });
    expect(edited.editor()?.mapping).toBe(before?.mapping);
  });

  it('stops waiting for an echo that was lost with the connection', async () => {
    const edited = await editedMap();
    edited.obs.setMapping.mockImplementationOnce(async (_n, m) => {
      edited.obs.plugin.mapping = m;
      return { ok: true };
    });
    edited.sync.dispatch({ type: 'setGrid', size: 30 });
    await settle(100);
    expect(edited.editor()?.inFlight).toHaveLength(1);
    await dropAndRetry(edited);
    expect(edited.editor()?.inFlight).toEqual([]);
    expect(edited.editor()?.past).toHaveLength(2);
  });

  it('shows a mapping that changed while offline and leaves no undo step that would overwrite it', async () => {
    const edited = await editedMap();
    const changed = mapOf(surf('c', 0, 0));
    edited.obs.plugin.mapping = changed;
    edited.obs.setMapping.mockClear();
    await dropAndRetry(edited);
    expect(edited.editor()?.mapping).toEqual(changed);
    expect(edited.editor()?.selection.surfaceIds).toEqual([]);
    edited.sync.dispatch({ type: 'undo' });
    await settle(100);
    expect(edited.obs.setMapping).not.toHaveBeenCalled();
  });

  it('drops the history of a changed mapping when a resync left over from before the disconnect answers first', async () => {
    const edited = await editedMap();
    const { obs, sync, editor } = edited;
    sync.dispatch({ type: 'sent', requestId: 'lost', json: '' });
    obs.getMapping.mockResolvedValueOnce({ ok: false, error: 'Not connected' });
    obs.emit(mapOf(surf('d', 0, 0)));
    obs.emit(mapOf(surf('d', 0, 0)), 'lost');
    expect(editor()?.needsResync).toBe(true);
    obs.plugin.mapping = mapOf(surf('c', 0, 0));
    await dropAndRetry(edited);
    expect(editor()?.mapping).toEqual(obs.plugin.mapping);
    expect(editor()?.past).toEqual([]);
  });

  it('drops the history when the change is announced before the reconnect reload', async () => {
    const edited = await editedMap();
    const { obs, sync, editor } = edited;
    obs.dropSocket();
    obs.plugin.mapping = mapOf(surf('c', 0, 0));
    obs.emit(obs.plugin.mapping);
    await settle(RETRY_MS);
    expect(sync.getState().online).toBe(true);
    expect(editor()?.mapping).toEqual(obs.plugin.mapping);
    expect(editor()?.past).toEqual([]);
  });

  it('drops the history of a changed mapping when the connection is lost again before the reload answers', async () => {
    const edited = await editedMap();
    const { obs, editor } = edited;
    obs.plugin.mapping = mapOf(surf('c', 0, 0));
    obs.getMapping.mockImplementationOnce(() => new Promise(() => undefined));
    await dropAndRetry(edited);
    obs.emit(obs.plugin.mapping);
    await dropAndRetry(edited);
    expect(editor()?.mapping).toEqual(obs.plugin.mapping);
    expect(editor()?.past).toEqual([]);
  });

  it('keeps the history on every later reconnect, also after an edit raced the reload', async () => {
    const edited = await editedMap();
    const { obs, sync, editor } = edited;
    await dropAndRetry(edited);
    obs.getMapping.mockImplementationOnce(() => new Promise(() => undefined));
    await dropAndRetry(edited);
    sync.dispatch({ type: 'setGrid', size: 30 });
    await settle(QUIET_MS);
    await dropAndRetry(edited);
    expect(editor()?.past).toHaveLength(2);
  });

  it('keeps the history when an edit resent by one reconnect is delivered before the next', async () => {
    const edited = await editedMap();
    const { obs, sync, editor } = edited;
    obs.setMapping.mockResolvedValueOnce({ ok: false, error: 'Not connected', transport: true });
    sync.dispatch({ type: 'setGrid', size: 30 });
    await settle(100);
    await dropAndRetry(edited);
    await settle(QUIET_MS);
    const foreign = mapOf(surf('c', 0, 0));
    obs.plugin.mapping = foreign;
    obs.emit(foreign);
    await dropAndRetry(edited);
    expect(editor()?.past).toHaveLength(2);
  });

  it('keeps the history when the mapping changed only while online between two disconnects', async () => {
    const edited = await editedMap();
    const { obs, editor } = edited;
    await dropAndRetry(edited);
    obs.plugin.mapping = mapOf(surf('c', 0, 0));
    obs.emit(obs.plugin.mapping);
    await dropAndRetry(edited);
    expect(editor()?.past).toHaveLength(1);
  });

  it('shows the changed mapping even when a drag was held through the reconnect', async () => {
    const edited = await editedMap();
    edited.sync.dispatch({ type: 'dragStart' });
    const changed = mapOf(surf('c', 0, 0));
    edited.obs.plugin.mapping = changed;
    await dropAndRetry(edited);
    expect(edited.editor()?.mapping).toEqual(changed);
  });

  it('reload() after an import still starts a fresh history', async () => {
    const { sync, editor } = await editedMap();
    expect(await sync.applyImport(mapOf(surf('a', 5, 5)))).toBe(true);
    expect(editor()?.past).toHaveLength(1);
    await sync.reload();
    expect(editor()?.past).toEqual([]);
    expect(editor()?.selection.surfaceIds).toEqual([]);
  });
});

describe('reconnect with an unsent edit', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ['one foreign change', [99]],
    ['two foreign changes', [98, 99]],
  ])('ends with the edit on both sides after %s before the source list', async (_case, foreign) => {
    const edited = await editedMap();
    const { obs, sync, editor } = edited;
    const list = Promise.withResolvers<Awaited<ReturnType<typeof obs.listMappingSources>>>();
    obs.dropSocket();
    sync.dispatch({ type: 'setGrid', size: 30 });
    obs.listMappingSources.mockImplementationOnce(() => list.promise);
    await settle(RETRY_MS);
    foreign.forEach((size) => {
      obs.plugin.mapping = { ...obs.plugin.mapping, grid: { size } };
      obs.emit(obs.plugin.mapping);
    });
    expect(editor()?.mapping.grid.size).toBe(99);
    list.resolve({ ok: true, sources: [{ name: 'Map', width: 1920, height: 1080 }] });
    await settle(QUIET_MS);
    expect(sync.getState().online).toBe(true);
    expect(obs.plugin.mapping.grid.size).toBe(30);
    expect(editor()?.mapping).toEqual(obs.plugin.mapping);
    expect(editor()?.past).toHaveLength(2);
  });
});
