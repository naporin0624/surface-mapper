// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Provider } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { useReducer } from 'react';
import { initialMask } from '../../editor/mask-edit';
import { reducer, type UiAction } from '../../editor/reducer';
import { initialEditorState, type ShapeEdit } from '../../editor/state';
import { mapOf, surf } from '../../geometry/fixtures';
import { jaNaming } from '../../test/naming';
import type { Mask, Surface } from '../../model/mapping';
import { Stage } from '../stage';
import type { ObsClient } from '../../obs/client';
import { MaskFields } from '.';

afterEach(cleanup);

const withMask = (mask: Mask | undefined): Surface => ({ ...surf('a', 0, 0, 500, 500), ...(mask === undefined ? {} : { mask }) });

const mount = (mask: Mask | undefined, shapeEdit: ShapeEdit | null = null) => {
  const dispatch = vi.fn();
  render(<MaskFields surface={withMask(mask)} shapeEdit={shapeEdit} dispatch={dispatch} />);
  return dispatch;
};

const ellipse: Mask = { type: 'ellipse', x: 0.1, y: 0.2, width: 0.5, height: 0.4 };
const polygon: Mask = initialMask('polygon');

describe('MaskFields', () => {
  it('sends an initial ellipse when 円 is chosen', () => {
    const dispatch = mount(undefined);
    fireEvent.click(screen.getByRole('radio', { name: '円' }));
    expect(dispatch).toHaveBeenCalledWith({ type: 'setMask', surfaceId: 'a', mask: initialMask('ellipse') });
  });
  it('sends an initial polygon when 多角形 is chosen', () => {
    const dispatch = mount(undefined);
    fireEvent.click(screen.getByRole('radio', { name: '多角形' }));
    expect(dispatch).toHaveBeenCalledWith({ type: 'setMask', surfaceId: 'a', mask: initialMask('polygon') });
  });
  it('clears the mask when なし is chosen', () => {
    const dispatch = mount(ellipse);
    fireEvent.click(screen.getByRole('radio', { name: 'なし' }));
    expect(dispatch).toHaveBeenCalledWith({ type: 'setMask', surfaceId: 'a', mask: null });
  });
  it('keeps the drawn mask when its kind is clicked again', () => {
    const dispatch = mount(polygon);
    fireEvent.click(screen.getByRole('radio', { name: '多角形' }));
    expect(dispatch).not.toHaveBeenCalled();
  });
  it('converts an ellipse W entered in px back to a unit width', () => {
    const dispatch = mount(ellipse);
    const w = screen.getByLabelText('W');
    fireEvent.change(w, { target: { value: '500' } });
    fireEvent.blur(w);
    expect(dispatch).toHaveBeenCalledWith({ type: 'setMask', surfaceId: 'a', mask: { ...ellipse, width: 1 } });
  });
  it('shows ellipse fields in px', () => {
    mount(ellipse);
    expect((screen.getByLabelText('W') as HTMLInputElement).value).toBe('250');
  });
});

describe('MaskFields fields', () => {
  it('ignores a zero ellipse width', () => {
    const dispatch = mount(ellipse);
    const w = screen.getByLabelText('W');
    fireEvent.change(w, { target: { value: '0' } });
    fireEvent.blur(w);
    expect(dispatch).not.toHaveBeenCalled();
  });
  it('groups ellipse fields under the 円 name', () => {
    mount(ellipse);
    expect(within(screen.getByRole('group', { name: '円' })).getByLabelText('X')).toBeTruthy();
  });
  it('groups vertex fields under their heading', () => {
    mount(polygon, { surfaceId: 'a', vertex: 1 });
    expect(within(screen.getByRole('group', { name: '頂点 2' })).getByLabelText('X')).toBeTruthy();
  });
  it('ignores shape edit state of another surface', () => {
    mount(polygon, { surfaceId: 'other', vertex: 1 });
    expect(screen.queryByText('頂点 2')).toBeNull();
    expect(screen.queryByRole('button', { name: '編集を終える' })).toBeNull();
  });
  it('shows vertex fields only for a selected polygon vertex', () => {
    mount(polygon, { surfaceId: 'a', vertex: 1 });
    expect(screen.getByRole('group', { name: '頂点 2' })).toBeTruthy();
    expect((screen.getByLabelText('X') as HTMLInputElement).value).toBe('500');
  });
  it('hides vertex fields without a selected vertex', () => {
    mount(polygon, { surfaceId: 'a', vertex: null });
    expect(screen.queryByRole('group', { name: '頂点 1' })).toBeNull();
  });
  it('commits a vertex coordinate as a unit value', () => {
    const dispatch = mount(polygon, { surfaceId: 'a', vertex: 0 });
    const x = screen.getByLabelText('X');
    fireEvent.change(x, { target: { value: '250' } });
    fireEvent.blur(x);
    const call = dispatch.mock.calls[0]?.[0] as { mask: { points: number[][] } };
    expect(call.mask.points[0]).toEqual([0.5, 0]);
  });
});

describe('MaskFields exact commits', () => {
  const mountOdd = (mask: Mask, shapeEdit: ShapeEdit | null = null) => {
    const dispatch = vi.fn();
    render(<MaskFields surface={{ ...surf('a', 0, 0, 333, 333), mask }} shapeEdit={shapeEdit} dispatch={dispatch} />);
    return dispatch;
  };
  const sent = (dispatch: ReturnType<typeof vi.fn>): Mask | undefined => (dispatch.mock.calls[0]?.[0] as { mask: Mask } | undefined)?.mask;
  it('changes only the edited ellipse value', () => {
    const odd: Mask = { type: 'ellipse', x: 0.1, y: 0.7, width: 0.3, height: 0.9 };
    const dispatch = mountOdd(odd);
    const w = screen.getByLabelText('W');
    fireEvent.change(w, { target: { value: '200' } });
    fireEvent.blur(w);
    const mask = sent(dispatch);
    expect(mask?.type === 'ellipse' ? [mask.x, mask.y, mask.height] : []).toEqual([0.1, 0.7, 0.9]);
  });
  it('changes only the edited vertex', () => {
    const odd: Mask = {
      type: 'polygon',
      points: [
        [0.7, 0.1],
        [0.1, 0.9],
        [0.9, 0.3],
      ],
    };
    const dispatch = mountOdd(odd, { surfaceId: 'a', vertex: 0 });
    const x = screen.getByLabelText('X');
    fireEvent.change(x, { target: { value: '100' } });
    fireEvent.blur(x);
    const mask = sent(dispatch);
    const points = mask?.type === 'polygon' ? mask.points : [];
    expect(points[0]?.[1]).toBe(0.1);
    expect(points.slice(1)).toEqual([
      [0.1, 0.9],
      [0.9, 0.3],
    ]);
  });
});

describe('MaskFields edit button', () => {
  it('disables the edit button without a mask', () => {
    mount(undefined);
    expect((screen.getByRole('button', { name: '形を編集' }) as HTMLButtonElement).disabled).toBe(true);
  });
  it('enters shape edit', () => {
    const dispatch = mount(ellipse);
    fireEvent.click(screen.getByRole('button', { name: '形を編集' }));
    expect(dispatch).toHaveBeenCalledWith({ type: 'enterShapeEdit', surfaceId: 'a' });
  });
  it('exits shape edit with 編集を終える', () => {
    const dispatch = mount(ellipse, { surfaceId: 'a', vertex: null });
    fireEvent.click(within(document.body).getByRole('button', { name: '編集を終える' }));
    expect(dispatch).toHaveBeenCalledWith({ type: 'exitShapeEdit' });
  });
});

describe('MaskFields vertex picked while typing', () => {
  it('drops the draft instead of sending it to the other vertex', () => {
    const dispatch = vi.fn();
    const at = (vertex: number) => <MaskFields surface={withMask(polygon)} shapeEdit={{ surfaceId: 'a', vertex }} dispatch={dispatch} />;
    const { rerender } = render(at(0));
    fireEvent.change(screen.getByLabelText('X'), { target: { value: '123' } });
    rerender(at(1));
    fireEvent.blur(screen.getByLabelText('X'));
    expect(dispatch).not.toHaveBeenCalled();
    expect(screen.getByLabelText<HTMLInputElement>('X').value).not.toBe('123');
  });
});

describe('MaskFields ellipse range', () => {
  it.each(['W', 'H'])('ties the visible range to %s', (name) => {
    mount(ellipse);
    const range = screen.getByText('W・H: 0 より大きい値');
    expect(screen.getByRole('spinbutton', { name }).getAttribute('aria-describedby')).toBe(range.id);
  });
  it('leaves X and Y, which take any number, without a range', () => {
    mount(ellipse);
    expect(screen.getByRole('spinbutton', { name: 'X' }).getAttribute('aria-describedby')).toBeNull();
  });
});

describe('MaskFields on a flat surface', () => {
  const vertex: ShapeEdit = { surfaceId: 'a', vertex: 0 };
  const mountSized = (mask: Mask, width: number, height: number, shapeEdit: ShapeEdit | null) =>
    render(<MaskFields surface={{ ...surf('a', 0, 0, width, height), mask }} shapeEdit={shapeEdit} dispatch={vi.fn()} />);
  const disabled = (name: string): boolean => screen.getByRole<HTMLInputElement>('spinbutton', { name }).disabled;

  it('disables only vertex X at width 0', () => {
    mountSized(polygon, 0, 500, vertex);
    expect([disabled('X'), disabled('Y')]).toEqual([true, false]);
  });
  it('disables only vertex Y at height 0', () => {
    mountSized(polygon, 500, 0, vertex);
    expect([disabled('X'), disabled('Y')]).toEqual([false, true]);
  });
  it('disables only the ellipse X and W at width 0', () => {
    mountSized(ellipse, 0, 500, null);
    expect(['X', 'W', 'Y', 'H'].map(disabled)).toEqual([true, true, false, false]);
  });
  it('disables only the ellipse Y and H at height 0', () => {
    mountSized(ellipse, 500, 0, null);
    expect(['X', 'W', 'Y', 'H'].map(disabled)).toEqual([false, false, true, true]);
  });
});

const Editor = () => {
  const initial = { ...initialEditorState(mapOf(withMask(polygon))), selection: { surfaceIds: ['a'], groupIds: [], corner: null }, shapeEdit: { surfaceId: 'a', vertex: null } };
  const [state, send] = useReducer(reducer, initial);
  const dispatch = (a: UiAction): void => send(a.type === 'addSurface' || a.type === 'duplicateSelected' || a.type === 'group' ? { ...a, naming: jaNaming } : a);
  const surface = state.mapping.surfaces[0];
  return (
    <Provider>
      <Stage state={state} dispatch={dispatch} client={{} as ObsClient} online={false} />
      {surface === undefined ? null : <MaskFields surface={surface} shapeEdit={state.shapeEdit} dispatch={dispatch} />}
      <button type="button" onClick={() => send({ type: 'undo' })}>
        undo
      </button>
    </Provider>
  );
};

const stubResizeObserver = (): void => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    },
  );
};

const picker = (): HTMLElement => screen.getByRole('button', { name: /頂点$/ });
const vertexHandles = (): number => document.querySelectorAll('[data-vertex]').length;

const choose = async (name: string) => {
  const user = userEvent.setup();
  render(<Editor />);
  picker().focus();
  await user.keyboard('{Enter}');
  expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['頂点 1', '頂点 2', '頂点 3', '頂点 4']);
  await user.click(screen.getByRole('option', { name }));
  return user;
};

describe('MaskFields vertex picker', () => {
  beforeEach(stubResizeObserver);

  it('shows the chosen vertex and keeps the focus on the picker', async () => {
    await choose('頂点 3');
    expect(within(screen.getByRole('group', { name: '頂点 3' })).getByLabelText<HTMLInputElement>('X').value).toBe('500');
    await waitFor(() => expect(document.activeElement).toBe(picker()));
  });

  it('lets Delete on the stage remove the chosen vertex', async () => {
    const user = await choose('頂点 3');
    screen.getByRole('application').focus();
    await user.keyboard('{Delete}');
    expect(vertexHandles()).toBe(3);
    expect(screen.queryByRole('group', { name: '頂点 3' })).toBeNull();
    expect(picker().textContent).toContain('頂点を選択');
  });

  it('asks to choose while no vertex is chosen', () => {
    render(<Editor />);
    expect(picker().textContent).toContain('頂点を選択');
  });

  it.each([
    ['outside the shape edit', polygon, null],
    ['for an ellipse', ellipse, { surfaceId: 'a', vertex: null }],
  ])('is absent %s', (_name, mask, shapeEdit) => {
    mount(mask, shapeEdit);
    expect(screen.queryByRole('button', { name: /頂点/ })).toBeNull();
  });
});

describe('MaskFields vertex add and undo', () => {
  beforeEach(stubResizeObserver);

  it('takes an added vertex away again with one undo', async () => {
    const user = await choose('頂点 2');
    await user.click(screen.getByRole('button', { name: '頂点を足す' }));
    expect(vertexHandles()).toBe(5);
    expect(picker().textContent).toContain('頂点 3');
    await user.click(screen.getByRole('button', { name: 'undo' }));
    expect(vertexHandles()).toBe(4);
  });
});

describe('MaskFields vertex nudged on the stage', () => {
  beforeEach(stubResizeObserver);

  it('lets the arrow keys on the stage move the chosen vertex', async () => {
    const user = await choose('頂点 1');
    screen.getByRole('application').focus();
    await user.keyboard('{ArrowRight}{Shift>}{ArrowDown}{/Shift}');
    const field = (name: string): string => screen.getByRole<HTMLInputElement>('spinbutton', { name }).value;
    expect([field('X'), field('Y')]).toEqual(['1', '10']);
  });
});

describe('MaskFields flat surface', () => {
  const flat = (width: number, height: number, mask: Mask, shapeEdit: ShapeEdit | null = null) => {
    render(<MaskFields surface={{ ...surf('a', 0, 0, width, height), mask }} shapeEdit={shapeEdit} dispatch={vi.fn()} />);
  };
  const describedBy = (label: string): string =>
    (screen.getByLabelText(label).getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(' / ');

  it('tells why X and W are disabled while the width is 0', () => {
    flat(0, 500, ellipse);
    expect(describedBy('X')).toBe('幅が 0 の間は X と W を変えられません');
    expect(describedBy('W')).toContain('幅が 0 の間は X と W を変えられません');
    expect(describedBy('W')).toContain('W・H: 0 より大きい値');
    expect(describedBy('Y')).toBe('');
  });
  it('tells why Y and H are disabled while the height is 0', () => {
    flat(500, 0, ellipse);
    expect(describedBy('Y')).toBe('高さが 0 の間は Y と H を変えられません');
    expect(describedBy('H')).toContain('高さが 0 の間は Y と H を変えられません');
    expect(describedBy('X')).toBe('');
  });
  it('names only the vertex field that is disabled', () => {
    flat(0, 500, polygon, { surfaceId: 'a', vertex: 0 });
    expect(describedBy('X')).toBe('幅が 0 の間は X を変えられません');
    expect(describedBy('Y')).toBe('');
  });
  it('names only Y for a vertex while the height is 0', () => {
    flat(500, 0, polygon, { surfaceId: 'a', vertex: 0 });
    expect(describedBy('Y')).toBe('高さが 0 の間は Y を変えられません');
  });
  it('shows no hint for a surface with both sides', () => {
    flat(500, 500, ellipse);
    expect(screen.queryByText(/が 0 の間は/)).toBeNull();
  });
});

describe('MaskFields shape by keyboard', () => {
  const drawn: Mask = {
    type: 'polygon',
    points: [
      [0, 0],
      [1, 0.2],
      [0.3, 1],
    ],
  };
  const radio = (name: string) => screen.getByRole('radio', { name });
  const focusPolygon = () => {
    const dispatch = mount(drawn);
    radio('多角形').focus();
    return { user: userEvent.setup(), dispatch };
  };

  it('only moves the focus with the arrow keys, keeping the drawn polygon', async () => {
    const { user, dispatch } = focusPolygon();
    await user.keyboard('{ArrowLeft}');
    expect(document.activeElement).toBe(radio('円'));
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(radio('多角形'));
    expect(dispatch).not.toHaveBeenCalled();
  });
  it.each([
    ['Space', ' '],
    ['Enter', '{Enter}'],
  ])('chooses the focused kind with %s', async (_, key) => {
    const { user, dispatch } = focusPolygon();
    await user.keyboard('{ArrowLeft}');
    await user.keyboard(key);
    expect(dispatch.mock.calls).toEqual([[{ type: 'setMask', surfaceId: 'a', mask: initialMask('ellipse') }]]);
  });
});

describe('MaskFields section', () => {
  const section = () => within(screen.getByRole('group', { name: '形' }));

  it('names the group that holds the kind, the edit button and the vertex fields', () => {
    mount(polygon, { surfaceId: 'a', vertex: 1 });
    expect(section().getAllByRole('radio')).toHaveLength(3);
    expect(section().getByRole('button', { name: '編集を終える' })).toBeTruthy();
    expect(section().getByRole('group', { name: '頂点 2' })).toBeTruthy();
  });
  it('holds the ellipse fields too', () => {
    mount(ellipse);
    expect(section().getByRole('group', { name: '円' })).toBeTruthy();
  });
});

const chosen = (vertex: number | null): ShapeEdit => ({ surfaceId: 'a', vertex });
const add = (): HTMLElement => screen.getByRole('button', { name: '頂点を足す' });
const remove = (): HTMLElement => screen.getByRole('button', { name: '頂点を削除' });

describe('MaskFields vertex buttons', () => {
  const added = (index: number, points: [number, number][]) => [[{ type: 'setMask', surfaceId: 'a', mask: { type: 'polygon', points } }], [{ type: 'selectVertex', index }]];

  it('adds the midpoint to the next vertex and selects it', async () => {
    const dispatch = mount(polygon, chosen(1));
    await userEvent.setup().click(add());
    expect(dispatch.mock.calls).toEqual(
      added(2, [
        [0, 0],
        [1, 0],
        [1, 0.5],
        [1, 1],
        [0, 1],
      ]),
    );
  });
  it('wraps from the last vertex to the first', async () => {
    const dispatch = mount(polygon, chosen(3));
    await userEvent.setup().click(add());
    expect(dispatch.mock.calls).toEqual(
      added(4, [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
        [0, 0.5],
      ]),
    );
  });
  it('removes the chosen vertex', async () => {
    const dispatch = mount(polygon, chosen(1));
    await userEvent.setup().click(remove());
    expect(dispatch.mock.calls).toEqual([[{ type: 'removeSelected' }]]);
  });
  it.each(['{Enter}', ' '])('is pressed from the keyboard with "%s"', async (key) => {
    const dispatch = mount(polygon, chosen(1));
    const user = userEvent.setup();
    remove().focus();
    await user.keyboard(key);
    expect(dispatch.mock.calls).toEqual([[{ type: 'removeSelected' }]]);
  });
});

describe('MaskFields unavailable vertex buttons', () => {
  const polygonOf = (count: number): Mask => ({ type: 'polygon', points: Array.from({ length: count }, (_, i): [number, number] => [i / count, (i % 2) / 2]) });

  it.each([
    { when: 'no vertex is chosen', count: 4, vertex: null, button: add, reason: '頂点を選択' },
    { when: 'no vertex is chosen', count: 4, vertex: null, button: remove, reason: '頂点を選択' },
    { when: 'none is chosen at the minimum', count: 3, vertex: null, button: remove, reason: '頂点を選択' },
    { when: 'none is chosen at the maximum', count: 64, vertex: null, button: add, reason: '頂点を選択' },
    { when: 'the polygon is full', count: 64, vertex: 0, button: add, reason: '頂点は 64 個までです' },
    { when: 'the polygon is a triangle', count: 3, vertex: 0, button: remove, reason: '頂点は 3 個より減らせません' },
  ])('says why it cannot run and ignores presses when $when', async ({ count, vertex, button, reason }) => {
    const dispatch = mount(polygonOf(count), chosen(vertex));
    const user = userEvent.setup();
    const blocked = button();
    expect([blocked.getAttribute('aria-disabled'), blocked.hasAttribute('disabled')]).toEqual(['true', false]);
    expect(screen.getByRole('button', { description: reason, name: blocked.getAttribute('aria-label') ?? '' })).toBe(blocked);
    blocked.focus();
    expect(document.activeElement).toBe(blocked);
    await user.keyboard('{Enter}');
    await user.click(blocked);
    expect(dispatch).not.toHaveBeenCalled();
  });
  it('can still add to a triangle and remove from a full polygon', () => {
    mount(polygonOf(3), chosen(0));
    expect(add().getAttribute('aria-disabled')).toBeNull();
    cleanup();
    mount(polygonOf(64), chosen(0));
    expect(remove().getAttribute('aria-disabled')).toBeNull();
  });
});
