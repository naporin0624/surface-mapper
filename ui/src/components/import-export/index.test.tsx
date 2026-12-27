// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mapping } from '../../test/fake-obs';
import { ImportExport } from '.';

afterEach(cleanup);

const trigger = () => screen.getByRole('button', { name: 'インポート' });

/** As after the file chooser: the focus is still on Import when the file arrives. */
const openDialog = async (onApply = vi.fn(async () => true)) => {
  const user = userEvent.setup();
  render(<ImportExport mapping={mapping(10)} target={{ source: 'Map', generation: 0 }} onConfirmTarget={() => true} onApply={onApply} onError={vi.fn()} />);
  act(() => trigger().focus());
  const json = JSON.stringify({ ...mapping(10), canvas: { width: 1280, height: 720 } });
  await act(async () => {
    fireEvent.change(screen.getByLabelText('インポートする JSON ファイル'), { target: { files: [{ text: async () => json }] } });
  });
  await screen.findByRole('dialog');
  return user;
};

describe('ImportExport dialog focus', () => {
  it.each(['スケール', '上書き', 'キャンセル'])('returns to Import after %s', async (name) => {
    const user = await openDialog();
    await user.click(screen.getByRole('button', { name }));
    await waitFor(() => expect(document.activeElement).toBe(trigger()));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('returns to Import after Escape', async () => {
    const user = await openDialog();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(document.activeElement).toBe(trigger()));
  });
});

describe('ImportExport confirmation', () => {
  it('closes without importing on Enter right after the file is picked', async () => {
    const onApply = vi.fn(async () => true);
    const user = await openDialog(onApply);
    await user.keyboard('{Enter}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onApply).not.toHaveBeenCalled();
  });
});
