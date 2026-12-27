// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { Provider } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { initialEditorState } from '../../editor/state';
import { gn, groupOf, mapOf, sn, surf } from '../../geometry/fixtures';
import type { ObsClient } from '../../obs/client';
import { Stage } from '.';

afterEach(cleanup);

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn();
      disconnect = vi.fn();
    },
  );
  vi.spyOn(SVGSVGElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 2400, height: 1560 } as DOMRect);
});

const renderStage = (dispatch = vi.fn()) => {
  const mapping = { ...mapOf(surf('s1', 0, 0, 100, 100)), groups: [groupOf('g1')], layers: [gn('g1', sn('s1'))] };
  const client = {} as ObsClient;
  return render(
    <Provider>
      <Stage state={initialEditorState(mapping)} dispatch={dispatch} client={client} online={false} />
    </Provider>,
  );
};

describe('Stage pasteboard', () => {
  it('extends the svg viewBox by the margin around the canvas', () => {
    expect(renderStage().container.querySelector('svg')?.getAttribute('viewBox')).toBe('-240 -240 2400 1560');
  });
});

describe('Stage double click', () => {
  it('drills into the group under the pointer from the svg root', () => {
    const dispatch = vi.fn();
    const svg = renderStage(dispatch).container.querySelector('svg');
    if (svg === null) throw new Error('no svg');
    fireEvent.doubleClick(svg, { clientX: 290, clientY: 290 });
    expect(dispatch).toHaveBeenCalledWith({ type: 'select', selection: { surfaceIds: [], groupIds: ['g1'], corner: null } });
  });
});

describe('Stage keys', () => {
  it('leaves Cmd+Z to the document-wide history keys so undo is not dispatched twice', () => {
    const dispatch = vi.fn();
    const stage = renderStage(dispatch).getByRole('application');
    fireEvent.keyDown(stage, { key: 'z', metaKey: true });
    fireEvent.keyDown(stage, { key: 'z', metaKey: true, shiftKey: true });
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('still nudges from the Stage', () => {
    const dispatch = vi.fn();
    fireEvent.keyDown(renderStage(dispatch).getByRole('application'), { key: 'ArrowLeft' });
    expect(dispatch).toHaveBeenCalledWith({ type: 'nudge', dx: -1, dy: 0 });
  });
});

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

const addControl = () => {
  const control = document.body.appendChild(document.createElement('button'));
  onTestFinished(() => control.remove());
  return control;
};

const giveBackNextFrame = (control: HTMLElement) =>
  requestAnimationFrame(() => {
    if (document.activeElement === document.body) control.focus();
  });

describe('Stage focus on mount', () => {
  it('takes focus when nothing else has it, so the arrow keys work at once', async () => {
    const stage = renderStage().getByRole('application');
    await nextFrame();
    expect(document.activeElement).toBe(stage);
  });

  it('leaves focus on the control that already has it', async () => {
    const control = addControl();
    control.focus();
    renderStage();
    await nextFrame();
    expect(document.activeElement).toBe(control);
  });

  it('leaves focus to a control that a closed popover gives it back to on the next frame', async () => {
    const control = addControl();
    giveBackNextFrame(control);
    renderStage();
    await nextFrame();
    expect(document.activeElement).toBe(control);
  });

  it('leaves focus to that control when the popover closes only after the Stage is shown', async () => {
    const control = addControl();
    const option = addControl();
    option.focus();
    renderStage();
    option.remove();
    giveBackNextFrame(control);
    await nextFrame();
    expect(document.activeElement).toBe(control);
  });
});

describe('Stage focus ring', () => {
  it('has no focus styling of its own, so the shared ring with its input modality rule applies', () => {
    const classes = [...renderStage().getByRole('application').classList];
    expect(classes.filter((name) => /focusVisible|focus-visible/.test(name))).toEqual([]);
  });
});
