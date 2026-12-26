import type { createStore } from 'jotai';
import { vi } from 'vitest';
import { toastQueueAtom } from '../atoms/toast';

type Store = ReturnType<typeof createStore>;

/** The texts of the notices on screen, newest first. */
export const shownNotices = (store: Store): readonly string[] => store.get(toastQueueAtom).visibleToasts.map((toast) => toast.content.description ?? '');

/** Every notice raised from now on, repeats of a shown one included. */
export const recordNotices = (store: Store): (() => readonly string[]) => {
  const add = vi.spyOn(store.get(toastQueueAtom), 'add');
  return () => add.mock.calls.map(([content]) => content.description ?? '');
};
