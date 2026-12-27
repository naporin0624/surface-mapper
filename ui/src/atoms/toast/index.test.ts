import { createStore } from 'jotai';
import { describe, expect, it } from 'vitest';
import { localeAtom } from '../../i18n/locale';
import { EMPTY_RESPONSE } from '../../i18n/localize-error';
import { shownNotices } from '../../test/notices';
import { reportErrorAtom, reportExportedAtom, toastQueueAtom } from '.';

const closeFirst = (store: ReturnType<typeof createStore>): void => {
  const queue = store.get(toastQueueAtom);
  const [first] = queue.visibleToasts;
  if (first !== undefined) queue.close(first.key);
};

describe('toast atoms', () => {
  it('shows two different errors together, newest first', () => {
    const store = createStore();
    store.set(reportErrorAtom, 'one');
    store.set(reportErrorAtom, 'two');
    expect(shownNotices(store)).toEqual(['two', 'one']);
  });

  it('shows one notice for a text repeated while it is up, with nothing waiting behind it', () => {
    const store = createStore();
    Array.from({ length: 60 }).forEach(() => store.set(reportErrorAtom, 'refused'));
    expect(shownNotices(store)).toEqual(['refused']);
    closeFirst(store);
    expect(shownNotices(store)).toEqual([]);
  });

  it('shows the same text again once it is gone', () => {
    const store = createStore();
    store.set(reportErrorAtom, 'refused');
    closeFirst(store);
    store.set(reportErrorAtom, 'refused');
    expect(shownNotices(store)).toEqual(['refused']);
  });

  it('localizes the app-originated empty response message', () => {
    const store = createStore();
    store.set(localeAtom, 'en');
    store.set(reportErrorAtom, EMPTY_RESPONSE);
    expect(shownNotices(store)).toEqual(['Empty response from the plugin']);
  });

  it.each([
    ['ja', 'エクスポート', 'Mapping を JSON ファイルにエクスポートしました。'],
    ['en', 'Export', 'Exported the Mapping as a JSON file.'],
  ] as const)('reports an export as a success notice (%s)', (locale, title, description) => {
    const store = createStore();
    store.set(localeAtom, locale);
    store.set(reportExportedAtom);
    expect(store.get(toastQueueAtom).visibleToasts.map((toast) => toast.content)).toEqual([{ title, description, tone: 'ok' }]);
  });

  it('shows one notice for repeated exports', () => {
    const store = createStore();
    store.set(reportExportedAtom);
    store.set(reportExportedAtom);
    expect(shownNotices(store)).toHaveLength(1);
  });
});
