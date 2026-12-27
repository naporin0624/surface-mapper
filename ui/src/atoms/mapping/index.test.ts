import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LayerNode } from '../../model/mapping';
import type { Action } from '../../editor/reducer';
import { gn, groupOf, mapOf, sn, surf } from '../../geometry/fixtures';
import { fakeObs, mapping, withCollections, type Collections, type FakeObs } from '../../test/fake-obs';
import { collapsedGroupsAtom, toggleCollapsedAtom } from '../layers';
import { lifecycleAtom } from '../lifecycle';
import { connectAtom, selectedSourceAtom, selectSourceAtom } from '../session';
import { localeAtom } from '../../i18n/locale';
import { messagesAtom } from '../../i18n/messages-atom';
import { recordNotices, shownNotices } from '../../test/notices';
import { buildStore, settle } from '../../test/store-harness';
import { activateMappingAtom, dispatchAtom, groupSelectionAtom, hasLiveEditorAtom, importAtom, importTargetAtom, mappingViewAtom, overlayEnabledAtom, retryLoadAtom } from '.';

const noop = (): void => undefined;

const mounted = async (obs: FakeObs) => {
  const built = buildStore(obs);
  built.store.sub(lifecycleAtom, noop);
  built.store.sub(selectedSourceAtom, noop);
  await settle();
  built.store.set(selectSourceAtom, 'Map');
  return built;
};

const gridOf = (view: unknown): number | undefined => (view as { editor?: { mapping: { grid: { size: number } } } } | null)?.editor?.mapping.grid.size;

describe('mapping hybrid atoms', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns the single-fetch promise before the session opens, a plain value after', async () => {
    const obs = fakeObs(mapping(10));
    const { store } = await mounted(obs);
    store.sub(mappingViewAtom, noop);
    const first = store.get(mappingViewAtom);
    expect(first).toBeInstanceOf(Promise);
    expect(gridOf(await first)).toBe(10);
    await store.set(activateMappingAtom);
    const live = store.get(mappingViewAtom);
    expect(live).not.toBeInstanceOf(Promise);
    expect(gridOf(live)).toBe(10);
    expect(store.get(hasLiveEditorAtom)).toBe(true);
  });

  it('never returns a Promise for stream updates (local edit and remote change)', async () => {
    const obs = fakeObs(mapping(10));
    const { store } = await mounted(obs);
    store.sub(mappingViewAtom, noop);
    await store.get(mappingViewAtom);
    await store.set(activateMappingAtom);
    store.set(dispatchAtom, { type: 'setGrid', size: 20 });
    expect(store.get(mappingViewAtom)).not.toBeInstanceOf(Promise);
    expect(gridOf(store.get(mappingViewAtom))).toBe(20);
    await settle(100);
    obs.emit(mapping(30));
    await settle();
    expect(store.get(mappingViewAtom)).not.toBeInstanceOf(Promise);
    expect(gridOf(store.get(mappingViewAtom))).toBe(30);
  });

  it('does not fetch again when activating an already open source', async () => {
    const obs = fakeObs(mapping(10));
    const { store } = await mounted(obs);
    store.sub(mappingViewAtom, noop);
    await store.get(mappingViewAtom);
    await store.set(activateMappingAtom);
    await store.set(activateMappingAtom);
    expect(obs.getMapping).toHaveBeenCalledTimes(1);
  });

  it('rejects the single fetch on a plugin error and recovers through retry', async () => {
    const obs = fakeObs(mapping(10));
    obs.getMapping.mockResolvedValueOnce({ ok: false, error: 'down' });
    const { store } = await mounted(obs);
    store.sub(mappingViewAtom, noop);
    await expect(store.get(mappingViewAtom)).rejects.toThrow('down');
    store.set(retryLoadAtom);
    expect(gridOf(await store.get(mappingViewAtom))).toBe(10);
  });

  it('reflects the overlay flag from the stream', async () => {
    const obs = fakeObs(mapping(10));
    const { store } = await mounted(obs);
    store.sub(mappingViewAtom, noop);
    store.sub(overlayEnabledAtom, noop);
    await store.get(mappingViewAtom);
    await store.set(activateMappingAtom);
    expect(store.get(overlayEnabledAtom)).toBe(false);
  });

  it('shows sync errors in the toast atom', async () => {
    const obs = fakeObs(mapping(10));
    const { store } = await mounted(obs);
    store.sub(mappingViewAtom, noop);
    await store.get(mappingViewAtom);
    await store.set(activateMappingAtom);
    obs.setMapping.mockResolvedValueOnce({ ok: false, error: 'boom' });
    store.set(dispatchAtom, { type: 'setGrid', size: 20 });
    await settle(100);
    expect(shownNotices(store)).toEqual(['boom']);
  });
});

describe('reconnect and remount', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reloads a failed load once on reconnect, without Retry', async () => {
    const obs = fakeObs(mapping(10));
    obs.getMapping.mockResolvedValueOnce({ ok: false, error: 'socket closed' });
    const { store } = await mounted(obs);
    store.sub(mappingViewAtom, noop);
    await expect(store.get(mappingViewAtom)).rejects.toThrow('socket closed');
    obs.dropSocket();
    await settle(500);
    expect(obs.getMapping).toHaveBeenCalledTimes(2);
    expect(gridOf(await store.get(mappingViewAtom))).toBe(10);
  });

  it('does not reload on reconnect when the source is already open', async () => {
    const obs = fakeObs(mapping(10));
    const { store } = await mounted(obs);
    store.sub(mappingViewAtom, noop);
    await store.get(mappingViewAtom);
    await store.set(activateMappingAtom);
    obs.dropSocket();
    await settle(500);
    expect(obs.getMapping).toHaveBeenCalledTimes(2);
  });

  it('shows the live edits, not the cached load, after the stream resets and remounts', async () => {
    const obs = fakeObs(mapping(10));
    const { store } = await mounted(obs);
    const off = store.sub(mappingViewAtom, noop);
    await store.get(mappingViewAtom);
    await store.set(activateMappingAtom);
    store.set(dispatchAtom, { type: 'setGrid', size: 20 });
    off();
    expect(gridOf(store.get(mappingViewAtom))).toBe(20);
  });

  it('does not open a source the user already left while its load was pending', async () => {
    const obs = fakeObs(mapping(10));
    const release = Promise.withResolvers<void>();
    const reply = { ok: true, mapping: mapping(10), overlayEnabled: false } as const;
    obs.getMapping.mockImplementation(async () => {
      await release.promise;
      return reply;
    });
    const { store, instances } = await mounted(obs);
    store.sub(mappingViewAtom, noop);
    const pending = store.set(activateMappingAtom);
    store.set(selectSourceAtom, 'Other');
    release.resolve();
    await pending;
    expect(instances.sync.getState().source).toBeNull();
  });

  it('watches remote changes before the first load', async () => {
    const obs = fakeObs(mapping(10));
    const { store, instances } = buildStore(obs);
    const watch = vi.spyOn(instances.sync, 'watchRemote');
    const load = vi.spyOn(instances.sync, 'load');
    store.sub(lifecycleAtom, noop);
    store.sub(selectedSourceAtom, noop);
    await settle();
    store.set(selectSourceAtom, 'Map');
    store.sub(mappingViewAtom, noop);
    await store.get(mappingViewAtom);
    expect(load).toHaveBeenCalled();
    expect(watch.mock.invocationCallOrder[0]).toBeLessThan(load.mock.invocationCallOrder[0] ?? 0);
  });

  it('does not reject when activating after the selection moved to a failing source', async () => {
    const obs = fakeObs(mapping(10));
    const { store } = await mounted(obs);
    obs.getMapping.mockResolvedValueOnce({ ok: false, error: 'late' });
    store.set(selectSourceAtom, 'Other');
    await expect(store.set(activateMappingAtom)).resolves.toBeUndefined();
  });
});

describe('importAtom', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const opened = async (obs: FakeObs) => {
    const built = await mounted(obs);
    built.store.sub(mappingViewAtom, noop);
    await built.store.get(mappingViewAtom);
    await built.store.set(activateMappingAtom);
    return built;
  };

  it('reloads from the plugin after a successful import', async () => {
    const obs = fakeObs(mapping(10));
    const { store } = await opened(obs);
    const loads = obs.getMapping.mock.calls.length;
    await expect(store.set(importAtom, { source: 'Map', generation: 0, uuid: null, arrival: 0 }, mapping(40))).resolves.toBe(true);
    expect(obs.getMapping.mock.calls.length).toBe(loads + 1);
  });

  it('does not reload when the plugin refuses the import', async () => {
    const obs = fakeObs(mapping(10));
    const { store } = await opened(obs);
    const loads = obs.getMapping.mock.calls.length;
    obs.setMapping.mockResolvedValueOnce({ ok: false, error: 'nope' });
    await expect(store.set(importAtom, { source: 'Map', generation: 0, uuid: null, arrival: 0 }, mapping(40))).resolves.toBe(false);
    expect(obs.getMapping.mock.calls.length).toBe(loads);
  });

  it.each([
    ['another Mapping', { source: 'Other', generation: 0, uuid: null, arrival: 0 }],
    ['the same name in another scene collection', { source: 'Map', generation: 1, uuid: null, arrival: 0 }],
  ])('sends nothing and tells so when the target is %s', async (_name, target) => {
    const obs = fakeObs(mapping(10));
    const { store } = await opened(obs);
    await expect(store.set(importAtom, target, mapping(40))).resolves.toBe(false);
    expect(obs.setMapping).not.toHaveBeenCalled();
    expect(shownNotices(store)).toEqual([store.get(messagesAtom).errorImportTargetChanged]);
  });
});

describe('importAtom when the answer comes late', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Imports into Map; the plugin applies and answers it only when answer() is called. */
  const importing = async () => {
    const maps = { Map: mapping(10), Other: mapping(20) };
    const collections: Collections = { A: maps, B: { Map: mapping(50) } };
    const obs = fakeObs(mapping(10));
    const world = withCollections(obs, collections, 'A');
    const { store, instances } = await mounted(obs);
    store.sub(mappingViewAtom, noop);
    const open = async (name: string): Promise<void> => {
      store.set(selectSourceAtom, name);
      await store.set(activateMappingAtom);
    };
    const edit = async (size: number): Promise<void> => {
      store.set(dispatchAtom, { type: 'setGrid', size });
      await settle(100);
    };
    await open('Map');
    const pending = Promise.withResolvers<{ ok: true }>();
    obs.setMapping.mockImplementationOnce(() => pending.promise);
    const imported = store.set(importAtom, store.get(importTargetAtom)('Map'), mapping(70));
    const answer = async (): Promise<void> => {
      maps.Map = mapping(70);
      pending.resolve({ ok: true });
      await expect(imported).resolves.toBe(true);
    };
    const shown = () => {
      const { source, editor } = instances.sync.getState();
      return { source, grid: editor?.mapping.grid.size, undoable: editor?.past.length };
    };
    return { obs, world, store, open, edit, answer, shown };
  };

  it('keeps the history of the Mapping opened meanwhile, and shows the import on return', async () => {
    const { store, open, edit, answer, shown } = await importing();
    await open('Other');
    await edit(25);
    expect(shown()).toEqual({ source: 'Other', grid: 25, undoable: 1 });
    await answer();
    expect(shown()).toEqual({ source: 'Other', grid: 25, undoable: 1 });
    expect(shownNotices(store)).toEqual([]);
    await open('Map');
    expect(shown()).toEqual({ source: 'Map', grid: 70, undoable: 0 });
  });

  it('keeps the history of the same name in another scene collection', async () => {
    const { world, open, edit, answer, shown } = await importing();
    world.switchTo('B');
    await settle();
    await open('Map');
    await edit(55);
    expect(shown()).toEqual({ source: 'Map', grid: 55, undoable: 1 });
    await answer();
    expect(shown()).toEqual({ source: 'Map', grid: 55, undoable: 1 });
  });

  it('shows the import when its Mapping was reopened before the answer', async () => {
    const { open, answer, shown } = await importing();
    await open('Other');
    await open('Map');
    expect(shown().grid).toBe(10);
    await answer();
    expect(shown()).toEqual({ source: 'Map', grid: 70, undoable: 0 });
  });

  it('shows the import on return when the newly selected Mapping never opened', async () => {
    const { obs, store, open, answer, shown } = await importing();
    obs.getMapping.mockImplementationOnce(() => new Promise(() => undefined));
    store.set(selectSourceAtom, 'Other');
    await answer();
    await open('Map');
    expect(shown()).toEqual({ source: 'Map', grid: 70, undoable: 0 });
  });
});

describe('groupSelectionAtom', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const opened = async () => {
    const nestedMap = { ...mapOf(surf('a', 0, 0), surf('b', 20, 0), surf('c', 40, 0)), groups: [groupOf('g-1')], layers: [sn('a'), gn('g-1', sn('b'), sn('c'))] };
    const { store, instances } = await mounted(fakeObs(nestedMap));
    store.sub(mappingViewAtom, noop);
    await store.get(mappingViewAtom);
    await store.set(activateMappingAtom);
    return { store, json: () => JSON.stringify(instances.sync.getState().editor?.mapping) };
  };
  const pick = (ids: string[]): Action => ({ type: 'select', selection: { surfaceIds: ids, groupIds: [], corner: null } });

  it('toasts the grouping problem in English when the locale is en', async () => {
    const { store } = await opened();
    store.set(localeAtom, 'en');
    store.set(dispatchAtom, pick(['a', 'b']));
    store.set(groupSelectionAtom);
    expect(shownNotices(store)).toEqual(['Select items from the same level']);
  });

  it('names new items in the locale of the store', async () => {
    const { store, json } = await opened();
    store.set(localeAtom, 'en');
    store.set(dispatchAtom, { type: 'addSurface', source: 'cam' });
    expect(json()).toContain('"name":"Surface 1"');
  });

  it('toasts once and leaves the mapping alone when parents differ', async () => {
    const { store, json } = await opened();
    store.set(dispatchAtom, pick(['a', 'b']));
    const before = json();
    const raised = recordNotices(store);
    store.set(groupSelectionAtom);
    expect(raised()).toEqual(['同じ階層のものを選んでください']);
    expect(json()).toBe(before);
  });
  it('does nothing, silently, with an empty selection', async () => {
    const { store, json } = await opened();
    const before = json();
    store.set(groupSelectionAtom);
    expect(shownNotices(store)).toEqual([]);
    expect(json()).toBe(before);
  });
  it('groups a valid selection', async () => {
    const { store, json } = await opened();
    store.set(dispatchAtom, pick(['b', 'c']));
    store.set(groupSelectionAtom);
    const after = JSON.parse(json()) as { groups: { id: string }[]; layers: unknown[] };
    expect(after.groups.map((g) => g.id)).toEqual(['g-1', 'g-2']);
    expect(after.layers).toEqual([sn('a'), gn('g-1', gn('g-2', sn('b'), sn('c')))]);
  });
  it('does nothing while dragging', async () => {
    const { store, json } = await opened();
    store.set(dispatchAtom, pick(['a', 'b']));
    store.set(dispatchAtom, { type: 'dragStart' });
    const before = json();
    store.set(groupSelectionAtom);
    expect(shownNotices(store)).toEqual([]);
    expect(json()).toBe(before);
  });
  it('does not group past the depth limit and leaves the mapping alone', async () => {
    const chain = Array.from({ length: 15 }, (_, i) => `g-${i + 1}`);
    const deep = {
      ...mapOf(surf('a', 0, 0)),
      groups: chain.map((id) => groupOf(id)),
      layers: [chain.reduceRight<LayerNode>((inner, id) => gn(id, inner), sn('a'))],
    };
    const { store, instances } = await mounted(fakeObs(deep));
    store.sub(mappingViewAtom, noop);
    await store.get(mappingViewAtom);
    await store.set(activateMappingAtom);
    store.set(dispatchAtom, pick(['a']));
    const before = JSON.stringify(instances.sync.getState().editor?.mapping);
    store.set(groupSelectionAtom);
    expect(shownNotices(store)).toEqual(['これ以上深い階層にはできません（16 階層まで）']);
    expect(JSON.stringify(instances.sync.getState().editor?.mapping)).toBe(before);
  });
});

describe('dispatchAtom collapsed groups', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('a deleted group is forgotten, so a new group with the same id starts expanded', async () => {
    const map = { ...mapOf(surf('a', 0, 0), surf('b', 20, 0)), groups: [groupOf('g-1')], layers: [gn('g-1', sn('a')), sn('b')] };
    const { store } = await mounted(fakeObs(map));
    store.sub(mappingViewAtom, noop);
    await store.get(mappingViewAtom);
    await store.set(activateMappingAtom);
    store.set(toggleCollapsedAtom, 'g-1');
    store.set(dispatchAtom, { type: 'select', selection: { surfaceIds: [], groupIds: ['g-1'], corner: null } });
    store.set(dispatchAtom, { type: 'removeSelected' });
    expect(store.get(collapsedGroupsAtom).size).toBe(0);
  });

  it('keeps the collapsed state of groups that still exist', async () => {
    const map = { ...mapOf(surf('a', 0, 0)), groups: [groupOf('g-1')], layers: [gn('g-1', sn('a'))] };
    const { store } = await mounted(fakeObs(map));
    store.sub(mappingViewAtom, noop);
    await store.get(mappingViewAtom);
    await store.set(activateMappingAtom);
    store.set(toggleCollapsedAtom, 'g-1');
    store.set(dispatchAtom, { type: 'setGrid', size: 20 });
    expect([...store.get(collapsedGroupsAtom)]).toEqual(['g-1']);
  });
});

describe('collapsed groups per Mapping', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const withGroups = (...ids: string[]) => ({ ...mapOf(), groups: ids.map((id) => groupOf(id)), layers: ids.map((id) => gn(id)) });

  const openWorld = async (collections: Collections) => {
    const obs = fakeObs(mapping(10));
    const world = withCollections(obs, collections, 'A');
    const { store } = await mounted(obs);
    store.sub(mappingViewAtom, noop);
    const collapsed = (): string[] => [...store.get(collapsedGroupsAtom)];
    const open = async (source: string): Promise<void> => {
      store.set(selectSourceAtom, source);
      await store.get(mappingViewAtom);
      await store.set(activateMappingAtom);
    };
    await open('Map');
    return { obs, world, store, collapsed, open };
  };

  it('leaves the same group id of another Mapping expanded, and is still there on return', async () => {
    const { store, collapsed, open } = await openWorld({ A: { Map: withGroups('g-1'), Wall: withGroups('g-1') } });
    store.set(toggleCollapsedAtom, 'g-1');
    await open('Wall');
    expect(collapsed()).toEqual([]);
    await open('Map');
    expect(collapsed()).toEqual(['g-1']);
  });

  it('survives an edit of a Mapping without that group', async () => {
    const { store, collapsed, open } = await openWorld({ A: { Map: withGroups('g-1'), Wall: withGroups() } });
    store.set(toggleCollapsedAtom, 'g-1');
    await open('Wall');
    store.set(dispatchAtom, { type: 'setGrid', size: 20 });
    await open('Map');
    expect(collapsed()).toEqual(['g-1']);
  });

  it('an edit made before the new selection has loaded forgets only ids of the Mapping still open', async () => {
    const { store, collapsed, open } = await openWorld({ A: { Map: withGroups('g-1'), Wall: withGroups('g-2') } });
    await open('Wall');
    store.set(toggleCollapsedAtom, 'g-2');
    await open('Map');
    store.set(selectSourceAtom, 'Wall');
    store.set(dispatchAtom, { type: 'setGrid', size: 20 });
    expect(collapsed()).toEqual(['g-2']);
  });

  it('separates Mappings of the same name in two scene collections', async () => {
    const { world, store, collapsed } = await openWorld({ A: { Map: withGroups('g-1') }, B: { Map: withGroups('g-1') } });
    store.set(toggleCollapsedAtom, 'g-1');
    world.switchTo('B');
    await settle(1000);
    expect(store.get(selectedSourceAtom)).toBe('Map');
    expect(collapsed()).toEqual([]);
    world.switchTo('A');
    await settle(1000);
    expect(collapsed()).toEqual(['g-1']);
  });

  it('separates Mappings of the same name in two OBS instances', async () => {
    const { store, collapsed } = await openWorld({ A: { Map: withGroups('g-1') } });
    store.set(toggleCollapsedAtom, 'g-1');
    store.set(connectAtom, { url: 'ws://other:4455', password: '' });
    await settle(1000);
    expect(store.get(selectedSourceAtom)).toBe('Map');
    expect(collapsed()).toEqual([]);
  });

  it('forgets a group that was deleted remotely while another Mapping was open', async () => {
    const collections: Collections = { A: { Map: withGroups('g-1', 'g-2'), Wall: withGroups() } };
    const { store, collapsed, open } = await openWorld(collections);
    store.set(toggleCollapsedAtom, 'g-1');
    store.set(toggleCollapsedAtom, 'g-2');
    await open('Wall');
    collections['A'] = { Map: withGroups('g-2'), Wall: withGroups() };
    await open('Map');
    store.set(dispatchAtom, { type: 'setGrid', size: 20 });
    expect(collapsed()).toEqual(['g-2']);
  });
});
