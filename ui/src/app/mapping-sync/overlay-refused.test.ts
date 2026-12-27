import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ObsClient, OverlayState, VendorResult } from '../../obs/client';
import { fakeObs, mapping } from '../../test/fake-obs';
import { createMappingSync } from '.';

const REFUSED = { ok: false, error: 'refused' } as const;
const NOT_READY = { ok: false, error: 'not ready', notReady: true } as const;

const settle = async (ms = 0): Promise<void> => {
  await vi.advanceTimersByTimeAsync(ms);
};

/** `Map` open next to `Other`; each toggle waits until the plugin takes or refuses it. */
const mount = async (initial = false) => {
  const plugin: { on: boolean; answers: 'late' | 'not ready' | 'at once' } = { on: initial, answers: 'late' };
  const requests: { enabled: boolean; answer: (r: VendorResult<{}>) => void }[] = [];
  const listeners = new Set<(name: string, enabled: boolean) => void>();
  const announce = (enabled: boolean): void => listeners.forEach((cb) => cb('Map', enabled));
  const setFlag = (enabled: boolean): void => {
    if (plugin.on === enabled) return;
    plugin.on = enabled;
    announce(enabled);
  };
  const setOverlay = async (_name: string, { enabled }: OverlayState): Promise<VendorResult<{}>> => {
    if (enabled === undefined) return { ok: true };
    if (plugin.answers === 'not ready') return NOT_READY;
    if (plugin.answers === 'at once') {
      setFlag(enabled);
      return { ok: true };
    }
    const answer = Promise.withResolvers<VendorResult<{}>>();
    requests.push({ enabled, answer: answer.resolve });
    return answer.promise;
  };
  const client: ObsClient = {
    ...fakeObs(mapping(10)).client,
    getMapping: async () => ({ ok: true, mapping: mapping(10), overlayEnabled: plugin.on }),
    setOverlay,
    onOverlayChanged: (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
  const sync = createMappingSync({
    client,
    now: () => Date.now(),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    online: true,
  });
  const errors: string[] = [];
  const shown: boolean[] = [];
  sync.watchRemote();
  sync.open('Map', await sync.load('Map'));
  sync.subscribe((e) => {
    if (e.type === 'error') errors.push(e.message);
    if (e.type === 'overlayChanged') shown.push(e.enabled);
  });
  await settle();
  const next = () => {
    const request = requests.shift();
    if (request === undefined) throw new Error('nothing was sent');
    return request;
  };
  return {
    sync,
    plugin,
    errors,
    /** Every value the button went through. */
    shown,
    changeElsewhere: setFlag,
    /** An OverlayChanged that comes apart from the answer. */
    announce,
    enabled: (): boolean => sync.getState().overlayEnabled,
    press: (...values: boolean[]): void => values.forEach((v) => sync.setOverlay(v)),
    accept: async (): Promise<void> => {
      const { enabled, answer } = next();
      setFlag(enabled);
      answer({ ok: true });
      await settle();
    },
    /** Taken without an OverlayChanged event. */
    acceptQuietly: async (): Promise<void> => {
      const { enabled, answer } = next();
      plugin.on = enabled;
      answer({ ok: true });
      await settle();
    },
    refuse: async (): Promise<void> => {
      next().answer(REFUSED);
      await settle();
    },
    /** The oldest request will never be answered. */
    forgetRequest: (): void => void next(),
    /** What leaving the Mapping asks of its overlay. */
    leave: async (): Promise<boolean[]> => {
      sync.open('Other', await sync.load('Other'));
      return requests.map((r) => r.enabled);
    },
  };
};

describe('overlay toggles answered late', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('goes back to off when on and off are both refused', async () => {
    const w = await mount();
    w.press(true, false);
    await w.refuse();
    expect(w.enabled()).toBe(false);
    await w.refuse();
    expect(w.enabled()).toBe(false);
    expect(w.errors).toEqual(['refused', 'refused']);
    expect(await w.leave()).toEqual([]);
  });

  it('goes back to on when off and on are both refused, and leaves it to whoever turned it on', async () => {
    const w = await mount(true);
    w.press(false, true);
    await w.refuse();
    await w.refuse();
    expect(w.enabled()).toBe(true);
    expect(await w.leave()).toEqual([]);
  });

  it.each([
    ['with', 'accept'],
    ['without', 'acceptQuietly'],
  ] as const)('goes back to on, still its own, when only off is refused, %s an event for on', async (_case, take) => {
    const w = await mount();
    w.press(true, false);
    await w[take]();
    await w.refuse();
    expect(w.enabled()).toBe(true);
    expect(await w.leave()).toEqual([false]);
  });

  it('goes back to on, still its own, when it was turned off much later and refused', async () => {
    const w = await mount();
    w.press(true);
    await w.accept();
    w.press(false);
    await w.refuse();
    expect(w.enabled()).toBe(true);
    expect(await w.leave()).toEqual([false]);
  });

  it('ends off when on is refused and off accepted', async () => {
    const w = await mount();
    w.press(true, false);
    await w.refuse();
    await w.accept();
    expect(w.enabled()).toBe(false);
    expect(await w.leave()).toEqual([]);
  });

  it('keeps showing the last press while its answer is awaited', async () => {
    const w = await mount();
    w.press(true, false, true);
    await w.refuse();
    expect(w.enabled()).toBe(true);
    await w.accept();
    await w.accept();
    expect(w.shown).toEqual([true, false, true]);
    expect(await w.leave()).toEqual([false]);
  });

  it('does not flicker through the events of its own presses', async () => {
    const w = await mount();
    w.press(true, false);
    await w.accept();
    expect(w.enabled()).toBe(false);
    await w.accept();
    expect(w.shown).toEqual([true, false]);
  });

  it('goes back to what another dock changed while the refusal was awaited', async () => {
    const w = await mount();
    w.press(true);
    w.changeElsewhere(true);
    w.press(false);
    await w.refuse();
    await w.refuse();
    expect(w.enabled()).toBe(true);
    expect(await w.leave()).toEqual([]);
  });

  it('follows another dock that turned it off again before the acceptance arrived', async () => {
    const w = await mount();
    w.press(true);
    w.changeElsewhere(true);
    w.changeElsewhere(false);
    await w.acceptQuietly();
    expect(w.enabled()).toBe(false);
    expect(await w.leave()).toEqual([]);
  });

  it.each([true, false])('shows what OBS holds (%s) after a reconnect, when the answer was lost', async (held) => {
    const w = await mount();
    w.press(true);
    w.sync.goOffline();
    w.changeElsewhere(held);
    await w.sync.reconnect();
    expect(w.enabled()).toBe(held);
    w.press(!held);
    await settle();
    await w.refuse();
    await w.refuse();
    expect(w.enabled()).toBe(held);
  });

  it('still owns an overlay whose acceptance arrives only after a reconnect', async () => {
    const w = await mount();
    w.press(true);
    w.sync.goOffline();
    await w.sync.reconnect();
    await w.accept();
    expect(w.enabled()).toBe(true);
    expect(await w.leave()).toEqual([false]);
  });

  it('follows another dock that turned it on after a press that changed nothing', async () => {
    const w = await mount();
    w.press(true, false);
    await w.refuse();
    w.announce(true);
    await w.acceptQuietly();
    expect(w.enabled()).toBe(true);
    expect(await w.leave()).toEqual([]);
  });

  const lostOnce = async () => {
    const w = await mount();
    w.press(true);
    w.sync.goOffline();
    await w.sync.reconnect();
    w.forgetRequest();
    expect(w.enabled()).toBe(false);
    return w;
  };

  it('follows another dock that turned it off again, also after an earlier answer was lost', async () => {
    const w = await lostOnce();
    w.press(true);
    w.announce(true);
    w.announce(false);
    await w.acceptQuietly();
    expect(w.enabled()).toBe(false);
  });

  it('ends off when both events of on and off come before their answers, also after an earlier answer was lost', async () => {
    const w = await lostOnce();
    w.press(true, false);
    w.announce(true);
    w.announce(false);
    await w.acceptQuietly();
    await w.acceptQuietly();
    expect(w.enabled()).toBe(false);
    expect(await w.leave()).toEqual([]);
  });

  it('ends off when the answer for off overtakes its event', async () => {
    const w = await mount();
    w.press(true, false);
    w.announce(true);
    await w.acceptQuietly();
    await w.acceptQuietly();
    w.announce(false);
    expect(w.enabled()).toBe(false);
    expect(await w.leave()).toEqual([]);
  });

  it('owns what it turned on when a value read before the press arrives in between', async () => {
    const w = await mount();
    const reloaded = w.sync.reload();
    w.press(true);
    await reloaded;
    await w.acceptQuietly();
    w.announce(true);
    expect(w.shown).toEqual([true]);
    expect(await w.leave()).toEqual([false]);
  });

  describe.each([false, true])('while OBS is not ready, starting from %s', (initial) => {
    const pressedTwice = async () => {
      const w = await mount(initial);
      w.plugin.answers = 'not ready';
      w.press(!initial);
      await settle(1000);
      w.press(initial);
      return w;
    };

    it('goes back to what OBS holds once both presses are given up', async () => {
      const w = await pressedTwice();
      await settle(10_000);
      expect(w.enabled()).toBe(initial);
      expect(w.errors).toEqual(['not ready', 'not ready']);
      w.plugin.answers = 'late';
      expect(await w.leave()).toEqual([]);
    });

    it.each([
      ['the second press first', 1000],
      ['only the second press', 3000],
    ])('ends as OBS does when it takes %s', async (_case, ms) => {
      const w = await pressedTwice();
      await settle(ms);
      w.plugin.answers = 'at once';
      await settle(10_000);
      expect(w.enabled()).toBe(initial);
      expect(w.enabled()).toBe(w.plugin.on);
    });

    it('goes back after a single press is given up', async () => {
      const w = await mount(initial);
      w.plugin.answers = 'not ready';
      w.press(!initial);
      await settle(10_000);
      expect(w.enabled()).toBe(initial);
      w.plugin.answers = 'late';
      expect(await w.leave()).toEqual([]);
    });
  });

  it('says nothing about a refusal after it was closed', async () => {
    const w = await mount();
    w.press(true);
    w.sync.close();
    await w.refuse();
    expect(w.errors).toEqual([]);
  });
});
