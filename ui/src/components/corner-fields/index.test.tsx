// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Provider } from 'jotai';
import { useReducer } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initialMask } from '../../editor/mask-edit';
import { reducer, type UiAction } from '../../editor/reducer';
import { initialEditorState, type EditorState } from '../../editor/state';
import { mapOf, surf } from '../../geometry/fixtures';
import type { ObsClient } from '../../obs/client';
import { jaNaming } from '../../test/naming';
import { Inspector } from '../inspector';
import { Stage } from '../stage';

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    },
  );
  Object.assign(SVGSVGElement.prototype, { setPointerCapture: vi.fn(), hasPointerCapture: () => false });
});

afterEach(cleanup);

const surface = { ...surf('a', 10, 20, 100, 50), mask: initialMask('polygon') };

const selected = (patch: Partial<EditorState> = {}): EditorState => ({
  ...initialEditorState(mapOf(surface)),
  selection: { surfaceIds: ['a'], groupIds: [], corner: null },
  ...patch,
});

const Editor = ({ initial }: { initial: EditorState }) => {
  const [state, send] = useReducer(reducer, initial);
  const dispatch = (a: UiAction): void => send(a.type === 'addSurface' || a.type === 'duplicateSelected' || a.type === 'group' ? { ...a, naming: jaNaming } : a);
  return (
    <Provider>
      <Stage state={state} dispatch={dispatch} client={{} as ObsClient} online={false} />
      <Inspector mapping={state.mapping} selection={state.selection} shapeEdit={state.shapeEdit} inputs={[]} dispatch={dispatch} />
    </Provider>
  );
};

const mount = (patch?: Partial<EditorState>) => {
  render(<Editor initial={selected(patch)} />);
  return userEvent.setup();
};

const radios = () => within(screen.getByRole('radiogroup', { name: '角' }));
const radio = (name: string): HTMLElement => radios().getByRole('radio', { name });
const isChecked = (name: string): boolean => radio(name).getAttribute('aria-checked') === 'true';
const field = (group: string, label: string): HTMLInputElement => within(screen.getByRole('group', { name: group })).getByLabelText<HTMLInputElement>(label);
const stageHandles = (): number => document.querySelectorAll('rect[data-corner]').length;

describe('CornerFields', () => {
  it('offers なし and the four corners, with なし chosen and no X/Y', () => {
    mount();
    expect(
      radios()
        .getAllByRole('radio')
        .map((r) => r.textContent),
    ).toEqual(['なし', '左上', '右上', '右下', '左下']);
    expect(isChecked('なし')).toBe(true);
    expect(screen.queryByRole('group', { name: /の角$/ })).toBeNull();
  });

  it.each([
    ['左上', '10', '20'],
    ['右上', '110', '20'],
    ['右下', '110', '70'],
    ['左下', '10', '70'],
  ])('shows the position of %s and keeps the focus on it', async (name, x, y) => {
    const user = mount();
    await user.click(radio(name));
    expect([field(`${name}の角`, 'X').value, field(`${name}の角`, 'Y').value]).toEqual([x, y]);
    expect(document.activeElement).toBe(radio(name));
  });

  it('reflects the corner chosen on the stage', () => {
    mount({ selection: { surfaceIds: ['a'], groupIds: [], corner: { surfaceId: 'a', index: 2 } } });
    expect(isChecked('右下')).toBe(true);
  });

  it('selects the next corner with an arrow key and keeps the focus in the group', async () => {
    const user = mount();
    radio('なし').focus();
    await user.keyboard('{ArrowRight}');
    expect([isChecked('左上'), document.activeElement === radio('左上')]).toEqual([true, true]);
    await user.keyboard('{ArrowDown}');
    expect([isChecked('右上'), document.activeElement === radio('右上')]).toEqual([true, true]);
  });

  it('is chosen and changed with the keyboard only', async () => {
    const user = mount();
    radio('なし').focus();
    await user.keyboard('{ArrowRight}{ArrowRight}');
    await user.tab();
    expect(document.activeElement).toBe(field('右上の角', 'X'));
    await user.keyboard('{Control>}a{/Control}200{Enter}');
    expect(field('右上の角', 'X').value).toBe('200');
  });
});

describe('CornerFields beside the stage', () => {
  it('ends the shape edit when a corner is chosen', async () => {
    const user = mount({ shapeEdit: { surfaceId: 'a', vertex: 1 } });
    expect(stageHandles()).toBe(0);
    await user.click(radio('左上'));
    expect(screen.getByRole('button', { name: '形を編集' })).toBeTruthy();
    expect(stageHandles()).toBe(4);
    expect(document.activeElement).toBe(radio('左上'));
  });

  it('keeps the shape edit when なし is pressed', async () => {
    const user = mount({ shapeEdit: { surfaceId: 'a', vertex: 1 } });
    await user.click(radio('なし'));
    expect(screen.getByRole('button', { name: '編集を終える' })).toBeTruthy();
  });

  it('lets the arrow keys on the stage move the chosen corner', async () => {
    const user = mount();
    await user.click(radio('右下'));
    screen.getByRole('application').focus();
    await user.keyboard('{ArrowRight}{Shift>}{ArrowDown}{/Shift}');
    expect([field('右下の角', 'X').value, field('右下の角', 'Y').value]).toEqual(['111', '80']);
  });

  it('ends the shape edit when an arrow key reaches a corner', async () => {
    const user = mount({ shapeEdit: { surfaceId: 'a', vertex: 1 } });
    radio('なし').focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('button', { name: '形を編集' })).toBeTruthy();
    expect(document.activeElement).toBe(radio('左上'));
  });
});

describe('CornerFields Tab stop', () => {
  const tabIn = async (user: ReturnType<typeof userEvent.setup>) => {
    screen.getByRole('button', { name: /ソース/ }).focus();
    await user.tab();
  };
  const press = (index: number) => {
    const handle = document.querySelector(`rect[data-corner="${String(index)}"]`);
    if (handle === null) throw new Error('no handle');
    fireEvent.pointerDown(handle, { button: 0, isPrimary: true });
    fireEvent.pointerUp(handle, { button: 0, isPrimary: true });
  };

  it('is the corner already chosen', async () => {
    const user = mount({ selection: { surfaceIds: ['a'], groupIds: [], corner: { surfaceId: 'a', index: 2 } } });
    await tabIn(user);
    expect(document.activeElement).toBe(radio('右下'));
  });

  it('follows a corner chosen on the stage after the group had the focus', async () => {
    const user = mount();
    await user.click(radio('右上'));
    press(3);
    expect(isChecked('左下')).toBe(true);
    await tabIn(user);
    expect(document.activeElement).toBe(radio('左下'));
  });

  it('is なし again once the corner is cleared from outside', async () => {
    const user = mount();
    await user.click(radio('右上'));
    await user.click(screen.getByRole('button', { name: '形を編集' }));
    await tabIn(user);
    expect(document.activeElement).toBe(radio('なし'));
  });
});

describe('CornerFields shape warning', () => {
  const notConvex = '角の順番が入れ替わっているか、角が内側にへこんでいるため、映像が正しく映りません。';
  const degenerate = '角が重なっているか、3 つの角が一直線に並んでいるため、映像が正しく映りません。';
  const described = (label: string, description: string) => within(screen.getByRole('group', { name: '左上の角' })).getByRole('spinbutton', { name: label, description });
  const retype = async (user: ReturnType<typeof userEvent.setup>, value: string) => {
    await user.click(field('左上の角', 'X'));
    await user.keyboard(`{Control>}a{/Control}${value}{Enter}`);
  };

  it('says nothing, in a status element that is already there, for a normal quad', async () => {
    const user = mount();
    await user.click(radio('左上'));
    expect(screen.getByRole('status').textContent).toBe('');
    expect(described('X', '')).toBeTruthy();
    expect(described('Y', '')).toBeTruthy();
  });

  it('announces a non-convex quad and describes X and Y, until the value is fixed', async () => {
    const user = mount();
    await user.click(radio('左上'));
    const status = screen.getByRole('status');
    await retype(user, '200');
    expect(screen.getByRole('status')).toBe(status);
    expect(status.textContent).toBe(notConvex);
    expect(described('X', notConvex)).toBeTruthy();
    expect(described('Y', notConvex)).toBeTruthy();
    await retype(user, '10');
    expect(status.textContent).toBe('');
    expect(described('X', '')).toBeTruthy();
    expect(described('Y', '')).toBeTruthy();
  });

  it('says a different sentence for a degenerate quad', async () => {
    const user = mount();
    await user.click(radio('左上'));
    await retype(user, '110');
    expect(screen.getByRole('status').textContent).toBe(degenerate);
  });

  it('shows the warning with no corner chosen', () => {
    const [, topRight, bottomRight, bottomLeft] = surface.corners;
    mount({ mapping: mapOf({ ...surface, corners: [[200, 20], topRight, bottomRight, bottomLeft] }) });
    expect(isChecked('なし')).toBe(true);
    expect(screen.getByRole('status').textContent).toBe(notConvex);
  });
});

describe('CornerFields section', () => {
  it('names the group that holds the corners, the chosen position and the status', async () => {
    const user = mount();
    await user.click(radio('左上'));
    const section = within(screen.getByRole('group', { name: '角' }));
    expect(section.getAllByRole('radio')).toHaveLength(5);
    expect(section.getByRole('group', { name: '左上の角' })).toBeTruthy();
    expect(section.getByRole('status')).toBeTruthy();
  });
});
