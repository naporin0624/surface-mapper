// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Direction } from '../../model/mapping';
import { MAX_SPACING } from '../../model/validate-tree';
import { TilePopover } from '.';

afterEach(cleanup);

const canvas = { width: 1920, height: 1080 };

const open = async (count = 3, onApply = vi.fn()) => {
  const user = userEvent.setup();
  render(<TilePopover subject={{ kind: 'surfaces', count, onApply }} canvas={canvas} />);
  await user.click(screen.getByRole('button', { name: '敷き詰め' }));
  return { user, dialog: await screen.findByRole('dialog', { name: '敷き詰め' }), onApply };
};

const cellLabels = (dialog: HTMLElement): string[] => [...within(dialog).getByRole('img').children].map((c) => c.textContent ?? '');

const retype = async (user: ReturnType<typeof userEvent.setup>, label: string, value: string) => {
  const input = screen.getByLabelText(label);
  await user.clear(input);
  await user.type(input, `${value}{Enter}`);
};

describe('TilePopover form', () => {
  it('is a disabled toolbar button with its reason when nothing can be tiled', () => {
    render(<TilePopover subject={{ kind: 'surfaces', count: 0, onApply: vi.fn() }} canvas={canvas} unavailable={{ reason: '面を選択' }} />);
    const trigger = screen.getByRole('button', { name: '敷き詰め', description: '面を選択' });
    expect(trigger.getAttribute('aria-disabled')).toBe('true');
  });
  it('opens with one column per selected surface in a single row and no gap', async () => {
    const { dialog } = await open(3);
    expect(within(dialog).getByLabelText<HTMLInputElement>('列').value).toBe('3');
    expect(within(dialog).getByLabelText<HTMLInputElement>('行').value).toBe('1');
    expect(within(dialog).getByLabelText<HTMLInputElement>('間隔(px)').value).toBe('0');
  });
  it('previews the cells numbered in the order the surfaces fill them', async () => {
    const { dialog } = await open(3);
    expect(within(dialog).getByRole('img', { name: '3 列 × 1 行の配置' })).toBeTruthy();
    expect(cellLabels(dialog)).toEqual(['1', '2', '3']);
  });
  it('leaves the extra cells blank when there are more cells than surfaces', async () => {
    const { user, dialog } = await open(3);
    await retype(user, '行', '2');
    expect(cellLabels(dialog)).toEqual(['1', '2', '3', '', '', '']);
  });
  it('gives a filled cell one border colour and one border style', async () => {
    const { dialog } = await open(3);
    const names = [...(within(dialog).getByRole('img').firstElementChild?.classList ?? [])];
    expect(names.filter((name) => name.startsWith('bd-c_'))).toEqual(['bd-c_bg.canvas']);
    expect(names.filter((name) => name.startsWith('border-style_'))).toEqual(['border-style_solid']);
  });
  it('says how many surfaces will not fit', async () => {
    const { user } = await open(3);
    await retype(user, '列', '2');
    expect(screen.getByText('マスに入らない 1 面は動きません')).toBeTruthy();
  });
});

describe('TilePopover limits', () => {
  const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label);

  it('brings a huge column count down to the largest grid it can show', async () => {
    const { user, dialog } = await open(3);
    await retype(user, '列', '10000000000');
    expect(field('列').value).toBe('1000');
    expect(cellLabels(dialog)).toHaveLength(1000);
  });
  it('shows the largest count on each field, given the other one', async () => {
    const { user } = await open(4);
    expect([field('列').max, field('行').max]).toEqual(['1000', '250']);
    await retype(user, '行', '10000000000');
    expect(field('行').value).toBe('250');
    expect([field('列').max, field('行').max]).toEqual(['4', '250']);
  });
  it('goes back to the largest count when a larger one is typed again', async () => {
    const { user } = await open(3);
    await retype(user, '列', '5000');
    await retype(user, '列', '6000');
    expect(field('列').value).toBe('1000');
  });
  it('opens with one column per surface even past the usual limit', async () => {
    const { dialog } = await open(1200);
    expect(field('列').value).toBe('1200');
    expect(field('列').max).toBe('1200');
    expect(cellLabels(dialog)).toHaveLength(1200);
  });
  it('says the gap is too large for a huge gap', async () => {
    const { user } = await open(3);
    await retype(user, '間隔(px)', '1e300');
    expect(screen.getByText('間隔が大きすぎてマスが作れません')).toBeTruthy();
  });
});

describe('TilePopover apply', () => {
  it('applies the grid and closes', async () => {
    const { user, onApply } = await open(3);
    await retype(user, '間隔(px)', '20');
    await user.click(screen.getByRole('button', { name: '適用' }));
    expect(onApply).toHaveBeenCalledWith({ cols: 3, rows: 1, gap: 20 });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('clamps counts to whole numbers of at least one', async () => {
    const { user, onApply } = await open(3);
    await retype(user, '列', '0');
    await retype(user, '行', '2.6');
    await user.click(screen.getByRole('button', { name: '適用' }));
    expect(onApply).toHaveBeenCalledWith({ cols: 1, rows: 3, gap: 0 });
  });
  it('blocks apply when the gap leaves no room', async () => {
    const { user } = await open(3);
    await retype(user, '間隔(px)', '2000');
    expect(screen.getByText('間隔が大きすぎてマスが作れません')).toBeTruthy();
    expect(screen.getByRole('button', { name: '適用' }).getAttribute('aria-disabled')).toBe('true');
  });
  it('opens from the keyboard and moves focus into the dialog', async () => {
    const user = userEvent.setup();
    render(<TilePopover subject={{ kind: 'surfaces', count: 2, onApply: vi.fn() }} canvas={canvas} />);
    await user.tab();
    await user.keyboard('{Enter}');
    const dialog = await screen.findByRole('dialog', { name: '敷き詰め' });
    expect(dialog.contains(document.activeElement)).toBe(true);
  });
});

const openGroup = async (count: number, direction: Direction, onApply = vi.fn()) => {
  const user = userEvent.setup();
  render(<TilePopover subject={{ kind: 'group', count, direction, onApply }} canvas={canvas} />);
  await user.click(screen.getByRole('button', { name: '敷き詰め' }));
  return { user, dialog: await screen.findByRole('dialog', { name: '敷き詰め' }), onApply };
};

const cellBoxes = (dialog: HTMLElement): { width: string; height: string }[] =>
  [...within(dialog).getByRole('img').children].map((c) => ({ width: (c as HTMLElement).style.width, height: (c as HTMLElement).style.height }));

describe('TilePopover for a group', () => {
  it('offers one row or one column instead of columns and rows', async () => {
    const { dialog } = await openGroup(2, 'row');
    expect(within(dialog).getByRole('radiogroup', { name: '向き' })).toBeTruthy();
    expect(within(dialog).getByRole('radio', { name: '横一列' })).toBeTruthy();
    expect(within(dialog).getByRole('radio', { name: '縦一列' })).toBeTruthy();
    expect(within(dialog).queryByLabelText('列')).toBeNull();
    expect(within(dialog).queryByLabelText('行')).toBeNull();
    expect(within(dialog).getByLabelText<HTMLInputElement>('間隔(px)').value).toBe('0');
  });
  it('starts from the direction the group already flows in', async () => {
    const { dialog } = await openGroup(3, 'column');
    expect(within(dialog).getByRole('radio', { name: '縦一列' }).getAttribute('aria-checked')).toBe('true');
    expect(within(dialog).getByRole('img', { name: '1 列 × 3 行の配置' })).toBeTruthy();
  });
  it('previews one numbered cell per child in layer order', async () => {
    const { dialog } = await openGroup(2, 'row');
    expect(cellLabels(dialog)).toEqual(['1', '2']);
    expect(cellBoxes(dialog)).toEqual([
      { width: '50%', height: '100%' },
      { width: '50%', height: '100%' },
    ]);
  });
  it('switches the preview when the direction changes', async () => {
    const { user, dialog } = await openGroup(2, 'row');
    await user.click(within(dialog).getByRole('radio', { name: '縦一列' }));
    expect(within(dialog).getByRole('img', { name: '1 列 × 2 行の配置' })).toBeTruthy();
  });
  it('applies the direction and gap and closes', async () => {
    const { user, dialog, onApply } = await openGroup(2, 'row');
    await user.click(within(dialog).getByRole('radio', { name: '縦一列' }));
    await retype(user, '間隔(px)', '12');
    await user.click(screen.getByRole('button', { name: '適用' }));
    expect(onApply).toHaveBeenCalledWith({ direction: 'column', gap: 12 });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('blocks apply when the gap leaves no room', async () => {
    const { user } = await openGroup(2, 'row');
    await retype(user, '間隔(px)', '2000');
    expect(screen.getByText('間隔が大きすぎてマスが作れません')).toBeTruthy();
    expect(screen.getByRole('button', { name: '適用' }).getAttribute('aria-disabled')).toBe('true');
  });
});

describe('TilePopover group gap limit', () => {
  it('keeps the gap of a single child within what a group can store', async () => {
    const { user, onApply } = await openGroup(1, 'row');
    await retype(user, '間隔(px)', '1e300');
    await user.click(screen.getByRole('button', { name: '適用' }));
    expect(onApply).toHaveBeenCalledWith({ direction: 'row', gap: MAX_SPACING });
  });
});

describe('TilePopover Escape while typing', () => {
  it('drops the typing first and closes on the next Escape', async () => {
    const { user, dialog } = await openGroup(2, 'row');
    const gap = within(dialog).getByLabelText<HTMLInputElement>('間隔(px)');
    await user.clear(gap);
    await user.type(gap, '12');
    await user.keyboard('{Escape}');
    expect(gap.value).toBe('0');
    expect(screen.queryByRole('dialog')).not.toBeNull();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('TilePopover focus', () => {
  const trigger = () => screen.getByRole('button', { name: '敷き詰め' });

  it('returns to the trigger after apply', async () => {
    const { user } = await open(3);
    await user.click(screen.getByRole('button', { name: '適用' }));
    await waitFor(() => expect(document.activeElement).toBe(trigger()));
  });

  it('returns to the trigger after Escape', async () => {
    const { user } = await open(3);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(document.activeElement).toBe(trigger()));
  });
});

describe('TilePopover ranges', () => {
  const field = (name: string, description: string) => screen.getByRole('spinbutton', { name, description });

  it('ties a visible range to each field', async () => {
    const { dialog } = await open(3);
    expect(field('列', '列: 1〜1000 の整数')).toBeTruthy();
    expect(field('行', '行: 1〜333 の整数')).toBeTruthy();
    expect(field('間隔(px)', '間隔(px): 0 以上')).toBeTruthy();
    expect(within(dialog).getByText('列: 1〜1000 の整数')).toBeTruthy();
  });
  it('follows the other count', async () => {
    const { user } = await open(3);
    await retype(user, '行', '10');
    expect(field('列', '列: 1〜100 の整数')).toBeTruthy();
  });
  it('tells which count to lower first when the other leaves room for only one', async () => {
    const { user } = await open(501);
    expect(field('行', '行: 1 のみ（増やすには列を減らす）')).toBeTruthy();
    await retype(user, '列', '1');
    await retype(user, '行', '501');
    expect(field('列', '列: 1 のみ（増やすには行を減らす）')).toBeTruthy();
  });
  it('ties the spacing limit to the gap of a group', async () => {
    await openGroup(2, 'row');
    expect(field('間隔(px)', `間隔(px): 0〜${String(MAX_SPACING)}`)).toBeTruthy();
  });
});

describe('TilePopover notes', () => {
  const noRoom = '間隔が大きすぎてマスが作れません';
  const overflow = 'マスに入らない 1 面は動きません';
  const field = (name: string, description: string) => screen.getByRole('spinbutton', { name, description });
  const statusOf = (dialog: HTMLElement) => within(dialog).getByRole('status');

  it('announces the no-room note from a status element that was already there and empty', async () => {
    const { user, dialog } = await open(3);
    const status = statusOf(dialog);
    expect(status.textContent).toBe('');
    await retype(user, '間隔(px)', '2000');
    expect(statusOf(dialog)).toBe(status);
    expect(status.textContent).toBe(noRoom);
  });
  it('announces the overflow note from the same status element', async () => {
    const { user, dialog } = await open(3);
    const status = statusOf(dialog);
    await retype(user, '列', '2');
    expect(statusOf(dialog)).toBe(status);
    expect(status.textContent).toBe(overflow);
  });
  it('adds the no-room note to the description of the gap field only', async () => {
    const { user } = await open(3);
    await retype(user, '間隔(px)', '2000');
    expect(field('間隔(px)', `間隔(px): 0 以上 ${noRoom}`)).toBeTruthy();
    expect(field('列', '列: 1〜1000 の整数')).toBeTruthy();
    expect(field('行', '行: 1〜333 の整数')).toBeTruthy();
  });
  it('adds the overflow note to the description of the columns and rows fields only', async () => {
    const { user } = await open(3);
    await retype(user, '列', '2');
    expect(field('列', `列: 1〜1000 の整数 ${overflow}`)).toBeTruthy();
    expect(field('行', `行: 1〜500 の整数 ${overflow}`)).toBeTruthy();
    expect(field('間隔(px)', '間隔(px): 0 以上')).toBeTruthy();
  });
  it('announces and describes the no-room note for a group', async () => {
    const { user, dialog } = await openGroup(2, 'row');
    const status = statusOf(dialog);
    expect(status.textContent).toBe('');
    await retype(user, '間隔(px)', '2000');
    expect(statusOf(dialog)).toBe(status);
    expect(status.textContent).toBe(noRoom);
    expect(field('間隔(px)', `間隔(px): 0〜${String(MAX_SPACING)} ${noRoom}`)).toBeTruthy();
  });
});

describe('TilePopover apply without room', () => {
  const noRoom = '間隔が大きすぎてマスが作れません';
  const apply = () => screen.getByRole('button', { name: '適用' });
  const forms = [
    { form: 'grid', openForm: (onApply: Parameters<typeof open>[1]) => open(3, onApply) },
    { form: 'group', openForm: (onApply: Parameters<typeof open>[1]) => openGroup(2, 'row', onApply) },
  ];
  const tabFromGap = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.clear(screen.getByLabelText('間隔(px)'));
    await user.type(screen.getByLabelText('間隔(px)'), '2000');
    await user.tab();
  };

  it.each(forms)('keeps focus on apply when the $form gap commits by Tab, and Escape still closes', async ({ openForm }) => {
    const { user, dialog } = await openForm(vi.fn());
    await tabFromGap(user);
    expect(document.activeElement).toBe(apply());
    expect(apply().getAttribute('aria-disabled')).toBe('true');
    expect(dialog.contains(document.activeElement)).toBe(true);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it.each(forms)('ignores a click and Enter on apply in the $form form', async ({ openForm }) => {
    const onApply = vi.fn();
    const { user } = await openForm(onApply);
    await tabFromGap(user);
    await user.keyboard('{Enter}');
    await user.click(apply());
    expect(onApply).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeNull();
  });
  it.each(forms)('describes the blocked apply button with the note in the $form form', async ({ openForm }) => {
    const { user } = await openForm(vi.fn());
    expect(screen.getByRole('button', { name: '適用', description: '' })).toBeTruthy();
    await retype(user, '間隔(px)', '2000');
    expect(screen.getByRole('button', { name: '適用', description: noRoom })).toBeTruthy();
  });
});
