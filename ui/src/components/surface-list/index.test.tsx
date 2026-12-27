// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PlusIcon, TrashIcon } from '@naporin0624/ui/icons';
import { Provider, createStore } from 'jotai';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptySelection, type Selection } from '../../editor/state';
import { gn, groupOf, mapOf, sn, surf } from '../../geometry/fixtures';
import type { Mapping } from '../../model/mapping';
import { glyph, glyphOf } from '../../test/glyph';
import { SurfaceList } from '.';

afterEach(cleanup);

const withGroup = (): Mapping => ({ ...mapOf(surf('a', 0, 0)), groups: [groupOf('g-1')], layers: [gn('g-1', sn('a'))] });

const mount = (mapping: Mapping, selection: Selection = emptySelection(), inputs: readonly string[] = ['cam'], onReloadInputs = vi.fn()) => {
  const dispatch = vi.fn();
  render(
    <Provider store={createStore()}>
      <SurfaceList mapping={mapping} selection={selection} inputs={inputs} dispatch={dispatch} onReloadInputs={onReloadInputs} />
    </Provider>,
  );
  return dispatch;
};

describe('SurfaceList', () => {
  it('shows the layer tree under the レイヤー heading', () => {
    mount(withGroup());
    expect(screen.getByRole('heading', { level: 2, name: 'レイヤー' })).toBeTruthy();
    expect(screen.getByRole('treegrid', { name: 'レイヤー' })).toBeTruthy();
  });

  it('Delete is disabled with nothing selected', () => {
    mount(withGroup());
    expect(screen.getByRole('button', { name: '削除' }).getAttribute('aria-disabled')).toBe('true');
  });

  it('deleting a selected group dispatches removeSelected', async () => {
    const dispatch = mount(withGroup(), { surfaceIds: [], groupIds: ['g-1'], corner: null });
    await userEvent.click(screen.getByRole('button', { name: '削除' }));
    expect(dispatch).toHaveBeenCalledWith({ type: 'removeSelected' });
  });

  it('shows the hint when there are no surfaces and no groups', () => {
    mount(mapOf());
    expect(screen.getByText('面がありません。ソースを選んで追加してください。')).toBeTruthy();
  });

  it('hides the hint when only an empty group exists', () => {
    mount({ ...mapOf(), groups: [groupOf('g-1')], layers: [gn('g-1')] });
    expect(screen.queryByText('面がありません。ソースを選んで追加してください。')).toBeNull();
  });

  it('Add dispatches addSurface for the chosen input', async () => {
    const dispatch = mount(mapOf());
    await userEvent.click(screen.getByRole('button', { name: '追加' }));
    expect(dispatch).toHaveBeenCalledWith({ type: 'addSurface', source: 'cam' });
  });

  it('Add and Delete are named icon buttons with no visible text', () => {
    mount(withGroup());
    (
      [
        ['追加', PlusIcon],
        ['削除', TrashIcon],
      ] as const
    ).forEach(([name, icon]) => {
      const button = screen.getByRole('button', { name });
      expect(button.textContent).toBe('');
      expect(glyphOf(button)).toBe(glyph(icon));
    });
  });
});

describe('SurfaceList adding', () => {
  it('adds the input picked in the list', async () => {
    const user = userEvent.setup();
    const dispatch = mount(mapOf(), emptySelection(), ['cam', 'game']);
    await user.click(screen.getByRole('button', { name: /ソース/ }));
    await user.click(await screen.findByRole('option', { name: /game/ }));
    await user.click(screen.getByRole('button', { name: '追加' }));
    expect(dispatch).toHaveBeenCalledWith({ type: 'addSurface', source: 'game' });
  });

  it('reloads the inputs when the list opens', async () => {
    const reload = vi.fn();
    mount(mapOf(), emptySelection(), ['cam'], reload);
    await userEvent.click(screen.getByRole('button', { name: /ソース/ }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('cannot add without an input', () => {
    mount(mapOf(), emptySelection(), []);
    const list = screen.getByRole('button', { name: /ソース/ });
    expect(list.hasAttribute('disabled')).toBe(true);
    expect(list.textContent).toContain('入力がありません');
    expect(screen.getByRole('button', { name: '追加' }).getAttribute('aria-disabled')).toBe('true');
  });
});
