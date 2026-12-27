import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { messagesAtom } from '../../i18n/messages-atom';
import type { Mapping } from '../../model/mapping';
import type { VendorResult } from '../../obs/client';
import { lifecycleAtom } from '../../atoms/lifecycle';
import { importAtom, importTargetAtom, mappingViewAtom } from '../../atoms/mapping';
import { selectSourceAtom } from '../../atoms/session';
import { fakeObs, mapping, withCollections } from '../../test/fake-obs';
import { recordNotices } from '../../test/notices';
import { buildStore, settle } from '../../test/store-harness';

const RETRY_MS = 5000;
const REFUSED = 'no vendor';
const noop = (): void => undefined;
const never = <T>(): Promise<T> => new Promise<T>(noop);

/** The real wiring with `Map` open; the plugin holds grid 10. */
const opened = async () => {
  const collections: Record<string, Record<string, Mapping>> = { A: { Map: mapping(10), Other: mapping(20) }, B: { Map: mapping(40) } };
  const obs = fakeObs(mapping(10));
  const world = withCollections(obs, collections, 'A');
  const { store, instances } = buildStore(obs);
  const notices = recordNotices(store);
  store.sub(mappingViewAtom, noop);
  store.sub(lifecycleAtom, noop);
  const { sync } = instances;
  const open = async (name: string): Promise<void> => {
    store.set(selectSourceAtom, name);
    sync.open(name, await sync.load(name));
    await settle();
  };
  await settle();
  await open('Map');
  const held = (name = 'Map'): number | undefined => collections['A']?.[name]?.grid.size;
  const apply = (size: number): void => {
    collections['A'] = { ...collections['A'], Map: mapping(size) };
  };
  /** An import whose answer comes when told to; accepting it applies it first unless told otherwise. */
  const startImport = (size: number) => {
    const reply = Promise.withResolvers<VendorResult<{}>>();
    obs.setMapping.mockReturnValueOnce(reply.promise);
    const results: boolean[] = [];
    const target = store.get(importTargetAtom)('Map');
    const run = async (): Promise<void> => void results.push(await store.set(importAtom, target, mapping(size)));
    void run();
    const refuse = async (): Promise<void> => {
      reply.resolve({ ok: false, error: REFUSED });
      await settle(100);
    };
    const accept = async (change = (): void => apply(size)): Promise<void> => {
      change();
      reply.resolve({ ok: true });
      await settle(100);
    };
    return { results, refuse, accept };
  };
  return {
    obs,
    world,
    sync,
    notices,
    open,
    held,
    apply,
    startImport,
    edit: (size: number): void => sync.dispatch({ type: 'setGrid', size }),
    reopen: async (): Promise<void> => {
      await open('Other');
      await open('Map');
    },
    drop: (): void => obs.dropSocket(),
    reconnect: (): Promise<void> => settle(RETRY_MS),
    grid: (): number | undefined => sync.getState().editor?.mapping.grid.size,
    sent: (): number[] => obs.setMapping.mock.calls.map(([, m]) => m.grid.size),
    noAnswer: store.get(messagesAtom).errorEmptyResponse,
    discarded: store.get(messagesAtom).errorDiscardedSwitched,
  };
};

/** 20 is sent but unanswered and 30 is queued behind it when 70 is imported. */
const importOverEdit = async () => {
  const made = await opened();
  made.obs.setMapping.mockImplementationOnce(never);
  made.edit(20);
  made.edit(30);
  const first = made.startImport(70);
  await settle();
  expect(made.sent()).toEqual([20, 70]);
  return { ...made, first };
};

describe('a Mapping left and opened again while an import waits for its answer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows the edit the import displaced, unsent, and delivers it once the import is refused', async () => {
    const { reopen, grid, sent, held, notices, first } = await importOverEdit();
    await reopen();
    expect(grid()).toBe(30);
    expect(sent()).toEqual([20, 70]);
    await first.refuse();
    expect(first.results).toEqual([false]);
    expect(notices()).toEqual([REFUSED]);
    expect(grid()).toBe(30);
    expect(held()).toBe(30);
    expect(sent()).toEqual([20, 70, 30]);
  });

  it('shows the import once it is accepted', async () => {
    const { reopen, grid, sent, held, notices, first } = await importOverEdit();
    await reopen();
    await first.accept();
    expect(first.results).toEqual([true]);
    expect(notices()).toEqual([]);
    expect(grid()).toBe(70);
    expect(held()).toBe(70);
    expect(sent()).toEqual([20, 70]);
  });

  it('shows the import accepted for a caller that does not reload', async () => {
    const { obs, sync, edit, reopen, grid, apply } = await opened();
    obs.setMapping.mockImplementationOnce(never);
    edit(30);
    const reply = Promise.withResolvers<VendorResult<{}>>();
    obs.setMapping.mockReturnValueOnce(reply.promise);
    const accepted = sync.applyImport(mapping(70));
    const stop = sync.startResync();
    await reopen();
    expect(grid()).toBe(30);
    apply(70);
    reply.resolve({ ok: true });
    await settle(100);
    expect(await accepted).toBe(true);
    expect(grid()).toBe(70);
    stop();
  });

  it('keeps an edit made on top when the import is refused', async () => {
    const { reopen, edit, grid, sent, held, notices, first } = await importOverEdit();
    await reopen();
    edit(50);
    await settle(100);
    await first.refuse();
    expect(first.results).toEqual([false]);
    expect(notices()).toEqual([REFUSED]);
    expect(grid()).toBe(50);
    expect(held()).toBe(50);
    expect(sent()).toEqual([20, 70, 50]);
  });

  it('keeps an edit made on top when the import is accepted', async () => {
    const { reopen, edit, apply, grid, sent, held, notices, first } = await importOverEdit();
    await reopen();
    edit(50);
    await settle(100);
    await first.accept(() => apply(50));
    expect(first.results).toEqual([true]);
    expect(notices()).toEqual([]);
    expect(grid()).toBe(50);
    expect(held()).toBe(50);
    expect(sent()).toEqual([20, 70, 50]);
  });

  it('delivers the edit after being left and opened twice', async () => {
    const { reopen, grid, sent, held, notices, first } = await importOverEdit();
    await reopen();
    await reopen();
    await first.refuse();
    expect(first.results).toEqual([false]);
    expect(notices()).toEqual([REFUSED]);
    expect(grid()).toBe(30);
    expect(held()).toBe(30);
    expect(sent()).toEqual([20, 70, 30]);
  });

  it('delivers the edit to its own source when it was left again', async () => {
    const { reopen, open, grid, held, notices, first } = await importOverEdit();
    await reopen();
    await open('Other');
    await first.refuse();
    expect(first.results).toEqual([false]);
    expect(notices()).toEqual([REFUSED]);
    expect(held()).toBe(30);
    expect(held('Other')).toBe(20);
    expect(grid()).toBe(20);
  });

  it('delivers the edit when a reconnect finds the import was not applied', async () => {
    const { reopen, drop, reconnect, grid, sent, held, notices, noAnswer, first } = await importOverEdit();
    await reopen();
    drop();
    await reconnect();
    expect(first.results).toEqual([false]);
    expect(notices()).toEqual([noAnswer]);
    expect(grid()).toBe(30);
    expect(held()).toBe(30);
    expect(sent()).toEqual([20, 70, 30]);
  });

  it('shows the import when a reconnect finds it was applied', async () => {
    const { reopen, apply, drop, reconnect, grid, sent, notices, first } = await importOverEdit();
    await reopen();
    apply(70);
    drop();
    await reconnect();
    expect(first.results).toEqual([true]);
    expect(notices()).toEqual([]);
    expect(grid()).toBe(70);
    expect(sent()).toEqual([20, 70]);
  });

  it('settles the import when it is opened again while the reconnect still checks it', async () => {
    const { obs, open, drop, reconnect, grid, sent, held, notices, noAnswer, first } = await importOverEdit();
    await open('Other');
    drop();
    const getMapping = obs.getMapping.getMockImplementation();
    obs.getMapping.mockImplementation(never);
    await reconnect();
    if (getMapping !== undefined) obs.getMapping.mockImplementation(getMapping);
    await open('Map');
    await settle(100);
    expect(first.results).toEqual([false]);
    expect(notices()).toEqual([noAnswer]);
    expect(grid()).toBe(30);
    expect(held()).toBe(30);
    expect(sent()).toEqual([20, 70, 30]);
  });

  it('does not put the edit back over a second import made after it', async () => {
    const { reopen, startImport, grid, sent, held, notices, first } = await importOverEdit();
    await reopen();
    const second = startImport(80);
    await first.refuse();
    expect(first.results).toEqual([false]);
    expect(sent()).toEqual([20, 70, 80]);
    await second.accept();
    expect(second.results).toEqual([true]);
    expect(notices()).toEqual([REFUSED]);
    expect(grid()).toBe(80);
    expect(held()).toBe(80);
  });

  it('delivers the edit once both imports are refused', async () => {
    const { startImport, reopen, grid, sent, held, notices, first } = await importOverEdit();
    const second = startImport(80);
    await reopen();
    await second.refuse();
    expect(sent()).toEqual([20, 70, 80]);
    await first.refuse();
    expect([first.results, second.results]).toEqual([[false], [false]]);
    expect(notices()).toEqual([REFUSED, REFUSED]);
    expect(grid()).toBe(30);
    expect(held()).toBe(30);
  });

  it('does not bring back an edit that a change from elsewhere had replaced on screen', async () => {
    const { obs, apply, reopen, grid, sent, held, first } = await importOverEdit();
    apply(99);
    obs.emit(mapping(99));
    await reopen();
    expect(grid()).toBe(99);
    await first.refuse();
    expect(grid()).toBe(99);
    expect(held()).toBe(99);
    expect(sent()).toEqual([20, 70]);
  });

  it('gives the edit up for a change from elsewhere that a drag holds back', async () => {
    const { obs, sync, apply, reopen, grid, sent, held, first } = await importOverEdit();
    await reopen();
    sync.dispatch({ type: 'dragStart' });
    apply(99);
    obs.emit(mapping(99));
    await first.refuse();
    sync.dispatch({ type: 'dragEnd' });
    await settle(100);
    expect(sent()).toEqual([20, 70]);
    expect(grid()).toBe(99);
    expect(held()).toBe(99);
  });

  it('tells about the edit when the scene collection changes', async () => {
    const { reopen, world, notices, sent, first, discarded } = await importOverEdit();
    await reopen();
    world.switchTo('B');
    await settle();
    expect(notices()).toEqual([discarded]);
    await first.refuse();
    expect(first.results).toEqual([false]);
    expect(notices()).toEqual([discarded, REFUSED]);
    expect(sent()).toEqual([20, 70]);
  });
});
