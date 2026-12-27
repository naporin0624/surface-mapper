// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ja } from '../../i18n/messages/ja';
import { downloadMapping } from '../../io/export';
import { mapping } from '../../test/fake-obs';
import { ImportExport } from '.';

vi.mock('../../io/export', () => ({ downloadMapping: vi.fn() }));

afterEach(cleanup);

const trigger = () => screen.getByRole('button', { name: 'インポート' });

/** As after the file chooser: the focus is still on Import when the file arrives. */
const openDialog = async (onApply = vi.fn(async () => true)) => {
  const user = userEvent.setup();
  render(
    <ImportExport mapping={mapping(10)} target={{ source: 'Map', generation: 0, uuid: null, arrival: 0 }} onConfirmTarget={() => true} onApply={onApply} onError={vi.fn()} onExported={vi.fn()} />,
  );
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

describe('ImportExport unreadable file', () => {
  const unreadable = {
    text: async () => {
      throw new DOMException('gone', 'NotFoundError');
    },
  };
  const pick = (file: { text: () => Promise<string> }) =>
    act(async () => {
      fireEvent.change(screen.getByLabelText(ja.importFileLabel), { target: { files: [file] } });
    });
  const setup = () => {
    const spies = { onConfirmTarget: vi.fn(() => true), onApply: vi.fn(async () => true), onError: vi.fn(), onExported: vi.fn() };
    render(<ImportExport mapping={mapping(10)} target={{ source: 'Map', generation: 0, uuid: null, arrival: 0 }} {...spies} />);
    return spies;
  };

  it('reports only that the file could not be read', async () => {
    const { onConfirmTarget, onApply, onError } = setup();
    await pick(unreadable);
    expect(onError.mock.calls).toEqual([[ja.importReadFailed]]);
    expect(onConfirmTarget).not.toHaveBeenCalled();
    expect(onApply).not.toHaveBeenCalled();
  });

  it('imports a file picked after the failure', async () => {
    const { onApply, onError } = setup();
    await pick(unreadable);
    await pick({ text: async () => JSON.stringify(mapping(10)) });
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onApply).toHaveBeenCalledTimes(1);
  });
});

describe('ImportExport export', () => {
  it('downloads once, then reports the export once', async () => {
    const user = userEvent.setup();
    const onExported = vi.fn();
    render(
      <ImportExport
        mapping={mapping(10)}
        target={{ source: 'Map', generation: 0, uuid: null, arrival: 0 }}
        onConfirmTarget={() => true}
        onApply={vi.fn(async () => true)}
        onError={vi.fn()}
        onExported={onExported}
      />,
    );
    await user.click(screen.getByRole('button', { name: ja.exportButton }));
    expect(downloadMapping).toHaveBeenCalledExactlyOnceWith(mapping(10));
    expect(onExported).toHaveBeenCalledTimes(1);
    expect(vi.mocked(downloadMapping).mock.invocationCallOrder[0]).toBeLessThan(onExported.mock.invocationCallOrder[0] ?? 0);
  });
});
