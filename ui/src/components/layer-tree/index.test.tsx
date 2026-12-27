// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createStore, Provider } from 'jotai';
import { useReducer } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { collapsedGroupsAtom } from '../../atoms/layers';
import { reducer, type UiAction } from '../../editor/reducer';
import { emptySelection, initialEditorState, type EditorState, type Selection } from '../../editor/state';
import { gn, groupOf, mapOf, sn, surf } from '../../geometry/fixtures';
import type { Mapping } from '../../model/mapping';
import { LocaleProvider } from '../../i18n/locale-provider';
import { LayerTree } from '.';
import { EyeIcon, EyeOffIcon } from '@naporin0624/ui/icons';
import { glyph, glyphOf } from '../../test/glyph';

afterEach(cleanup);

const sample = (): Mapping => ({
  ...mapOf(surf('a', 0, 0), surf('b', 0, 0)),
  groups: [groupOf('g-1', { name: 'Stage', visible: false })],
  layers: [gn('g-1', sn('a')), sn('b')],
});

const mount = (m: Mapping = sample()) => {
  const store = createStore();
  const dispatch = vi.fn();
  render(
    <Provider store={store}>
      <LayerTree mapping={m} selection={emptySelection()} dispatch={dispatch} />
    </Provider>,
  );
  return { store, dispatch };
};

const firstRow = (): HTMLElement => {
  const [row] = screen.getAllByRole('row');
  if (row === undefined) throw new Error('no rows');
  return row;
};

const chevronsIn = (row: HTMLElement): HTMLElement[] =>
  within(row)
    .queryAllByRole('button')
    .filter((b) => b.getAttribute('slot') === 'chevron');

describe('LayerTree', () => {
  it('renders a treegrid with nested rows one level deeper', () => {
    mount();
    expect(screen.getByRole('treegrid')).toBeTruthy();
    const rows = screen.getAllByRole('row');
    expect(rows.map((r) => r.getAttribute('aria-level'))).toEqual(['1', '2', '1']);
  });

  it('collapsing a group hides its children and records it in the atom', async () => {
    const { store } = mount();
    const [chevron] = chevronsIn(firstRow());
    if (chevron === undefined) throw new Error('no chevron');
    await userEvent.click(chevron);
    expect(screen.getAllByRole('row')).toHaveLength(2);
    expect([...store.get(collapsedGroupsAtom)]).toEqual(['g-1']);
  });

  it('the group visibility button dispatches patchGroup without selecting', async () => {
    const { dispatch } = mount();
    await userEvent.click(screen.getByRole('button', { name: 'Stage を表示する' }));
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith({ type: 'patchGroup', groupId: 'g-1', patch: { visible: true } });
  });

  it('clicking a group row selects it', async () => {
    const { dispatch } = mount();
    await userEvent.click(screen.getByText('Stage'));
    expect(dispatch).toHaveBeenCalledWith({ type: 'select', selection: { surfaceIds: [], groupIds: ['g-1'], corner: null } });
  });

  it('visibility buttons are named and pressed-aware; hidden-by-group rows say so', () => {
    mount();
    const buttons = screen.getAllByRole('button', { name: /を(表示する|非表示にする)$/ });
    expect(buttons.map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'true']);
    expect(screen.getByText('グループで非表示')).toBeTruthy();
    expect(screen.getByText('1 個')).toBeTruthy();
  });
});

describe('LayerTree states', () => {
  it('every row has a drag handle for keyboard and screen reader users', () => {
    mount();
    expect(screen.getByRole('button', { name: 'Stage を並べ替える' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'a を並べ替える' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'b を並べ替える' })).toBeTruthy();
  });

  it('the drag handle comes before the chevron and the visibility toggle', () => {
    mount();
    const buttons = within(firstRow()).getAllByRole('button');
    expect(buttons.map((b) => b.getAttribute('slot') ?? b.getAttribute('aria-pressed'))).toEqual(['drag', 'chevron', 'false']);
  });

  it('an empty group has no chevron', () => {
    mount({ ...mapOf(), groups: [groupOf('g-1')], layers: [gn('g-1')] });
    expect(chevronsIn(firstRow())).toHaveLength(0);
  });

  it('a selected row is aria-selected', () => {
    const store = createStore();
    render(
      <Provider store={store}>
        <LayerTree mapping={sample()} selection={{ surfaceIds: ['b'], groupIds: [], corner: null }} dispatch={vi.fn()} />
      </Provider>,
    );
    const rows = screen.getAllByRole('row');
    expect(rows.map((r) => r.getAttribute('aria-selected'))).toEqual(['false', 'false', 'true']);
  });

  it('a surface under a hidden group is dimmed; the hidden group itself is not', () => {
    mount();
    const rows = screen.getAllByRole('row');
    expect(rows.map((r) => r.getAttribute('data-dimmed'))).toEqual(['false', 'true', 'false']);
  });

  it('dims a surface nested two levels under a hidden group', () => {
    const m: Mapping = {
      ...mapOf(surf('a', 0, 0)),
      groups: [groupOf('g-1', { visible: false }), groupOf('g-2')],
      layers: [gn('g-1', gn('g-2', sn('a')))],
    };
    mount(m);
    const dimmed = screen.getAllByRole('row').map((r) => r.getAttribute('data-dimmed'));
    expect(dimmed).toEqual(['false', 'true', 'true']);
    expect(screen.getAllByText('グループで非表示')).toHaveLength(2);
  });
});

describe('LayerTree visibility icon', () => {
  it('a hidden surface under a hidden group shows Off, not hidden-by-group', () => {
    const m: Mapping = { ...mapOf({ ...surf('a', 0, 0), visible: false }), groups: [groupOf('g-1', { visible: false })], layers: [gn('g-1', sn('a'))] };
    mount(m);
    expect(screen.queryByText('グループで非表示')).toBeNull();
    const toggles = screen.getAllByRole('button', { name: /を表示する$/ });
    expect(toggles).toHaveLength(2);
    expect(toggles.every((b) => b.getAttribute('aria-pressed') === 'false')).toBe(true);
  });
  it('shows an svg icon instead of On/Off text', () => {
    mount();
    const toggles = screen.getAllByRole('button', { name: /を(表示する|非表示にする)$/ });
    expect(toggles).toHaveLength(3);
    toggles.forEach((b) => {
      expect(b.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
      expect(b.textContent).toBe('');
    });
    expect(screen.queryByText('On')).toBeNull();
    expect(screen.queryByText('Off')).toBeNull();
  });

  it('keeps the open eye for a surface hidden only by its group', () => {
    mount();
    const toggle = screen.getByRole('button', { name: 'a を非表示にする' });
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(glyphOf(toggle)).toBe(glyph(EyeIcon));
  });

  it('draws the slashed eye for a hidden group', () => {
    mount();
    expect(glyphOf(screen.getByRole('button', { name: 'Stage を表示する' }))).toBe(glyph(EyeOffIcon));
  });

  it('toggling a surface dispatches patchSurface', async () => {
    const { dispatch } = mount();
    await userEvent.click(screen.getByRole('button', { name: 'b を非表示にする' }));
    expect(dispatch).toHaveBeenCalledWith({ type: 'patchSurface', surfaceId: 'b', patch: { visible: false } });
  });
});

/** The two actions of the tree that change what it shows here. */
const treeReducer = (s: EditorState, a: UiAction): EditorState => (a.type === 'select' || a.type === 'moveNodes' ? reducer(s, a) : s);

const editorOf = ({ mapping, selection }: { mapping: Mapping; selection: Selection }): EditorState => ({ ...initialEditorState(mapping), selection });

const namesOf = ({ surfaceIds, groupIds }: Selection): string => [...groupIds, ...surfaceIds].join(' ');

const Stateful = ({ initial, selection }: { initial: Mapping; selection: Selection }) => {
  const [state, dispatch] = useReducer(treeReducer, { mapping: initial, selection }, editorOf);
  return (
    <>
      <LayerTree mapping={state.mapping} selection={state.selection} dispatch={dispatch} />
      <output>{namesOf(state.selection)}</output>
    </>
  );
};

const flat = (): Mapping => mapOf(surf('a', 0, 0), surf('b', 0, 0), surf('c', 0, 0), surf('d', 0, 0));

const mountStateful = (m: Mapping = flat(), selection: Selection = emptySelection()) => {
  const user = userEvent.setup();
  render(
    <Provider store={createStore()}>
      <LocaleProvider>
        <Stateful initial={m} selection={selection} />
      </LocaleProvider>
    </Provider>,
  );
  return user;
};

const selectedNames = (): string[] =>
  screen
    .getAllByRole('row')
    .filter((r) => r.getAttribute('aria-selected') === 'true')
    .map(
      (r) =>
        r.getAttribute('aria-label') ??
        within(r)
          .getByRole('button', { name: /を並べ替える$/ })
          .getAttribute('aria-label')
          ?.replace(' を並べ替える', '') ??
        '',
    );

const rowNames = (): string[] => screen.getAllByRole('button', { name: /を並べ替える$/ }).map((b) => (b.getAttribute('aria-label') ?? '').replace(' を並べ替える', ''));

describe('LayerTree styling hooks', () => {
  // styles.css.ts reaches the library's rows and chevron by these
  it('finds every row and the group chevron by the selectors it styles', () => {
    mount();
    expect(document.querySelectorAll('[role=row][data-dimmed]')).toHaveLength(3);
    expect(document.querySelectorAll('[slot=chevron]')).toHaveLength(1);
  });
});

describe('LayerTree selection', () => {
  it('extends and then shrinks a Shift range from the same start', async () => {
    const user = mountStateful();
    await user.click(screen.getByText('b'));
    await user.keyboard('{Shift>}');
    await user.click(screen.getByText('d'));
    expect(selectedNames()).toEqual(['b', 'c', 'd']);
    await user.click(screen.getByText('c'));
    expect(selectedNames()).toEqual(['b', 'c']);
    await user.click(screen.getByText('a'));
    expect(selectedNames()).toEqual(['a', 'b']);
    await user.keyboard('{/Shift}');
  });

  it('extends and shrinks a range with Shift and the arrow keys', async () => {
    const user = mountStateful();
    await user.click(screen.getByText('b'));
    await user.keyboard('{Shift>}{ArrowDown}{ArrowDown}{/Shift}');
    expect(selectedNames()).toEqual(['b', 'c', 'd']);
    await user.keyboard('{Shift>}{ArrowUp}{/Shift}');
    expect(selectedNames()).toEqual(['b', 'c']);
  });

  it('adds and removes single rows with Ctrl click, and replaces with a plain click', async () => {
    const user = mountStateful();
    await user.click(screen.getByText('a'));
    await user.keyboard('{Control>}');
    await user.click(screen.getByText('c'));
    expect(selectedNames()).toEqual(['a', 'c']);
    await user.click(screen.getByText('a'));
    expect(selectedNames()).toEqual(['c']);
    await user.keyboard('{/Control}');
    await user.click(screen.getByText('d'));
    expect(selectedNames()).toEqual(['d']);
  });

  it('selects everything with Ctrl+A and clears with Escape', async () => {
    const user = mountStateful();
    await user.click(screen.getByText('a'));
    await user.keyboard('{Control>}a{/Control}');
    expect(selectedNames()).toEqual(['a', 'b', 'c', 'd']);
    await user.keyboard('{Escape}');
    expect(selectedNames()).toEqual([]);
  });
});

const grouped = (): Mapping => ({
  ...mapOf(...['a', 'x', 'b', 'c', 'd'].map((id) => surf(id, 0, 0))),
  groups: [groupOf('g-1', { name: 'Stage' })],
  layers: [sn('a'), gn('g-1', sn('x')), sn('b'), sn('c'), sn('d')],
});

const surfacesSelected = (...surfaceIds: string[]): Selection => ({ ...emptySelection(), surfaceIds });

/** What the editor would change or delete, rows that are not shown included. */
const editorSelection = (): string => screen.getByRole('status').textContent;

const toggleGroup = async (user: User) => {
  const [chevron] = screen.getAllByRole('button').filter((b) => b.getAttribute('slot') === 'chevron');
  if (chevron === undefined) throw new Error('no chevron');
  await user.click(chevron);
};

const clickHolding = async (user: User, key: 'Shift' | 'Control', name: string) => {
  await user.keyboard(`{${key}>}`);
  await user.click(screen.getByText(name));
  await user.keyboard(`{/${key}}`);
};

describe('LayerTree selection inside a collapsed group', () => {
  it('keeps the selection when the group is collapsed and expanded again', async () => {
    const user = mountStateful(grouped());
    await user.click(screen.getByText('x'));
    await toggleGroup(user);
    expect(editorSelection()).toBe('x');
    await toggleGroup(user);
    expect(selectedNames()).toEqual(['x']);
  });

  it('drops it on Shift+click, then extends and shrinks from the clicked row', async () => {
    const user = mountStateful(grouped());
    await user.click(screen.getByText('x'));
    await toggleGroup(user);
    await clickHolding(user, 'Shift', 'b');
    expect(editorSelection()).toBe('b');
    await clickHolding(user, 'Shift', 'd');
    expect(editorSelection()).toBe('b c d');
    await clickHolding(user, 'Shift', 'c');
    expect(editorSelection()).toBe('b c');
  });

  it('drops the rows of an earlier range that are no longer shown when the range shrinks', async () => {
    const user = mountStateful(grouped());
    await user.click(screen.getByText('a'));
    await clickHolding(user, 'Shift', 'd');
    expect(editorSelection()).toBe('g-1 a x b c d');
    await toggleGroup(user);
    await clickHolding(user, 'Shift', 'b');
    expect(editorSelection()).toBe('g-1 a b');
  });

  it('keeps a selected layer of an expanded group', async () => {
    const user = mountStateful(grouped());
    await user.click(screen.getByText('x'));
    await clickHolding(user, 'Shift', 'c');
    expect(editorSelection()).toBe('x b c');
  });
});

describe('LayerTree selection made on the stage inside a collapsed group', () => {
  it('is dropped when Shift+Arrow extends the range', async () => {
    const user = mountStateful(grouped(), surfacesSelected('x', 'b'));
    await toggleGroup(user);
    screen.getByRole('button', { name: 'b を並べ替える' }).closest<HTMLElement>('[role="row"]')?.focus();
    await user.keyboard('{Shift>}{ArrowDown}');
    expect(editorSelection()).toBe('b c');
    await user.keyboard('{ArrowDown}');
    expect(editorSelection()).toBe('b c d');
    await user.keyboard('{ArrowUp}{/Shift}');
    expect(editorSelection()).toBe('b c');
  });

  it('is dropped on Ctrl+click', async () => {
    const user = mountStateful(grouped(), surfacesSelected('x'));
    await toggleGroup(user);
    await clickHolding(user, 'Control', 'b');
    expect(editorSelection()).toBe('b');
  });

  it('is dropped when only the outer group is collapsed', async () => {
    const m: Mapping = { ...grouped(), groups: [groupOf('g-1'), groupOf('g-2')], layers: [sn('a'), gn('g-1', gn('g-2', sn('x'))), sn('b'), sn('c'), sn('d')] };
    const user = mountStateful(m, surfacesSelected('x'));
    await toggleGroup(user);
    await clickHolding(user, 'Shift', 'b');
    expect(editorSelection()).toBe('b');
  });
});

const focused = (): string => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent ?? '';

type User = ReturnType<typeof userEvent.setup>;
type Arrow = 'ArrowUp' | 'ArrowDown';

/** Starts a keyboard drag of the row `steps` below the first one. */
const lift = async (user: User, steps: number) => {
  await user.tab();
  await user.keyboard(`${'{ArrowDown}'.repeat(steps)}{ArrowRight}{Enter}`);
  await waitFor(() => expect(focused()).toMatch(/挿入|ドロップ/));
};

/** The drop targets passed while arrowing, ending early at `until`. */
const walk = async (user: User, key: Arrow, steps: number, until?: string): Promise<readonly string[]> => {
  const here = focused();
  if (steps === 0 || here === until) return [here];
  await user.keyboard(`{${key}}`);
  return [here, ...(await walk(user, key, steps - 1, until))];
};

const goTo = async (user: User, key: Arrow, target: string) => {
  await walk(user, key, 8, target);
  expect(focused()).toBe(target);
  await user.keyboard('{Enter}');
  await waitFor(() => expect(focused()).not.toBe(target));
};

describe('LayerTree keyboard drag', () => {
  it('moves a row before another from its handle, with drop targets named in Japanese', async () => {
    const user = mountStateful();
    await lift(user, 2);
    await goTo(user, 'ArrowUp', 'a の前に挿入');
    expect(rowNames()).toEqual(['c', 'a', 'b', 'd']);
  });

  it('moves a row after the last one', async () => {
    const user = mountStateful();
    await lift(user, 1);
    await goTo(user, 'ArrowDown', 'd の後に挿入');
    expect(rowNames()).toEqual(['a', 'c', 'd', 'b']);
  });

  it('moves every selected row together', async () => {
    const user = mountStateful();
    await user.click(screen.getByText('b'));
    await user.keyboard('{Control>}');
    await user.click(screen.getByText('c'));
    await user.keyboard('{/Control}');
    expect(selectedNames()).toEqual(['b', 'c']);
    screen.getByRole('button', { name: 'c を並べ替える' }).closest<HTMLElement>('[role="row"]')?.focus();
    await user.keyboard('{ArrowRight}{Enter}');
    await waitFor(() => expect(focused()).toMatch(/挿入|ドロップ/));
    await goTo(user, 'ArrowUp', 'a の前に挿入');
    expect(rowNames()).toEqual(['b', 'c', 'a', 'd']);
  });

  it('moves a row into a group, and offers no drop on a surface', async () => {
    const user = mountStateful({ ...mapOf(surf('a', 0, 0), surf('b', 0, 0)), groups: [groupOf('g-1', { name: 'Stage' })], layers: [gn('g-1'), sn('a'), sn('b')] });
    await lift(user, 2);
    const offered = await walk(user, 'ArrowDown', 10);
    expect(offered).toContain('Stage にドロップ');
    expect(offered).not.toContain('a にドロップ');
    await goTo(user, 'ArrowDown', 'Stage にドロップ');
    expect(screen.getByRole('button', { name: 'b を並べ替える' }).closest('[role="row"]')?.getAttribute('aria-level')).toBe('2');
  });
});
