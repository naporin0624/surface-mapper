// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useReducer } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { withCrop } from '../../editor/crop';
import { reducer } from '../../editor/reducer';
import { initialEditorState, type Selection } from '../../editor/state';
import { gn, groupOf, mapOf, sn, surf } from '../../geometry/fixtures';
import type { Mapping, Surface } from '../../model/mapping';
import { jaNaming } from '../../test/naming';
import { Inspector } from '.';

afterEach(cleanup);

const mapping: Mapping = {
  ...mapOf(surf('a', 0, 0), surf('b', 50, 0)),
  groups: [groupOf('g-1', { name: 'パネル列' })],
  layers: [gn('g-1', sn('a')), sn('b')],
};

const mount = (selection: Partial<Selection>) =>
  render(<Inspector mapping={mapping} selection={{ surfaceIds: [], groupIds: [], corner: null, ...selection }} shapeEdit={null} inputs={['src']} dispatch={vi.fn()} />);

const boundsField = (label: string): HTMLInputElement => {
  const bounds = screen.getByText('位置とサイズ').nextElementSibling;
  if (bounds === null) throw new Error('no bounds');
  return within(bounds as HTMLElement).getAllByLabelText(label)[0] as HTMLInputElement;
};

describe('Inspector field groups', () => {
  it.each(['位置とサイズ', '切り抜き'])('names the %s grid as a group', (name) => {
    mount({ surfaceIds: ['a'] });
    expect(within(screen.getByRole('group', { name })).getAllByLabelText('X').length).toBe(1);
  });
});

describe('Inspector headings', () => {
  const outline = (): string[] => screen.getAllByRole('heading').map((h) => `${h.tagName} ${h.textContent}`);

  it('heads the panel even when nothing is selected', () => {
    mount({});
    expect(outline()).toEqual(['H2 プロパティ']);
  });
  it('puts every field group of a surface under the panel heading', () => {
    mount({ surfaceIds: ['a'], corner: { surfaceId: 'a', index: 0 } });
    expect(outline()).toEqual(['H2 プロパティ', 'H3 角 1', 'H3 位置とサイズ', 'H3 切り抜き']);
  });
  it('skips no level in bulk source editing', () => {
    mount({ surfaceIds: ['b'], groupIds: ['g-1'] });
    expect(outline()).toEqual(['H2 プロパティ', 'H3 2 レイヤーを変更', 'H4 変更されるレイヤー']);
  });
});

describe('Inspector', () => {
  it('shows GroupInspector for exactly one selected group', () => {
    mount({ groupIds: ['g-1'] });
    expect((screen.getByLabelText('名前') as HTMLInputElement).value).toBe('パネル列');
  });
  it('switches to bulk source editing for two or more selected items', () => {
    mount({ surfaceIds: ['b'], groupIds: ['g-1'] });
    expect(screen.getByText('2 レイヤーを変更')).toBeTruthy();
    expect(screen.queryByLabelText('名前')).toBeNull();
  });
  it('tells that empty groups hold no layer to change', () => {
    mount({ groupIds: ['g-empty', 'g-gone'] });
    expect(screen.getByText('選択したグループにレイヤーがありません。')).toBeTruthy();
  });
  it('keeps the hint when nothing is selected', () => {
    mount({});
    expect(screen.getByText('面を 1 つ選択すると編集できます。')).toBeTruthy();
  });
  it('tells that the group decides the position of a grouped surface', () => {
    mount({ surfaceIds: ['a'] });
    expect(screen.getByText('グループが位置を決めています')).toBeTruthy();
  });
  it('disables Bounds X/Y but not W/H for a grouped surface', () => {
    mount({ surfaceIds: ['a'] });
    expect([boundsField('X').disabled, boundsField('Y').disabled, boundsField('W').disabled, boundsField('H').disabled]).toEqual([true, true, false, false]);
  });
  it('points X/Y at the hint with aria-describedby', () => {
    mount({ surfaceIds: ['a'] });
    const hint = screen.getByText('グループが位置を決めています');
    expect(boundsField('X').getAttribute('aria-describedby')).toBe(hint.id);
  });
  it('keeps the corner fields editable', () => {
    mount({ surfaceIds: ['a'], corner: { surfaceId: 'a', index: 0 } });
    const corner = screen.getByText('角 1').nextElementSibling;
    if (corner === null) throw new Error('no corner grid');
    expect((within(corner as HTMLElement).getByLabelText('X') as HTMLInputElement).disabled).toBe(false);
  });
  it('leaves a root-level surface fully editable without the hint', () => {
    mount({ surfaceIds: ['b'] });
    expect(screen.queryByText('グループが位置を決めています')).toBeNull();
    expect(boundsField('X').disabled).toBe(false);
  });
});

describe('Inspector source', () => {
  const pick = async (name: RegExp) => {
    const dispatch = vi.fn();
    const user = userEvent.setup();
    const surface = { ...surf('a', 0, 0), source: 'src' };
    render(<Inspector mapping={mapOf(surface)} selection={{ surfaceIds: ['a'], groupIds: [], corner: null }} shapeEdit={null} inputs={['src', 'cam']} dispatch={dispatch} />);
    await user.click(screen.getByRole('button', { name: /ソース/ }));
    await user.click(await screen.findByRole('option', { name }));
    return dispatch;
  };

  it('patches the picked source', async () => {
    expect(await pick(/cam/)).toHaveBeenCalledExactlyOnceWith({ type: 'patchSurface', surfaceId: 'a', patch: { source: 'cam' } });
  });

  it('sends nothing when the current source is picked again', async () => {
    expect(await pick(/src/)).not.toHaveBeenCalled();
  });
});

describe('Inspector corner picked while typing', () => {
  it('drops the draft instead of sending it to the other corner', () => {
    const dispatch = vi.fn();
    const at = (index: 0 | 1) => <Inspector mapping={mapping} selection={{ surfaceIds: ['b'], groupIds: [], corner: { surfaceId: 'b', index } }} shapeEdit={null} inputs={[]} dispatch={dispatch} />;
    const x = (heading: string) => within(screen.getByText(heading).nextElementSibling as HTMLElement).getByLabelText<HTMLInputElement>('X');
    const { rerender } = render(at(0));
    fireEvent.change(x('角 1'), { target: { value: '777' } });
    rerender(at(1));
    fireEvent.blur(x('角 2'));
    expect(dispatch).not.toHaveBeenCalled();
    expect(x('角 2').value).not.toBe('777');
  });
});

describe('Inspector crop range', () => {
  const mountCrop = (crop: Surface['crop']) => {
    render(<Inspector mapping={mapOf({ ...surf('a', 0, 0), crop })} selection={{ surfaceIds: ['a'], groupIds: [], corner: null }} shapeEdit={null} inputs={[]} dispatch={vi.fn()} />);
    return within(screen.getByRole('group', { name: '切り抜き' }));
  };
  const full = { x: 0, y: 0, width: 1, height: 1 };

  it('ties a visible range to every field', () => {
    const fields = mountCrop(full);
    expect(fields.getByRole('spinbutton', { name: 'X', description: 'X・Y: 0〜0.999' })).toBeTruthy();
    expect(fields.getByRole('spinbutton', { name: 'Y', description: 'X・Y: 0〜0.999' })).toBeTruthy();
    expect(fields.getByRole('spinbutton', { name: 'W', description: 'W: 0.001〜1' })).toBeTruthy();
    expect(fields.getByRole('spinbutton', { name: 'H', description: 'H: 0.001〜1' })).toBeTruthy();
    expect(screen.getByText('W: 0.001〜1')).toBeTruthy();
  });
  it('lowers the largest size by the position', () => {
    const fields = mountCrop({ x: 0.3, y: 0.75, width: 0.5, height: 0.25 });
    expect(fields.getByRole('spinbutton', { name: 'W', description: 'W: 0.001〜0.7' })).toBeTruthy();
    expect(fields.getByRole('spinbutton', { name: 'H', description: 'H: 0.001〜0.25' })).toBeTruthy();
  });
  it('states the limits the crop is held to', () => {
    const crop = { ...full, x: 0.3, width: 0.5 };
    expect([withCrop(full, 'x', 2).x, withCrop(full, 'y', -1).y, withCrop(crop, 'width', 2).width, withCrop(full, 'height', 0).height]).toEqual([0.999, 0, 0.7, 0.001]);
  });
});

describe('Inspector name field', () => {
  const Live = () => {
    const [state, dispatch] = useReducer(reducer, { ...initialEditorState(mapping), selection: { surfaceIds: ['b'], groupIds: [], corner: null } });
    return (
      <Inspector
        mapping={state.mapping}
        selection={state.selection}
        shapeEdit={state.shapeEdit}
        inputs={['src']}
        dispatch={(a) => dispatch(a.type === 'addSurface' || a.type === 'duplicateSelected' || a.type === 'group' ? { ...a, naming: jaNaming } : a)}
      />
    );
  };

  it.each(['', '\u3000'])('shows the old name again after %j is committed', async (typed) => {
    render(<Live />);
    const name = screen.getByLabelText<HTMLInputElement>('名前');
    const before = name.value;
    await userEvent.clear(name);
    await userEvent.type(name, `${typed}{Enter}`);
    expect(name.value).toBe(before);
  });
});
