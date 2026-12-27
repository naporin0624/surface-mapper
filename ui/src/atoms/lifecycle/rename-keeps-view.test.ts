import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mapping } from '../../model/mapping';
import { fakeObs, mapping, withCollections, type Collections } from '../../test/fake-obs';
import { recordNotices } from '../../test/notices';
import { buildStore, settle } from '../../test/store-harness';
import { collapsedGroupsAtom, toggleCollapsedAtom } from '../layers';
import { selectSourceAtom } from '../session';
import { chooseUnderlayAtom, currentUnderlayAtom, loadUnderlayAtom, removeUnderlayAtom, underlayDepsAtom, underlayKeyAtom } from '../underlay';
import { lifecycleAtom } from '.';

const noop = (): void => undefined;
const png = (name: string): File => new File(['x'], name, { type: 'image/png' });

/** `Map` selected next to `Other`; the underlay follows the selection as UnderlayControls makes it. */
const opened = async () => {
  const sources: Record<string, Mapping> = { Map: mapping(10), Other: mapping(20) };
  const collections: Collections = { A: sources, B: { Map: mapping(30) } };
  const obs = fakeObs(mapping(10));
  const world = withCollections(obs, collections, 'A');
  const { store } = buildStore(obs);
  const checks = { gate: Promise.resolve() };
  store.set(underlayDepsAtom, {
    ...store.get(underlayDepsAtom),
    canShow: async () => {
      await checks.gate;
      return true;
    },
  });
  const notices = recordNotices(store);
  store.sub(lifecycleAtom, noop);
  store.sub(collapsedGroupsAtom, noop);
  store.sub(underlayKeyAtom, () => void store.set(loadUnderlayAtom, store.get(underlayKeyAtom)));
  await settle();
  const select = async (name: string): Promise<void> => {
    store.set(selectSourceAtom, name);
    await settle();
  };
  await select('Map');
  const choose = async (name: string): Promise<void> => {
    const key = store.get(underlayKeyAtom);
    if (key !== null) await store.set(chooseUnderlayAtom, key, png(name));
  };
  const shown = (): string | null => {
    const underlay = store.get(currentUnderlayAtom);
    return underlay?.kind === 'image' && underlay.blob instanceof File ? underlay.blob.name : null;
  };
  /** OBS 31 announces only the end of a rename. */
  const renameCollection = async (from: string, to: string): Promise<void> => {
    collections[to] = collections[from] ?? {};
    delete collections[from];
    world.moveTo(to);
    obs.finishCollectionChange();
    await settle();
  };
  return {
    obs,
    store,
    world,
    sources,
    notices,
    checks,
    select,
    choose,
    shown,
    renameCollection,
    collapse: (id: string): void => store.set(toggleCollapsedAtom, id),
    collapsed: (): string[] => [...store.get(collapsedGroupsAtom)],
    rename: async (from: string, to: string): Promise<void> => {
      world.rename(from, to);
      await settle();
    },
    /** As after the dock was closed: only what was stored is left. */
    reload: async (): Promise<void> => {
      await store.set(loadUnderlayAtom, null);
      await store.set(loadUnderlayAtom, store.get(underlayKeyAtom));
    },
  };
};

type Made = Awaited<ReturnType<typeof opened>>;

const renames: [string, (made: Made) => Promise<void>][] = [
  ['the Mapping', (made) => made.rename('Map', 'Wall')],
  ['the scene collection', (made) => made.renameCollection('A', 'Renamed')],
];

describe('the underlay and the collapsed groups', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each(renames)('stay after %s is renamed', async (_name, rename) => {
    const made = await opened();
    await made.choose('a.png');
    made.collapse('g1');
    await rename(made);
    expect(made.shown()).toBe('a.png');
    expect(made.collapsed()).toEqual(['g1']);
    await made.reload();
    expect(made.shown()).toBe('a.png');
    expect(made.notices()).toEqual([]);
  });

  it.each(renames)('are saved under the new name when a file was still being checked as %s was renamed', async (_name, rename) => {
    const made = await opened();
    const gate = Promise.withResolvers<void>();
    made.checks.gate = gate.promise;
    const choosing = made.choose('slow.png');
    await rename(made);
    gate.resolve();
    await choosing;
    expect(made.shown()).toBe('slow.png');
    await made.reload();
    expect(made.shown()).toBe('slow.png');
  });

  it('are not left to a new Mapping of the old name', async () => {
    const made = await opened();
    await made.choose('a.png');
    made.collapse('g1');
    await made.rename('Map', 'Wall');
    made.sources['Map'] = mapping(40);
    await made.select('Map');
    expect(made.shown()).toBeNull();
    expect(made.collapsed()).toEqual([]);
  });

  it('follow a Mapping that is not selected', async () => {
    const made = await opened();
    await made.choose('a.png');
    made.collapse('g1');
    await made.select('Other');
    await made.rename('Map', 'Wall');
    expect(made.shown()).toBeNull();
    await made.select('Wall');
    expect(made.shown()).toBe('a.png');
    expect(made.collapsed()).toEqual(['g1']);
  });

  it.each([
    ['its own', 'a.png', ['g1']],
    ['nothing when it has none', null, []],
  ])('replace what an earlier Mapping left under the new name with %s', async (_name, own, groups) => {
    const made = await opened();
    await made.select('Other');
    await made.choose('leftover.png');
    made.collapse('g9');
    await made.select('Map');
    if (own !== null) await made.choose(own);
    groups.forEach(made.collapse);
    delete made.sources['Other'];
    await made.rename('Map', 'Other');
    expect(made.shown()).toBe(own);
    expect(made.collapsed()).toEqual(groups);
    await made.reload();
    expect(made.shown()).toBe(own);
  });

  it('follow a Mapping that is not selected through several names', async () => {
    const made = await opened();
    await made.choose('a.png');
    await made.select('Other');
    await made.rename('Map', 'Wall');
    await made.rename('Wall', 'Floor');
    await made.select('Floor');
    expect(made.shown()).toBe('a.png');
  });

  it('are shown when the list has the new name before the rename is announced', async () => {
    const made = await opened();
    await made.choose('a.png');
    delete made.sources['Map'];
    delete made.sources['Other'];
    made.sources['Wall'] = mapping(10);
    made.obs.changeInventory();
    await settle();
    await made.select('Wall');
    expect(made.shown()).toBeNull();
    made.obs.renameInput('Map', 'Wall');
    await settle();
    expect(made.shown()).toBe('a.png');
  });

  it('of a leftover go at once, before a list arrives', async () => {
    const made = await opened();
    await made.select('Other');
    await made.choose('leftover.png');
    delete made.sources['Other'];
    made.world.rename('Map', 'Other');
    expect(made.shown()).toBeNull();
    await settle();
    expect(made.shown()).toBeNull();
  });

  it('stay in the collection that was left when a rename arrives before the list of the new one', async () => {
    const made = await opened();
    await made.choose('a.png');
    made.world.switchTo('B');
    made.obs.renameInput('Map', 'Wall');
    await settle();
    made.world.switchTo('A');
    await settle();
    await made.select('Map');
    expect(made.shown()).toBe('a.png');
  });

  it('stay removed when the removal came after a file still being checked', async () => {
    const made = await opened();
    await made.choose('a.png');
    const gate = Promise.withResolvers<void>();
    made.checks.gate = gate.promise;
    const choosing = made.choose('slow.png');
    await made.store.set(removeUnderlayAtom);
    await made.rename('Map', 'Wall');
    gate.resolve();
    await choosing;
    expect(made.shown()).toBeNull();
    await made.reload();
    expect(made.shown()).toBeNull();
  });

  it('stay with the Mapping of the same name in another collection', async () => {
    const made = await opened();
    await made.choose('a.png');
    made.world.switchTo('B');
    await settle();
    await made.select('Map');
    await made.rename('Map', 'Wall');
    expect(made.shown()).toBeNull();
    made.world.switchTo('A');
    await settle();
    await made.select('Map');
    expect(made.shown()).toBe('a.png');
  });
});
