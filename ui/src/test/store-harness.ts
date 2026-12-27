import { createStore } from 'jotai';
import { vi } from 'vitest';
import type { FakeObs } from './fake-obs';
import { createInstances, instancesAtom } from '../atoms/instances';
import { underlayDepsAtom } from '../atoms/underlay';
import { createMemoryUnderlayStore } from '../underlay/memory-store';

export const settle = async (ms = 0): Promise<void> => {
  await vi.advanceTimersByTimeAsync(ms);
};

export const memoryStorage = (initial: Record<string, string> = {}) => {
  const data = new Map(Object.entries(initial));
  return {
    data,
    read: (key: string, fallback: string): string => data.get(key) ?? fallback,
    write: (key: string, value: string): void => void data.set(key, value),
  };
};

/** A jotai store wired to the fake OBS with fake timers; nothing is mounted yet. */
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
  store.set(underlayDepsAtom, { ...store.get(underlayDepsAtom), store: createMemoryUnderlayStore() });
  return { store, instances };
};
