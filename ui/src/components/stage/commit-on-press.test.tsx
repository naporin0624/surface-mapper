// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Provider } from 'jotai';
import { useReducer } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reducer, type Action, type UiAction } from '../../editor/reducer';
import { emptySelection, initialEditorState, type EditorState } from '../../editor/state';
import { mapOf, surf, withMask } from '../../geometry/fixtures';
import type { ObsClient } from '../../obs/client';
import { Inspector } from '../inspector';
import { Stage } from '.';

const RECT = { left: -240, top: -240, width: 2400, height: 1560 } as DOMRect;
const PRESSES = [
  { place: 'the selected surface', selector: 'polygon' },
  { place: 'a corner of it', selector: '[data-corner="0"]' },
  { place: 'another surface', selector: 'g + g > polygon' },
  { place: 'the background', selector: '[data-background]' },
] as const;

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    },
  );
  vi.spyOn(SVGSVGElement.prototype, 'getBoundingClientRect').mockReturnValue(RECT);
  Object.assign(SVGSVGElement.prototype, { setPointerCapture: vi.fn(), hasPointerCapture: () => false });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const selectedA = (): EditorState => ({
  ...initialEditorState({ ...mapOf(surf('a', 0, 0, 100, 100), surf('b', 500, 0, 100, 100)), grid: { size: 1000 } }),
  selection: { ...emptySelection(), surfaceIds: ['a'] },
});

const renderEditor = (initial: EditorState) => {
  const latest = { state: initial };
  const Harness = () => {
    const [state, send] = useReducer(reducer, initial);
    latest.state = state;
    const dispatch = (a: UiAction): void => send(a as Action);
    return (
      <Provider>
        <Stage state={state} dispatch={dispatch} client={{} as ObsClient} online={false} />
        <Inspector mapping={state.mapping} selection={state.selection} shapeEdit={state.shapeEdit} inputs={[]} dispatch={dispatch} />
      </Provider>
    );
  };
  const { container } = render(<Harness />);
  const at = (selector: string): Element => {
    const el = container.querySelector(`svg ${selector}`);
    if (el === null) throw new Error(`nothing on the stage matches ${selector}`);
    return el;
  };
  return { at, surfaceA: () => latest.state.mapping.surfaces.find((s) => s.id === 'a'), state: () => latest.state };
};

const type = async (user: ReturnType<typeof userEvent.setup>, field: HTMLElement, text: string): Promise<void> => {
  await user.clear(field);
  await user.type(field, text);
};

const fieldIn = (group: string, name: string): HTMLElement => within(screen.getByRole('group', { name: group })).getByLabelText(name);

describe('a value typed in the inspector is committed by a press on the stage', () => {
  it.each(PRESSES)('keeps the name when $place is pressed', async ({ selector }) => {
    const user = userEvent.setup();
    const { at, surfaceA, state } = renderEditor(selectedA());
    await type(user, screen.getByRole('textbox', { name: '名前' }), 'abc');
    await user.pointer([{ keys: '[MouseLeft>]', target: at(selector) }, { keys: '[/MouseLeft]' }]);
    expect(surfaceA()?.name).toBe('abc');
    expect(state().past).toHaveLength(1);
  });

  it.each(PRESSES)('keeps the crop when $place is pressed', async ({ selector }) => {
    const user = userEvent.setup();
    const { at, surfaceA } = renderEditor(selectedA());
    await type(user, fieldIn('切り抜き', 'X'), '0.2');
    await user.pointer([{ keys: '[MouseLeft>]', target: at(selector) }, { keys: '[/MouseLeft]' }]);
    expect(surfaceA()?.crop.x).toBe(0.2);
  });

  it('keeps the name and moves the surface when the press becomes a drag', async () => {
    const user = userEvent.setup();
    const { at, surfaceA, state } = renderEditor(selectedA());
    await type(user, screen.getByRole('textbox', { name: '名前' }), 'abc');
    const target = at('polygon');
    // jsdom has no layout, so the snap radius is huge; Option turns snapping off
    await user.keyboard('{Alt>}');
    await user.pointer([
      { keys: '[MouseLeft>]', target, coords: { clientX: 50, clientY: 50 } },
      { target, coords: { clientX: 250, clientY: 350 } },
      { keys: '[/MouseLeft]', target },
    ]);
    expect(surfaceA()?.name).toBe('abc');
    expect(surfaceA()?.corners[0]).toEqual([200, 300]);
    expect(state().past).toHaveLength(2);
  });

  it('keeps a mask value when a mask handle is pressed', async () => {
    const user = userEvent.setup();
    const base = selectedA();
    const [a, b] = base.mapping.surfaces;
    if (a === undefined || b === undefined) throw new Error('no surfaces');
    const masked = { ...base.mapping, surfaces: [withMask(a, { type: 'ellipse', x: 0.2, y: 0.2, width: 0.5, height: 0.5 }), b] };
    const { at, surfaceA } = renderEditor({ ...base, mapping: masked, shapeEdit: { surfaceId: 'a', vertex: null } });
    await type(user, fieldIn('円', 'W'), '40');
    await user.pointer([{ keys: '[MouseLeft>]', target: at('[data-mask-body]') }, { keys: '[/MouseLeft]' }]);
    expect(surfaceA()?.mask).toMatchObject({ width: 0.4 });
  });
});
