// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reportErrorAtom } from '../../atoms/toast';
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
