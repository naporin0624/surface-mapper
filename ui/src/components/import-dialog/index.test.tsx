// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ImportDialog } from '.';

afterEach(cleanup);

const mount = () => {
  const handlers = { onScale: vi.fn(), onOverwrite: vi.fn(), onCancel: vi.fn() };
  render(<ImportDialog json={{ width: 1280, height: 720 }} current={{ width: 1920, height: 1080 }} {...handlers} />);
  return handlers;
};

describe('ImportDialog', () => {
  it('is a dialog named by its title', () => {
    mount();
    expect(screen.getByRole('dialog', { name: '解像度が違います' }).textContent).toContain('JSON: 1280×720 / 現在: 1920×1080');
  });

  it('puts the first focus on キャンセル, since an import cannot be undone', () => {
    mount();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'キャンセル' }));
  });

  it('cancels on Enter right after opening', async () => {
    const handlers = mount();
    await userEvent.keyboard('{Enter}');
    expect(handlers.onCancel).toHaveBeenCalledTimes(1);
    expect(handlers.onScale).not.toHaveBeenCalled();
    expect(handlers.onOverwrite).not.toHaveBeenCalled();
  });

  it('stays open on a press outside', async () => {
    const { onCancel } = mount();
    const overlay = screen.getByRole('dialog').parentElement?.parentElement ?? document.body;
    await userEvent.click(overlay);
    expect(onCancel).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeNull();
  });

  it('cancels on Escape', async () => {
    const { onCancel } = mount();
    await userEvent.keyboard('{Escape}');
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['スケール', 'onScale'],
    ['上書き', 'onOverwrite'],
    ['キャンセル', 'onCancel'],
  ] as const)('reports %s', async (name, handler) => {
    const handlers = mount();
    await userEvent.click(screen.getByRole('button', { name }));
    expect(handlers[handler]).toHaveBeenCalledTimes(1);
  });
});
