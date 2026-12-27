import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { messagesAtom } from '../../i18n/messages-atom';
import type { Mapping } from '../../model/mapping';
import { lifecycleAtom } from '../../atoms/lifecycle';
import { importAtom, mappingViewAtom } from '../../atoms/mapping';
import { loadGenerationAtom, selectSourceAtom } from '../../atoms/session';
import { fakeObs, mapping, withCollections } from '../../test/fake-obs';
import { recordNotices } from '../../test/notices';
import { buildStore, settle } from '../../test/store-harness';

const RETRY_MS = 5000;
const noop = (): void => undefined;
const never = <T>(): Promise<T> => new Promise<T>(noop);
const copyOf = (m: Mapping): Mapping => JSON.parse(JSON.stringify(m)) as Mapping;

/** The real wiring with `Map` open in collection A; the plugin holds grid 10. */
const opened = async () => {
  const collections = { A: { Map: mapping(10), Other: mapping(20) }, B: { Map: mapping(40) } };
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
  const edit = (size: number): void => sync.dispatch({ type: 'setGrid', size });
  /** The next SetMapping is never answered. */
  const swallowNext = (): void => void obs.setMapping.mockImplementationOnce(never);
  const startImport = (size: number) => {
    const outcome: { accepted: boolean | null } = { accepted: null };
    const target = { source: 'Map', generation: store.get(loadGenerationAtom) };
    const run = async (): Promise<void> => {
      outcome.accepted = await store.set(importAtom, target, mapping(size));
    };
    void run();
    return outcome;
  };
  const drop = (): void => obs.dropSocket();
  const reconnect = (): Promise<void> => settle(RETRY_MS);
  const grid = (): number | undefined => sync.getState().editor?.mapping.grid.size;
  const sent = (): number[] => obs.setMapping.mock.calls.map(([, m]) => m.grid.size);
  const noAnswer = store.get(messagesAtom).errorEmptyResponse;
  const discarded = store.get(messagesAtom).errorDiscardedSwitched;
  return { obs, world, collections, sync, notices, open, edit, swallowNext, startImport, drop, reconnect, grid, sent, noAnswer, discarded };
};

/** 20 is sent but unanswered and 30 is queued behind it when 70 is imported; the import is not answered either. */
const importOverQueuedEdit = async () => {
  const made = await opened();
  made.swallowNext();
  made.edit(20);
  made.edit(30);
  made.swallowNext();
  const outcome = made.startImport(70);
  await settle();
  expect(made.sent()).toEqual([20, 70]);
  return { ...made, outcome };
};

describe('an import whose answer was lost with the connection', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('fails with one notice and delivers the edit it had displaced, once', async () => {
    const { outcome, drop, reconnect, notices, noAnswer, grid, sent, collections } = await importOverQueuedEdit();
    drop();
    await reconnect();
    expect(outcome.accepted).toBe(false);
    expect(notices()).toEqual([noAnswer]);
    expect(grid()).toBe(30);
    expect(sent()).toEqual([20, 70, 30]);
    expect(collections.A.Map.grid.size).toBe(30);
  });

  it('succeeds without resending anything when the plugin had applied it', async () => {
    const { outcome, drop, reconnect, notices, grid, sent, collections, sync } = await importOverQueuedEdit();
    collections.A.Map = copyOf(mapping(70));
    drop();
    await reconnect();
    expect(outcome.accepted).toBe(true);
    expect(notices()).toEqual([]);
    expect(grid()).toBe(70);
    expect(sync.getState().editor?.past).toEqual([]);
    expect(sent()).toEqual([20, 70]);
  });

  it('fails and shows the plugin copy when no edit was displaced', async () => {
    const { swallowNext, startImport, drop, reconnect, notices, noAnswer, grid, sent } = await opened();
    swallowNext();
    const outcome = startImport(70);
    drop();
    await reconnect();
    expect(outcome.accepted).toBe(false);
    expect(notices()).toEqual([noAnswer]);
    expect(grid()).toBe(10);
    expect(sent()).toEqual([70]);
  });

  it('lets an edit made after the import win over the displaced one', async () => {
    const { outcome, edit, drop, reconnect, notices, noAnswer, grid, sent } = await importOverQueuedEdit();
    drop();
    edit(50);
    await reconnect();
    expect(outcome.accepted).toBe(false);
    expect(notices()).toEqual([noAnswer]);
    expect(grid()).toBe(50);
    expect(sent()).toEqual([20, 70, 50]);
  });

  it('is settled by a later reconnect when the connection drops again before the check answers', async () => {
    const { obs, outcome, drop, reconnect, notices, noAnswer, sent } = await importOverQueuedEdit();
    drop();
    obs.getMapping.mockImplementationOnce(never);
    await reconnect();
    expect(outcome.accepted).toBeNull();
    drop();
    await reconnect();
    expect(outcome.accepted).toBe(false);
    expect(notices()).toEqual([noAnswer]);
    expect(sent()).toEqual([20, 70, 30]);
  });

  it('delivers the displaced edit to its own source after another one was opened', async () => {
    const { outcome, open, drop, reconnect, notices, noAnswer, collections, grid } = await importOverQueuedEdit();
    await open('Other');
    drop();
    await reconnect();
    expect(outcome.accepted).toBe(false);
    expect(notices()).toEqual([noAnswer]);
    expect(collections.A.Map.grid.size).toBe(30);
    expect(grid()).toBe(20);
  });

  it('tells about the import and the displaced edit when OBS came back with another scene collection', async () => {
    const { outcome, drop, reconnect, world, notices, noAnswer, discarded, sent } = await importOverQueuedEdit();
    drop();
    world.moveTo('B');
    await reconnect();
    expect(outcome.accepted).toBe(false);
    expect(notices().toSorted()).toEqual([noAnswer, discarded].toSorted());
    expect(sent()).toEqual([20, 70]);
  });

  it('keeps the displaced edit unsent when the plugin cannot tell what it holds', async () => {
    const { obs, outcome, drop, reconnect, notices, sent } = await importOverQueuedEdit();
    drop();
    obs.getMapping.mockResolvedValueOnce({ ok: false, error: 'mappingJson: broken' });
    await reconnect();
    expect(outcome.accepted).toBe(false);
    expect(notices()).toEqual(['mappingJson: broken']);
    expect(sent()).toEqual([20, 70]);
  });

  it('takes the answer that arrives while OBS is only changing scenes', async () => {
    const { obs, startImport, notices } = await opened();
    const reply = Promise.withResolvers<{ ok: true }>();
    obs.setMapping.mockReturnValueOnce(reply.promise);
    const outcome = startImport(70);
    obs.startCollectionChange();
    obs.finishCollectionChange();
    await settle();
    expect(outcome.accepted).toBeNull();
    reply.resolve({ ok: true });
    await settle();
    expect(outcome.accepted).toBe(true);
    expect(notices()).toEqual([]);
  });

  it('does not put a displaced edit back over the import that displaced it when only a later one was lost', async () => {
    const { outcome, swallowNext, startImport, drop, reconnect, notices, noAnswer, grid, sent, collections } = await importOverQueuedEdit();
    collections.A.Map = copyOf(mapping(70));
    swallowNext();
    const second = startImport(80);
    drop();
    await reconnect();
    expect(outcome.accepted).toBe(true);
    expect(second.accepted).toBe(false);
    expect(notices()).toEqual([noAnswer]);
    expect(sent()).toEqual([20, 70, 80]);
    expect(grid()).toBe(70);
  });

  it('gives back the edit made between an applied import and a lost one', async () => {
    const { swallowNext, startImport, edit, drop, reconnect, grid, sent, collections } = await importOverQueuedEdit();
    collections.A.Map = copyOf(mapping(70));
    swallowNext();
    edit(50);
    swallowNext();
    const second = startImport(80);
    drop();
    await reconnect();
    expect(second.accepted).toBe(false);
    expect(sent()).toEqual([20, 70, 50, 80, 50]);
    expect(grid()).toBe(50);
  });

  it('fails when the connection drops after OBS changed scenes without answering', async () => {
    const { obs, outcome, drop, notices, noAnswer, discarded } = await importOverQueuedEdit();
    obs.startCollectionChange();
    obs.finishCollectionChange();
    await settle();
    expect(outcome.accepted).toBeNull();
    drop();
    await settle();
    expect(outcome.accepted).toBe(false);
    expect(notices()).toEqual([discarded, noAnswer]);
  });

  it('tells why the check itself failed and tries again at the next reconnect', async () => {
    const { obs, outcome, drop, reconnect, notices, noAnswer } = await importOverQueuedEdit();
    drop();
    obs.getMapping.mockResolvedValueOnce({ ok: false, error: 'no vendor', transport: true });
    await reconnect();
    expect(outcome.accepted).toBeNull();
    expect(notices()).toEqual(['no vendor']);
    drop();
    await reconnect();
    expect(outcome.accepted).toBe(false);
    expect(notices()).toEqual(['no vendor', noAnswer]);
  });

  it('does not put a displaced edit back over a newer import', async () => {
    const { obs, startImport, collections, grid } = await importOverQueuedEdit();
    const second = startImport(80);
    await settle();
    expect(second.accepted).toBe(true);
    expect(collections.A.Map.grid.size).toBe(80);
    expect(grid()).toBe(80);
    obs.dropSocket();
    await settle(RETRY_MS);
    expect(collections.A.Map.grid.size).toBe(80);
    expect(grid()).toBe(80);
  });
});
