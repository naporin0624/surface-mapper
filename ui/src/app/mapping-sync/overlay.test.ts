import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VendorResult } from '../../obs/client';
import { fakeObs, mapping, type FakeObs } from '../../test/fake-obs';
import { createMappingSync, type MappingSync } from '.';

const REFUSED = { ok: false, error: 'source not found: Map' } as const;

/** A refusal counts once no rename explains it. */
const RENAME_WAIT_MS = 200;

const mount = async (obs: FakeObs) => {
  const sync = createMappingSync({
    client: obs.client,
    now: () => Date.now(),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    online: true,
  });
  const errors: string[] = [];
  sync.subscribe((e) => {
    if (e.type === 'error') errors.push(e.message);
  });
  sync.open('Map', await sync.load('Map'));
  await vi.advanceTimersByTimeAsync(0);
  return { sync, errors };
};

/** Turns the overlay on and returns the plugin's still unsent answer. */
const toggleUnanswered = (obs: FakeObs, sync: MappingSync) => {
  const answer = Promise.withResolvers<VendorResult<{}>>();
  obs.setOverlay.mockReturnValueOnce(answer.promise);
  sync.setOverlay(true);
  return async (r: VendorResult<{}>): Promise<void> => {
    answer.resolve(r);
    await vi.advanceTimersByTimeAsync(RENAME_WAIT_MS);
  };
};

describe('a refused overlay toggle', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is reported and put back while online', async () => {
    const obs = fakeObs(mapping(10));
    const { sync, errors } = await mount(obs);
    const answer = toggleUnanswered(obs, sync);
    await answer(REFUSED);
    expect(errors).toEqual([REFUSED.error]);
    expect(sync.getState().overlayEnabled).toBe(false);
  });

  it('is put back without an error when a collection change took the dock offline first', async () => {
    const obs = fakeObs(mapping(10));
    const { sync, errors } = await mount(obs);
    const answer = toggleUnanswered(obs, sync);
    sync.goOffline();
    await answer(REFUSED);
    expect(errors).toEqual([]);
    expect(sync.getState().overlayEnabled).toBe(false);
  });

  it('is reported again once the same source is back online', async () => {
    const obs = fakeObs(mapping(10));
    const { sync, errors } = await mount(obs);
    const lost = toggleUnanswered(obs, sync);
    sync.goOffline();
    await lost(REFUSED);
    await sync.reconnect();
    const answer = toggleUnanswered(obs, sync);
    await answer(REFUSED);
    expect(errors).toEqual([REFUSED.error]);
    expect(sync.getState().overlayEnabled).toBe(false);
  });
});
