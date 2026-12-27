import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lifecycleAtom } from '../../atoms/lifecycle';
import { mapOf, surf } from '../../geometry/fixtures';
import { fakeObs } from '../../test/fake-obs';
import { buildStore, settle } from '../../test/store-harness';

const QUIET_MS = 3000;
const RETRY_MS = 5000;

/** The real wiring with `Map` open and surface `a` pressed on the stage. */
const pressed = async () => {
  const obs = fakeObs(mapOf(surf('a', 0, 0)));
  const { store, instances } = buildStore(obs);
  store.sub(lifecycleAtom, () => undefined);
  const { sync } = instances;
  await settle();
  sync.open('Map', await sync.load('Map'));
  await settle();
  sync.dispatch({ type: 'dragStart' });
  return {
    obs,
    editor: () => sync.getState().editor,
    move: (dx: number): void => sync.dispatch({ type: 'dragSurface', surfaceId: 'a', dx, dy: 0 }),
    release: (): void => sync.dispatch({ type: 'dragEnd' }),
    changeElsewhere: (size: number): void => {
      obs.plugin.mapping = { ...obs.plugin.mapping, grid: { size } };
      obs.emit(obs.plugin.mapping);
    },
  };
};

describe('a foreign change while a surface is pressed', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is shown on release without moving, and nothing is sent', async () => {
    const { obs, editor, release, changeElsewhere } = await pressed();
    changeElsewhere(77);
    release();
    expect(editor()?.mapping.grid.size).toBe(77);
    await settle(QUIET_MS);
    expect(editor()?.mapping).toEqual(obs.plugin.mapping);
    expect(obs.plugin.mapping.grid.size).toBe(77);
    expect(obs.setMapping).not.toHaveBeenCalled();
  });

  it('is replaced by a drag that moves after it', async () => {
    const { obs, editor, move, release, changeElsewhere } = await pressed();
    changeElsewhere(77);
    move(5);
    release();
    await settle(QUIET_MS);
    expect(obs.plugin.mapping.surfaces[0]?.corners[0]).toEqual([5, 0]);
    expect(obs.plugin.mapping.grid.size).not.toBe(77);
    expect(editor()?.mapping).toEqual(obs.plugin.mapping);
  });

  it.each([
    ['moved', [5]],
    ['came back', [5, -5]],
  ])('ends equal on both sides when it follows the last send of a drag that %s', async (_case, moves) => {
    const { obs, editor, move, release, changeElsewhere } = await pressed();
    for (const dx of moves) {
      move(dx);
      await settle(100);
    }
    changeElsewhere(77);
    release();
    await settle(QUIET_MS);
    expect(obs.plugin.mapping.grid.size).toBe(77);
    expect(editor()?.mapping).toEqual(obs.plugin.mapping);
  });

  it('ends equal on both sides when a drag comes back after it', async () => {
    const { obs, editor, move, release, changeElsewhere } = await pressed();
    move(5);
    await settle(100);
    changeElsewhere(77);
    move(-5);
    release();
    await settle(QUIET_MS);
    expect(editor()?.mapping).toEqual(obs.plugin.mapping);
  });
});

describe('a reconnect while a surface is dragged', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const movedThenDropped = async () => {
    const made = await pressed();
    made.move(5);
    await settle(100);
    made.obs.dropSocket();
    return made;
  };

  it('ends the drag when it loads another mapping, so later moves send nothing', async () => {
    const { obs, editor, move, release } = await movedThenDropped();
    const changed = mapOf(surf('a', 300, 0));
    obs.plugin.mapping = changed;
    await settle(RETRY_MS);
    expect(editor()).toMatchObject({ dragging: false, mapping: changed });
    obs.setMapping.mockClear();
    move(5);
    await settle(100);
    release();
    await settle(QUIET_MS);
    expect(obs.setMapping).not.toHaveBeenCalled();
    expect(editor()?.mapping).toEqual(changed);
    expect(editor()?.past).toEqual([]);
  });

  it('lets the drag go on as one undo step when the mapping stayed the same', async () => {
    const { obs, editor, move, release } = await movedThenDropped();
    await settle(RETRY_MS);
    expect(editor()?.dragging).toBe(true);
    move(5);
    release();
    await settle(QUIET_MS);
    expect(obs.plugin.mapping.surfaces[0]?.corners[0]).toEqual([10, 0]);
    expect(editor()?.mapping).toEqual(obs.plugin.mapping);
    expect(editor()?.past.map((m) => m.surfaces[0]?.corners[0])).toEqual([[0, 0]]);
  });
});
