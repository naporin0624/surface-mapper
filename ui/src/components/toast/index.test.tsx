// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reportErrorAtom, toastQueueAtom } from '../../atoms/toast';
import { localeAtom, type Locale } from '../../i18n/locale';
import { LocaleProvider } from '../../i18n/locale-provider';
import { Toast } from '.';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const mount = (locale: Locale = 'ja') => {
  const store = createStore();
  store.set(localeAtom, locale);
  render(
    <Provider store={store}>
      <LocaleProvider>
        <Toast />
      </LocaleProvider>
    </Provider>,
  );
  const report = (text: string) => act(() => store.set(reportErrorAtom, text));
  return { store, report };
};

const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const shown = (): string[] => screen.queryAllByRole('alert').map((n) => n.textContent ?? '');

describe('Toast', () => {
  it('shows two notices raised one after the other, each announced', () => {
    const { report } = mount();
    report('one');
    report('two');
    expect(shown()).toEqual(['エラーtwo', 'エラーone']);
  });

  it('keeps both notices raised within the same update', () => {
    const { store } = mount();
    act(() => {
      store.set(reportErrorAtom, 'one');
      store.set(reportErrorAtom, 'two');
    });
    expect(shown()).toHaveLength(2);
  });

  it('shows a notice raised before it was mounted', () => {
    const store = createStore();
    store.set(reportErrorAtom, 'early');
    render(
      <Provider store={store}>
        <Toast />
      </Provider>,
    );
    expect(shown()).toEqual(['エラーearly']);
  });
});

describe('Toast dismissal', () => {
  it('closes one notice from its 閉じる button', () => {
    const { report } = mount();
    report('one');
    report('two');
    const [first] = screen.getAllByRole('button', { name: '閉じる' });
    if (first === undefined) throw new Error('no close button');
    fireEvent.click(first);
    expect(shown()).toEqual(['エラーone']);
  });

  it('names the close button in English', () => {
    const { report } = mount('en');
    report('one');
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();
  });

  it('dismisses a notice after 5 seconds', async () => {
    const { report } = mount();
    report('one');
    await tick(4900);
    expect(shown()).toHaveLength(1);
    await tick(200);
    expect(shown()).toHaveLength(0);
  });

  it('waits while a notice has the focus', async () => {
    const { report } = mount();
    report('one');
    act(() => screen.getByRole('button', { name: '閉じる' }).focus());
    await tick(10000);
    expect(shown()).toHaveLength(1);
  });
});

const closeButton = () => screen.getByRole('button', { name: '閉じる' });
const alertOf = (text: string): HTMLElement => {
  const found = screen.getAllByRole('alert').find((n) => n.textContent === `エラー${text}`);
  if (found === undefined) throw new Error(`no notice: ${text}`);
  return found;
};
const enter = (el: Element) => fireEvent.pointerEnter(el, { pointerType: 'mouse' });
const leave = (el: Element) => fireEvent.pointerLeave(el, { pointerType: 'mouse' });

describe('Toast raised again with the same text', () => {
  it('stays 5 seconds from the last failure', async () => {
    const { report } = mount();
    report('refused');
    await tick(4500);
    report('refused');
    await tick(4900);
    expect(shown()).toEqual(['エラーrefused']);
    await tick(200);
    expect(shown()).toHaveLength(0);
  });

  it('counts from the last failure when several come within one update', async () => {
    const { store, report } = mount();
    act(() => {
      store.set(reportErrorAtom, 'refused');
      store.set(reportErrorAtom, 'refused');
    });
    await tick(4500);
    report('refused');
    await tick(4900);
    expect(shown()).toHaveLength(1);
    await tick(200);
    expect(shown()).toHaveLength(0);
  });

  it('leaves the notice on screen untouched while a drag keeps failing', async () => {
    const { store, report } = mount();
    report('refused');
    const alert = screen.getByRole('alert');
    const redraw = vi.fn<() => void>();
    store.get(toastQueueAtom).subscribe(redraw);
    for (const _ of Array.from({ length: 200 })) {
      await tick(50);
      report('refused');
    }
    expect(screen.getByRole('alert')).toBe(alert);
    expect(redraw).not.toHaveBeenCalled();
    await tick(5100);
    expect(shown()).toHaveLength(0);
  });

  it('does not lengthen the other notices', async () => {
    const { report } = mount();
    report('other');
    report('refused');
    await tick(4500);
    report('refused');
    await tick(600);
    expect(shown()).toEqual(['エラーrefused']);
  });
});

describe('Toast raised again while it is held', () => {
  it('keeps waiting for the focus, then gives the full time', async () => {
    const { report } = mount();
    report('refused');
    await tick(4500);
    act(() => closeButton().focus());
    report('refused');
    await tick(10000);
    expect(shown()).toHaveLength(1);
    act(() => closeButton().blur());
    await tick(4900);
    expect(shown()).toHaveLength(1);
    await tick(200);
    expect(shown()).toHaveLength(0);
  });

  it('keeps waiting for the pointer, then gives the full time', async () => {
    const { report } = mount();
    report('refused');
    await tick(4500);
    const region = screen.getByRole('region');
    enter(region);
    report('refused');
    await tick(10000);
    expect(shown()).toHaveLength(1);
    leave(region);
    await tick(4900);
    expect(shown()).toHaveLength(1);
    await tick(200);
    expect(shown()).toHaveLength(0);
  });
});

describe('Toast raised again after another was held', () => {
  it('restarts a notice that arrived while another was hovered', async () => {
    const { report } = mount();
    report('other');
    const region = screen.getByRole('region');
    enter(region);
    report('refused');
    await tick(1000);
    leave(region);
    await tick(3500);
    report('refused');
    await tick(1000);
    expect(alertOf('refused')).toBeTruthy();
    await tick(4100);
    expect(shown()).toHaveLength(0);
  });

  it('does not hold a new notice for the focus the closed one had', async () => {
    const { store, report } = mount();
    report('refused');
    act(() => closeButton().focus());
    act(() => {
      const queue = store.get(toastQueueAtom);
      for (const { key } of queue.visibleToasts) queue.close(key);
    });
    report('refused');
    report('refused');
    await tick(5100);
    expect(shown()).toHaveLength(0);
  });
});
