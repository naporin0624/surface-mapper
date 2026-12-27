// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Dispatch } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { UiAction } from './reducer';
import { ImportDialog } from '../components/import-dialog';
import { ToolPopover } from '../components/tool-popover';
import { useHistoryKeys } from './use-history-keys';

afterEach(cleanup);

const Harness = ({ dispatch }: { dispatch: Dispatch<UiAction> }) => {
  useHistoryKeys(dispatch);
  return (
    <>
      <button type="button">layer</button>
      <input aria-label="x" />
    </>
  );
};

describe('useHistoryKeys', () => {
  it('dispatches undo / redo for Cmd+Z from anywhere in the document', () => {
    const dispatch = vi.fn();
    render(<Harness dispatch={dispatch} />);
    fireEvent.keyDown(screen.getByRole('button', { name: 'layer' }), { key: 'z', metaKey: true });
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true, shiftKey: true });
    expect(dispatch.mock.calls).toEqual([[{ type: 'undo' }], [{ type: 'redo' }]]);
  });

  it('prevents the default only when it handles the key', () => {
    render(<Harness dispatch={vi.fn()} />);
    expect(fireEvent.keyDown(screen.getByRole('button', { name: 'layer' }), { key: 'z', metaKey: true, cancelable: true })).toBe(false);
    expect(fireEvent.keyDown(screen.getByRole('textbox', { name: 'x' }), { key: 'z', metaKey: true, cancelable: true })).toBe(true);
  });

  it('leaves Cmd+Z inside a text field to the browser', () => {
    const dispatch = vi.fn();
    render(<Harness dispatch={dispatch} />);
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'x' }), { key: 'z', metaKey: true });
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('skips keys another handler already consumed', () => {
    const dispatch = vi.fn();
    render(<Harness dispatch={dispatch} />);
    const button = screen.getByRole('button', { name: 'layer' });
    button.addEventListener('keydown', (e) => e.preventDefault());
    fireEvent.keyDown(button, { key: 'z', metaKey: true, cancelable: true });
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('stops listening after unmount', () => {
    const dispatch = vi.fn();
    render(<Harness dispatch={dispatch} />).unmount();
    fireEvent.keyDown(document.body, { key: 'z', metaKey: true });
    expect(dispatch).not.toHaveBeenCalled();
  });
});

const historyKeys = [
  { key: 'z', metaKey: true },
  { key: 'z', ctrlKey: true },
  { key: 'z', metaKey: true, shiftKey: true },
  { key: 'z', ctrlKey: true, shiftKey: true },
];

const WithImport = ({ dispatch, open }: { dispatch: Dispatch<UiAction>; open: boolean }) => (
  <>
    <Harness dispatch={dispatch} />
    {open && <ImportDialog json={{ width: 1280, height: 720 }} current={{ width: 1920, height: 1080 }} onScale={vi.fn()} onOverwrite={vi.fn()} onCancel={vi.fn()} />}
  </>
);

describe('useHistoryKeys with the import dialog', () => {
  it('leaves the mapping alone while it is open, with the focus inside or on body', () => {
    const dispatch = vi.fn();
    render(<WithImport dispatch={dispatch} open />);
    const inside = screen.getByRole('button', { name: 'キャンセル' });
    [...historyKeys, { key: 'y', ctrlKey: true }].forEach((init) => {
      fireEvent.keyDown(inside, init);
      fireEvent.keyDown(document.body, init);
    });
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('works again once it is closed', () => {
    const dispatch = vi.fn();
    const { rerender } = render(<WithImport dispatch={dispatch} open />);
    rerender(<WithImport dispatch={dispatch} open={false} />);
    historyKeys.forEach((init) => fireEvent.keyDown(document.body, init));
    expect(dispatch.mock.calls.map(([a]) => (a as UiAction).type)).toEqual(['undo', 'undo', 'redo', 'redo']);
  });
});

const WithPopover = ({ dispatch }: { dispatch: Dispatch<UiAction> }) => (
  <>
    <Harness dispatch={dispatch} />
    <ToolPopover label="Align" icon={null} rows={[[{ id: 'left', label: 'Left', icon: null, onAction: vi.fn() }]]} />
  </>
);

describe('useHistoryKeys with a popover', () => {
  it('leaves the mapping alone while it is open, wherever the focus is', async () => {
    const dispatch = vi.fn();
    render(<WithPopover dispatch={dispatch} />);
    await userEvent.click(screen.getByRole('button', { name: 'Align' }));
    const targets = [document.activeElement ?? document.body, screen.getByRole('button', { name: 'Left' }), document.body];
    targets.forEach((target) => historyKeys.forEach((init) => fireEvent.keyDown(target, init)));
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('works again once it is closed', async () => {
    const dispatch = vi.fn();
    render(<WithPopover dispatch={dispatch} />);
    await userEvent.click(screen.getByRole('button', { name: 'Align' }));
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    historyKeys.forEach((init) => fireEvent.keyDown(document.body, init));
    expect(dispatch.mock.calls.map(([a]) => (a as UiAction).type)).toEqual(['undo', 'undo', 'redo', 'redo']);
  });
});
