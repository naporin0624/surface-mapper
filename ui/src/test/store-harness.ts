import { createStore } from 'jotai';
import { vi } from 'vitest';
import type { FakeObs } from './fake-obs';
import { createInstances, instancesAtom } from '../atoms/instances';

export const settle = async (ms = 0): Promise<void> => {
  await vi.advanceTimersByTimeAsync(ms);
};

/** A jotai store wired to the fake OBS with fake timers; nothing is mounted yet. */
export const memoryStorage = (initial: Record<string, string> = {}) => {
  const data = new Map(Object.entries(initial));
  return {
    data,
    read: (key: string, fallback: string): string => data.get(key) ?? fallback,
    write: (key: string, value: string): void => void data.set(key, value),
  };
};

export const buildStore = (obs: FakeObs, storage = memoryStorage()) => {
  const store = createStore();
  const instances = createInstances({
    connection: obs.connection,
    storage,
    now: () => Date.now(),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  });
  store.set(instancesAtom, instances);
  return { store, instances };
};
