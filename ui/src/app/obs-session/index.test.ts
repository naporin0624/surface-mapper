import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTH_FAILED_CODE, type ObsClient, type ObsConnection, type VendorResult } from '../../obs/client';
import { DEFAULT_URL, STORAGE_KEYS } from '../../storage';
import { createObsSession, type ObsSessionEvent } from '.';

type FakeConn = {
  conn: ObsConnection;
  connect: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  listMappingSources: ReturnType<typeof vi.fn>;
  listInputs: ReturnType<typeof vi.fn>;
  getSceneCollection: ReturnType<typeof vi.fn>;
  listSceneCollections: ReturnType<typeof vi.fn>;
  close: (code: number) => void;
  onClose: ReturnType<typeof vi.fn>;
  listening: () => boolean;
};

type FakeConnOptions = { replacesSocket?: boolean };

/** replacesSocket mimics obs-websocket-js: connect() closes the previous socket synchronously. */
const fakeConn = ({ replacesSocket = false }: FakeConnOptions = {}): FakeConn => {
  let closeCb: ((code: number) => void) | null = null;
  let hasSocket = false;
  const listMappingSources = vi.fn(async () => ({ ok: true, sources: [{ name: 'Map', width: 1920, height: 1080 }] }) as VendorResult<{ sources: { name: string; width: number; height: number }[] }>);
  const listInputs = vi.fn(async (): Promise<string[] | null> => ['cam']);
  const connect = vi.fn(async (_url: string, _password: string) => {
    if (replacesSocket && hasSocket) closeCb?.(1000);
    hasSocket = true;
  });
  const disconnect = vi.fn(async () => {
    hasSocket = false;
  });
  const onClose = vi.fn((cb: (code: number) => void) => {
    closeCb = cb;
    return () => {
      closeCb = null;
    };
  });
  const getSceneCollection = vi.fn(async (): Promise<string | null> => 'A');
  const listSceneCollections = vi.fn(async (): Promise<string[] | null> => ['A', 'B']);
  const client = { listMappingSources, listInputs, getSceneCollection, listSceneCollections } as unknown as ObsClient;
  const conn: ObsConnection = {
    client,
    connect,
    disconnect,
    onClose: onClose as ObsConnection['onClose'],
  };
  return { conn, connect, disconnect, listMappingSources, listInputs, getSceneCollection, listSceneCollections, close: (code) => closeCb?.(code), onClose, listening: () => closeCb !== null };
};

const memoryStorage = (initial: Record<string, string> = {}) => {
  const data = new Map(Object.entries(initial));
  return {
    data,
    read: vi.fn((key: string, fallback: string): string => data.get(key) ?? fallback),
    write: (key: string, value: string): void => {
      data.set(key, value);
    },
  };
};

const setup = (stored: Record<string, string> = {}, options: FakeConnOptions = {}) => {
  const f = fakeConn(options);
  const storage = memoryStorage(stored);
  const session = createObsSession({
    connection: f.conn,
    storage,
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  });
  const events: ObsSessionEvent[] = [];
  session.subscribe((e) => events.push(e));
  return { f, storage, session, events };
};

/** Memories by collection name, as stored for the default OBS. */
const inDefaultObs = (names: Record<string, string>) => Object.fromEntries(Object.entries(names).map(([collection, name]) => [JSON.stringify([DEFAULT_URL, collection]), name]));

const memoriesOf = (storage: ReturnType<typeof memoryStorage>): unknown => JSON.parse(storage.data.get(STORAGE_KEYS.sources) ?? '{}');

const settle = async (ms = 0): Promise<void> => {
  await vi.advanceTimersByTimeAsync(ms);
};

describe('createObsSession', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('starts idle with defaults and no selected source', () => {
    const { session } = setup({ [STORAGE_KEYS.url]: 'ws://h:1', [STORAGE_KEYS.password]: 'pw', [STORAGE_KEYS.source]: 'Map' });
    expect(session.getState()).toMatchObject({ conn: { kind: 'idle' }, settings: { url: DEFAULT_URL, password: '' }, sources: [], sourcesError: null, inputs: [], selectedSource: null });
  });

  it('start() restores the stored settings but selects nothing before the sources are listed', () => {
    const { session, events } = setup({ [STORAGE_KEYS.url]: 'ws://h:1', [STORAGE_KEYS.password]: 'pw', [STORAGE_KEYS.source]: 'Map' });
    session.start();
    expect(session.getState()).toMatchObject({ settings: { url: 'ws://h:1', password: 'pw' }, selectedSource: null });
    expect(events.some((e) => e.type === 'selectedSourceChanged')).toBe(false);
  });

  it('start() keeps default settings when nothing is stored', () => {
    const { session } = setup();
    session.start();
    expect(session.getState().settings).toEqual({ url: DEFAULT_URL, password: '' });
  });

  it('auto-connects with the stored settings on start()', async () => {
    const { session, f } = setup({ [STORAGE_KEYS.url]: 'ws://h:1', [STORAGE_KEYS.password]: 'pw' });
    session.start();
    expect(session.getState().conn.kind).toBe('connecting');
    await settle();
    expect(f.connect).toHaveBeenCalledWith('ws://h:1', 'pw');
    expect(session.getState().conn.kind).toBe('open');
  });

  it('connect(settings) persists url and password', async () => {
    const { session, storage, f } = setup();
    session.connect({ url: 'ws://x:2', password: 'secret' });
    await settle();
    expect(storage.data.get(STORAGE_KEYS.url)).toBe('ws://x:2');
    expect(storage.data.get(STORAGE_KEYS.password)).toBe('secret');
    expect(f.connect).toHaveBeenCalledWith('ws://x:2', 'secret');
    expect(session.getState().settings).toEqual({ url: 'ws://x:2', password: 'secret' });
  });

  it('retries with exponential backoff while the connection keeps failing', async () => {
    const { session, f } = setup();
    f.connect.mockRejectedValue(new Error('refused'));
    session.start();
    await settle();
    expect(session.getState().conn).toEqual({ kind: 'waiting', attempt: 1, retryInMs: 500 });
    await settle(499);
    expect(f.connect).toHaveBeenCalledTimes(1);
    await settle(1);
    expect(f.connect).toHaveBeenCalledTimes(2);
    expect(session.getState().conn).toEqual({ kind: 'waiting', attempt: 2, retryInMs: 1000 });
    await settle(1000);
    expect(session.getState().conn).toEqual({ kind: 'waiting', attempt: 3, retryInMs: 2000 });
  });

  it('retries after an open connection closes', async () => {
    const { session, f } = setup();
    session.start();
    await settle();
    f.close(1006);
    expect(session.getState().conn).toEqual({ kind: 'waiting', attempt: 1, retryInMs: 500 });
    await settle(500);
    expect(f.connect).toHaveBeenCalledTimes(2);
    expect(session.getState().conn.kind).toBe('open');
  });

  it('stops retrying after an authentication failure', async () => {
    const { session, f } = setup();
    f.connect.mockRejectedValue(Object.assign(new Error('auth'), { code: AUTH_FAILED_CODE }));
    session.start();
    await settle();
    expect(session.getState().conn.kind).toBe('auth_failed');
    await settle(60_000);
    expect(f.connect).toHaveBeenCalledTimes(1);
  });

  it('treats a 4009 close of an open connection as an auth failure', async () => {
    const { session, f } = setup();
    session.start();
    await settle();
    f.close(AUTH_FAILED_CODE);
    expect(session.getState().conn.kind).toBe('auth_failed');
  });

  it('disconnect() goes idle, cancels the retry timer and closes the socket', async () => {
    const { session, f } = setup();
    f.connect.mockRejectedValue(new Error('refused'));
    session.start();
    await settle();
    session.disconnect();
    expect(session.getState().conn.kind).toBe('idle');
    expect(f.disconnect).toHaveBeenCalledTimes(1);
    await settle(60_000);
    expect(f.connect).toHaveBeenCalledTimes(1);
  });

  it('ignores the close that follows an explicit disconnect', async () => {
    const { session, f } = setup();
    session.start();
    await settle();
    session.disconnect();
    f.close(1000);
    expect(session.getState().conn.kind).toBe('idle');
  });

  it('a late connect result after disconnect() does not reopen the session', async () => {
    const { session, f } = setup();
    let resolve: () => void = () => undefined;
    f.connect.mockImplementationOnce(() => new Promise<undefined>((r) => (resolve = () => r(undefined))));
    session.start();
    session.disconnect();
    resolve();
    await settle();
    expect(session.getState().conn.kind).toBe('idle');
  });

  it('emits connChanged with each new state', async () => {
    const { session, events } = setup();
    session.start();
    await settle();
    expect(events.filter((e) => e.type === 'connChanged').map((e) => e.type === 'connChanged' && e.conn.kind)).toEqual(['connecting', 'open']);
  });

  describe('construction has no effects', () => {
    it('construction, getState() and subscribe() touch nothing', async () => {
      const { session, f, events, storage } = setup();
      session.getState();
      await settle(60_000);
      expect(f.connect).not.toHaveBeenCalled();
      expect(f.onClose).not.toHaveBeenCalled();
      expect(storage.read).not.toHaveBeenCalled();
      expect(f.listMappingSources).not.toHaveBeenCalled();
      expect(f.listInputs).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
      expect(events).toEqual([]);
    });

    it('isDisposed() reports the lifecycle', () => {
      const { session } = setup();
      expect(session.isDisposed()).toBe(false);
      session.dispose();
      expect(session.isDisposed()).toBe(true);
    });
  });

  describe('close subscription is lazy (N1)', () => {
    it('subscribes when an attempt starts, once, and unsubscribes on disconnect()', async () => {
      const { session, f } = setup();
      session.start();
      await settle();
      session.connect({ url: 'ws://x', password: '' });
      await settle();
      expect(f.onClose).toHaveBeenCalledTimes(1);
      expect(f.listening()).toBe(true);
      session.disconnect();
      expect(f.listening()).toBe(false);
    });

    it('unsubscribes on dispose()', async () => {
      const { session, f } = setup();
      session.start();
      await settle();
      session.dispose();
      expect(f.listening()).toBe(false);
    });

    it('resubscribes when connecting again after disconnect()', async () => {
      const { session, f } = setup();
      session.start();
      await settle();
      session.disconnect();
      session.connect({ url: 'ws://x', password: '' });
      await settle();
      expect(f.listening()).toBe(true);
    });
  });

  describe('re-entrant start / connect (I1)', () => {
    it('start() twice reaches open once and never retries', async () => {
      const { session, f, events } = setup({}, { replacesSocket: true });
      session.start();
      session.start();
      await settle();
      await settle(60_000);
      expect(session.getState().conn.kind).toBe('open');
      expect(f.connect).toHaveBeenCalledTimes(1);
      expect(events.some((e) => e.type === 'connChanged' && e.conn.kind === 'waiting')).toBe(false);
    });

    it('connect(settings) while open reconnects once and stays open', async () => {
      const { session, f, events } = setup({}, { replacesSocket: true });
      session.start();
      await settle();
      events.length = 0;
      session.connect({ url: 'ws://y:3', password: 'p' });
      await settle();
      await settle(60_000);
      expect(session.getState().conn.kind).toBe('open');
      expect(f.connect).toHaveBeenCalledTimes(2);
      expect(events.some((e) => e.type === 'connChanged' && e.conn.kind === 'waiting')).toBe(false);
    });

    it('connect(settings) while connecting does not flap either', async () => {
      const { session, f } = setup({}, { replacesSocket: true });
      session.start();
      session.connect({ url: 'ws://y:3', password: 'p' });
      await settle();
      await settle(60_000);
      expect(session.getState().conn.kind).toBe('open');
      expect(f.connect).toHaveBeenCalledTimes(2);
    });

    it('a handshake rejected with 4009 still ends in auth_failed', async () => {
      const { session, f } = setup({}, { replacesSocket: true });
      f.connect.mockRejectedValue(Object.assign(new Error('auth'), { code: AUTH_FAILED_CODE }));
      session.start();
      await settle();
      expect(session.getState().conn.kind).toBe('auth_failed');
    });
  });

  describe('re-entrancy from subscribers (M3)', () => {
    it('a connChanged(connecting) subscriber calling disconnect() leaves no socket open', async () => {
      const { session, f } = setup();
      let socketOpen = false;
      f.connect.mockImplementation(async () => {
        socketOpen = true;
      });
      f.disconnect.mockImplementation(async () => {
        socketOpen = false;
      });
      session.subscribe((e) => {
        if (e.type === 'connChanged' && e.conn.kind === 'connecting') session.disconnect();
      });
      session.start();
      await settle();
      expect(session.getState().conn.kind).toBe('idle');
      expect(socketOpen).toBe(false);
    });
  });

  describe('nested emits are delivered in causal order (N2)', () => {
    it('later subscribers see connecting then idle when an earlier one disconnects', async () => {
      const { session } = setup();
      session.subscribe((e) => {
        if (e.type === 'connChanged' && e.conn.kind === 'connecting') session.disconnect();
      });
      const seen: string[] = [];
      session.subscribe((e) => {
        if (e.type === 'connChanged') seen.push(e.conn.kind);
      });
      session.start();
      await settle();
      expect(seen).toEqual(['connecting', 'idle']);
      expect(session.getState().conn.kind).toBe('idle');
    });
  });

  describe('sources and inputs', () => {
    it('does not reload sources or inputs by itself when the connection opens', async () => {
      const { session, f, events } = setup();
      session.start();
      await settle();
      expect(session.getState().conn.kind).toBe('open');
      expect(f.listMappingSources).not.toHaveBeenCalled();
      expect(f.listInputs).not.toHaveBeenCalled();
      expect(events.some((e) => e.type === 'sourcesChanged' || e.type === 'inputsChanged')).toBe(false);
    });

    it('reloadSources() and reloadInputs() fetch on demand and emit', async () => {
      const { session, f, events } = setup();
      await session.reloadSources();
      await session.reloadInputs();
      expect(f.listMappingSources).toHaveBeenCalledTimes(1);
      expect(session.getState().sources).toEqual([{ name: 'Map', width: 1920, height: 1080 }]);
      expect(session.getState().inputs).toEqual(['cam']);
      expect(events.map((e) => e.type)).toEqual(['selectedSourceChanged', 'sourcesChanged', 'listSettled', 'inputsChanged']);
    });

    it('a consumer can reload from the connChanged open event', async () => {
      const { session, f } = setup();
      session.subscribe((e) => {
        if (e.type === 'connChanged' && e.conn.kind === 'open') void session.reloadSources();
      });
      session.start();
      await settle();
      f.close(1006);
      await settle(500);
      expect(f.listMappingSources).toHaveBeenCalledTimes(2);
    });

    it('keeps the error of a failed source listing and clears it on success', async () => {
      const { session, f } = setup();
      f.listMappingSources.mockResolvedValueOnce({ ok: false, error: 'plugin missing' });
      await session.reloadSources();
      expect(session.getState().sourcesError).toBe('plugin missing');
      await session.reloadSources();
      expect(session.getState().sourcesError).toBeNull();
      expect(session.getState().sources).toHaveLength(1);
    });

    it('reloadInputs() refreshes on demand', async () => {
      const { session, f } = setup();
      f.listInputs.mockResolvedValue(['a', 'b']);
      await session.reloadInputs();
      expect(session.getState().inputs).toEqual(['a', 'b']);
    });

    describe('when the inputs cannot be listed', () => {
      const listed = async () => {
        const made = setup();
        made.session.start();
        await settle();
        await made.session.reloadSources();
        await made.session.reloadInputs();
        return made;
      };

      it('keeps the last list and asks again', async () => {
        const { session, f } = await listed();
        f.listInputs.mockResolvedValueOnce(null).mockResolvedValue(['cam', 'new']);
        await session.reloadInputs();
        expect(session.getState().inputs).toEqual(['cam']);
        await settle(500);
        expect(session.getState().inputs).toEqual(['cam', 'new']);
        expect(vi.getTimerCount()).toBe(0);
      });

      it('tells no input at all from a failure', async () => {
        const { session, f } = await listed();
        f.listInputs.mockResolvedValue([]);
        await session.reloadInputs();
        expect(session.getState().inputs).toEqual([]);
        expect(vi.getTimerCount()).toBe(0);
      });

      it('gives up after a few attempts, still with the last list', async () => {
        const { session, f } = await listed();
        f.listInputs.mockClear().mockResolvedValue(null);
        await session.reloadInputs();
        await settle(60_000);
        expect(f.listInputs).toHaveBeenCalledTimes(4);
        expect(session.getState().inputs).toEqual(['cam']);
      });

      it.each([
        ['a finished collection change', ({ session }: Awaited<ReturnType<typeof listed>>) => (session.collectionChanging(), session.collectionChanged())],
        ['a collection change whose beginning was not announced', ({ session }: Awaited<ReturnType<typeof listed>>) => session.collectionChanged()],
        ['a lost connection', ({ f }: Awaited<ReturnType<typeof listed>>) => f.close(1006)],
      ])('leaves nothing of the earlier list after %s, and asks again', async (_label, change) => {
        const made = await listed();
        const { session, f, events } = made;
        change(made);
        await settle(500);
        f.listInputs.mockResolvedValueOnce(null).mockResolvedValue(['Camera B']);
        await session.reloadInputs();
        expect(session.getState().inputs).toEqual([]);
        expect(events).toContainEqual({ type: 'inputsChanged', inputs: [] });
        await settle(500);
        expect(session.getState().inputs).toEqual(['Camera B']);
        f.listInputs.mockResolvedValueOnce(null);
        await session.reloadInputs();
        expect(session.getState().inputs).toEqual(['Camera B']);
      });

      it.each([
        ['a collection change begins', ({ session }: Awaited<ReturnType<typeof listed>>) => session.collectionChanging()],
        ['the connection is lost', ({ session }: Awaited<ReturnType<typeof listed>>) => session.disconnect()],
        ['the session is disposed', ({ session }: Awaited<ReturnType<typeof listed>>) => session.dispose()],
      ])('does not ask again once %s', async (_label, stop) => {
        const made = await listed();
        made.f.listInputs.mockResolvedValue(null);
        await made.session.reloadInputs();
        made.f.listInputs.mockClear();
        stop(made);
        await settle(60_000);
        expect(made.f.listInputs).not.toHaveBeenCalled();
      });
    });
  });

  describe('selected source', () => {
    const listed = (...names: string[]) => ({ ok: true, sources: names.map((name) => ({ name, width: 1, height: 1 })) }) as const;
    const failed = { ok: false, error: 'plugin missing' } as const;

    /** A session that has listed collection `A` with sources `Map` and `Other`, `Map` chosen by the user. */
    const chosen = async (stored: Record<string, string> = {}) => {
      const made = setup(stored);
      made.f.listMappingSources.mockResolvedValue(listed('Map', 'Other'));
      await made.session.reloadSources();
      made.session.selectSource('Map');
      made.events.length = 0;
      return made;
    };

    const show = async (made: Awaited<ReturnType<typeof chosen>>, collection: string | null, result: ReturnType<typeof listed> | typeof failed) => {
      made.f.getSceneCollection.mockResolvedValue(collection);
      made.f.listMappingSources.mockResolvedValue(result);
      await made.session.reloadSources();
    };

    const settled = (events: readonly ObsSessionEvent[]) => events.filter((e) => e.type === 'listSettled');

    it('remembers a choice for the current collection and leaves the legacy key alone', async () => {
      const { storage } = await chosen({ [STORAGE_KEYS.source]: 'Old' });
      expect(memoriesOf(storage)).toEqual(inDefaultObs({ A: 'Map' }));
      expect(storage.data.get(STORAGE_KEYS.source)).toBe('Old');
    });

    it('returns to the choice of a collection after visiting another', async () => {
      const made = await chosen();
      await show(made, 'B', listed('Wall', 'Floor'));
      expect(made.session.getState().selectedSource).toBeNull();
      made.session.selectSource('Floor');
      await show(made, 'A', listed('Map', 'Other'));
      expect(made.session.getState().selectedSource).toBe('Map');
      await show(made, 'B', listed('Wall', 'Floor'));
      expect(made.session.getState().selectedSource).toBe('Floor');
    });

    describe('in another OBS with a collection of the same name', () => {
      const OTHER_OBS = { url: 'ws://other:4455', password: '' };
      const FIRST_OBS = { url: DEFAULT_URL, password: '' };

      const move = async ({ session }: Awaited<ReturnType<typeof chosen>>, settings: typeof OTHER_OBS): Promise<void> => {
        session.connect(settings);
        await settle();
        await session.reloadSources();
      };

      it('returns to the choice made in each OBS', async () => {
        const made = await chosen();
        await move(made, OTHER_OBS);
        expect(made.session.getState().selectedSource).toBeNull();
        made.session.selectSource('Other');
        await move(made, FIRST_OBS);
        expect(made.session.getState().selectedSource).toBe('Map');
        await move(made, OTHER_OBS);
        expect(made.session.getState().selectedSource).toBe('Other');
      });

      it('remembers a choice made while connecting for the OBS that answers', async () => {
        const made = await chosen();
        made.session.connect(OTHER_OBS);
        made.session.selectSource('Other');
        await settle();
        await made.session.reloadSources();
        await move(made, FIRST_OBS);
        expect(made.session.getState().selectedSource).toBe('Map');
        await move(made, OTHER_OBS);
        expect(made.session.getState().selectedSource).toBe('Other');
      });

      it('starts from the choice stored before memories were kept per OBS', async () => {
        const made = setup({ [STORAGE_KEYS.sources]: JSON.stringify({ A: 'Other' }) });
        made.f.listMappingSources.mockResolvedValue(listed('Map', 'Other'));
        await made.session.reloadSources();
        expect(made.session.getState().selectedSource).toBe('Other');
      });
    });

    it('announces a collection switch before the selection moves', async () => {
      const made = await chosen();
      let atSwitch: string | null | undefined;
      made.session.subscribe((e) => {
        if (e.type === 'collectionSwitched') atSwitch = made.session.getState().selectedSource;
      });
      await show(made, 'B', listed('Wall'));
      expect(atSwitch).toBe('Map');
      expect(settled(made.events)).toEqual([{ type: 'listSettled', switched: true, recreated: false, reselected: true }]);
    });

    it('abandons nothing on the first list', async () => {
      const { session, events } = setup();
      session.collectionChanging();
      session.collectionChanged();
      await session.reloadSources();
      expect(events.some((e) => e.type === 'collectionSwitched')).toBe(false);
    });

    it.each([
      ['selects automatically', listed('Solo'), 'Solo'],
      ['deselects', listed('X', 'Y'), null],
      ['finds nothing', listed(), null],
    ])('stores nothing when it %s', async (_case, result, selected) => {
      const made = await chosen();
      await show(made, 'B', result);
      expect(made.session.getState().selectedSource).toBe(selected);
      expect(memoriesOf(made.storage)).toEqual(inDefaultObs({ A: 'Map' }));
    });

    it('keeps the memory through an empty list and selects again when the source is back', async () => {
      const made = await chosen();
      await show(made, 'A', listed());
      expect(made.session.getState().selectedSource).toBeNull();
      await show(made, 'A', listed('Map', 'Other'));
      expect(made.session.getState().selectedSource).toBe('Map');
    });

    it('lists nothing and keeps the selection while the collection is changing', async () => {
      const made = await chosen();
      made.session.collectionChanging();
      made.f.listMappingSources.mockClear();
      made.session.inventoryChanged();
      await settle();
      expect(made.f.listMappingSources).not.toHaveBeenCalled();
      expect(made.f.listInputs).not.toHaveBeenCalled();
      expect(made.session.getState().selectedSource).toBe('Map');
    });

    it('drops a list requested before the change started', async () => {
      const made = await chosen();
      const late = Promise.withResolvers<ReturnType<typeof listed>>();
      made.f.listMappingSources.mockReturnValueOnce(late.promise);
      const request = made.session.reloadSources();
      await settle();
      made.session.collectionChanging();
      late.resolve(listed('Partial'));
      await request;
      expect(made.session.getState().selectedSource).toBe('Map');
      expect(made.events).toEqual([{ type: 'paused' }]);
    });

    it('drops the answer of an older request that arrives last', async () => {
      const made = await chosen();
      const late = Promise.withResolvers<ReturnType<typeof listed>>();
      made.f.listMappingSources.mockReturnValueOnce(late.promise);
      const first = made.session.reloadSources();
      await settle();
      await show(made, 'B', listed('Wall'));
      late.resolve(listed('Map', 'Other'));
      await first;
      expect(made.session.getState().selectedSource).toBe('Wall');
    });

    it('does not stay changing after the connection drops', async () => {
      const made = await chosen();
      made.session.start();
      await settle();
      made.session.collectionChanging();
      made.f.close(1006);
      await settle(500);
      made.f.listMappingSources.mockClear();
      made.session.inventoryChanged();
      await settle();
      expect(made.f.listMappingSources).toHaveBeenCalledTimes(1);
    });

    it('keeps everything when listing the same collection fails', async () => {
      const made = await chosen();
      await show(made, 'A', failed);
      expect(made.session.getState()).toMatchObject({ selectedSource: 'Map', sourcesError: 'plugin missing' });
      expect(made.session.getState().sources).toHaveLength(2);
    });

    it('clears the selection and the old list when listing fails after a switch, and recovers on reload', async () => {
      const made = await chosen();
      await show(made, 'B', failed);
      expect(made.session.getState()).toMatchObject({ selectedSource: null, sources: [], sourcesError: 'plugin missing' });
      await show(made, 'B', listed('Wall'));
      expect(made.session.getState()).toMatchObject({ selectedSource: 'Wall', sourcesError: null });
    });

    it('works from the legacy name when OBS cannot name the collection', async () => {
      const made = setup({ [STORAGE_KEYS.source]: 'Other' });
      made.f.getSceneCollection.mockResolvedValue(null);
      made.f.listMappingSources.mockResolvedValue(listed('Map', 'Other'));
      await made.session.reloadSources();
      expect(made.session.getState().selectedSource).toBe('Other');
      expect(settled(made.events)).toHaveLength(1);
    });

    it('treats a change event as a switch when the name is never known', async () => {
      const made = setup();
      made.f.getSceneCollection.mockResolvedValue(null);
      await made.session.reloadSources();
      made.session.collectionChanging();
      made.session.collectionChanged();
      await made.session.reloadSources();
      expect(made.events.filter((e) => e.type === 'collectionSwitched')).toHaveLength(1);
    });

    it('keeps the last known name when one request cannot read it', async () => {
      const made = await chosen();
      await show(made, null, listed('Map', 'Other'));
      made.session.selectSource('Other');
      expect(memoriesOf(made.storage)).toEqual(inDefaultObs({ A: 'Other' }));
    });

    it('names the origin of the lists, not the OBS that is about to answer', async () => {
      const made = setup();
      expect(made.session.getState().origin).toBeNull();
      await made.session.reloadSources();
      made.session.connect({ url: 'ws://other:4455', password: '' });
      expect(made.session.getState().origin).toEqual({ url: DEFAULT_URL, collection: 'A' });
      made.f.getSceneCollection.mockResolvedValue(null);
      await made.session.reloadSources();
      expect(made.session.getState().origin).toEqual({ url: 'ws://other:4455', collection: null });
    });

    it('follows a rename of the selected source and remembers the new name', async () => {
      const made = await chosen();
      made.session.renameSource('Map', 'Wall');
      expect(made.session.getState().selectedSource).toBe('Wall');
      expect(made.session.getState().sources.map((s) => s.name)).toEqual(['Wall', 'Other']);
      expect(memoriesOf(made.storage)).toEqual(inDefaultObs({ A: 'Wall' }));
      expect(made.events).toContainEqual({ type: 'selectedSourceChanged', source: 'Wall' });
    });

    it('only passes on a rename of anything else', async () => {
      const made = await chosen();
      made.session.renameSource('Other', 'Wall');
      expect(made.session.getState().selectedSource).toBe('Map');
      expect(memoriesOf(made.storage)).toEqual(inDefaultObs({ A: 'Map' }));
      expect(made.events).toEqual([
        { type: 'renaming', rename: { kind: 'source', url: 'ws://127.0.0.1:4455', collection: 'A', from: 'Other', to: 'Wall' } },
        { type: 'sourceRenamed', from: 'Other', to: 'Wall' },
      ]);
    });

    it('selecting null keeps the memory', async () => {
      const made = await chosen();
      made.session.selectSource(null);
      expect(made.session.getState().selectedSource).toBeNull();
      expect(memoriesOf(made.storage)).toEqual(inDefaultObs({ A: 'Map' }));
    });
  });

  describe('a renamed scene collection', () => {
    const listed = (...names: string[]) => ({ ok: true, sources: names.map((name) => ({ name, width: 1, height: 1 })) }) as const;
    const failed = { ok: false, error: 'not ready' } as const;
    const RETRIES_MS = 3500;

    /** `Map` chosen in collection `A`, over an open connection. */
    const editing = async () => {
      const made = setup();
      made.f.listSceneCollections.mockResolvedValue(['A', 'C']);
      made.f.listMappingSources.mockResolvedValue(listed('Map', 'Other'));
      made.session.start();
      await settle();
      await made.session.reloadSources();
      made.session.selectSource('Map');
      made.events.length = 0;
      return made;
    };

    type Made = Awaited<ReturnType<typeof editing>>;

    const answer = ({ f }: Made, current: string | null, all: string[] | null, result: ReturnType<typeof listed> | typeof failed = listed('Map', 'Other')): void => {
      f.getSceneCollection.mockResolvedValue(current);
      f.listSceneCollections.mockResolvedValue(all);
      f.listMappingSources.mockResolvedValue(result);
    };

    /** The consumer reloads on CurrentSceneCollectionChanged. */
    const finish = async ({ session }: Made): Promise<void> => {
      session.collectionChanged();
      await session.reloadSources();
    };

    const switches = ({ events }: Made): number => events.filter((e) => e.type === 'collectionSwitched').length;

    const expectKept = (made: Made): void => {
      expect(made.session.getState()).toMatchObject({ selectedSource: 'Map', generation: 0, paused: false, origin: { url: DEFAULT_URL, collection: 'B' } });
      expect(switches(made)).toBe(0);
      expect(memoriesOf(made.storage)).toEqual(inDefaultObs({ B: 'Map' }));
    };

    const expectSwitched = (made: Made): void => {
      expect(made.session.getState()).toMatchObject({ selectedSource: null, generation: 1 });
      expect(switches(made)).toBe(1);
      expect(memoriesOf(made.storage)).toEqual(inDefaultObs({ A: 'Map' }));
    };

    it('keeps the selection when only the changed event arrives and the old name is gone (OBS 31)', async () => {
      const made = await editing();
      answer(made, 'B', ['B', 'C']);
      await finish(made);
      expectKept(made);
      expect(made.events.at(-1)).toEqual({ type: 'listSettled', switched: false, recreated: false, reselected: false });
    });

    it.each([
      ['an empty list', listed()],
      ['a partial list', listed('Other')],
      ['a full list', listed('Map', 'Other')],
      ['a failed list', failed],
    ])('waits for the changed event over %s while OBS 31 loads the renamed collection', async (_case, partial) => {
      const made = await editing();
      answer(made, 'B', ['B', 'C'], partial);
      made.session.inventoryChanged();
      await settle(100);
      expect(made.session.getState()).toMatchObject({ selectedSource: 'Map', sourcesError: null });
      expect(made.session.getState().sources).toHaveLength(2);
      answer(made, 'B', ['B', 'C']);
      await finish(made);
      await settle(RETRIES_MS);
      expectKept(made);
    });

    it('accepts the new name without any event once the wait is over (OBS 30)', async () => {
      const made = await editing();
      answer(made, 'B', ['B', 'C']);
      made.session.inventoryChanged();
      await settle(RETRIES_MS);
      expectKept(made);
      made.session.dispose();
      expect(vi.getTimerCount()).toBe(0);
    });

    it('switches once the wait is over when the open Mapping never comes back', async () => {
      const made = await editing();
      answer(made, 'B', ['B', 'C'], listed('X', 'Y'));
      made.session.inventoryChanged();
      await settle(RETRIES_MS);
      expectSwitched(made);
    });

    it('stops waiting when the connection drops', async () => {
      const made = await editing();
      answer(made, 'B', ['B', 'C']);
      made.session.inventoryChanged();
      await settle();
      made.f.connect.mockRejectedValue(new Error('refused'));
      made.f.close(1006);
      made.f.listMappingSources.mockClear();
      await settle(RETRIES_MS);
      expect(made.f.listMappingSources).not.toHaveBeenCalled();
    });

    it('drops what an earlier collection of the new name remembered', async () => {
      const made = await editing();
      made.storage.write(STORAGE_KEYS.sources, JSON.stringify(inDefaultObs({ A: 'Map', B: 'Other' })));
      answer(made, 'B', ['B', 'C']);
      await finish(made);
      expect(memoriesOf(made.storage)).toEqual(inDefaultObs({ B: 'Map' }));
    });

    it('takes a duplicate for another collection: the old name is still there', async () => {
      const made = await editing();
      answer(made, 'B', ['A', 'B', 'C'], listed('Map', 'Other', 'Third'));
      await finish(made);
      expect(switches(made)).toBe(1);
      expect(made.session.getState().generation).toBe(1);
      expect(memoriesOf(made.storage)).toEqual(inDefaultObs({ A: 'Map' }));
    });

    it('takes the switch that follows a removal for another collection', async () => {
      const made = await editing();
      made.session.collectionChanging();
      answer(made, 'B', ['B', 'C']);
      await finish(made);
      expect(switches(made)).toBe(1);
      expect(memoriesOf(made.storage)).toEqual(inDefaultObs({ A: 'Map' }));
    });

    it.each([
      ['the collections cannot be listed', 'B', null, listed('Map', 'Other', 'Third')],
      ['the Mappings cannot be listed', 'B', ['B', 'C'], failed],
      ['the open Mapping is gone', 'B', ['B', 'C'], listed('X', 'Y')],
      ['the names contradict each other', 'B', ['C'], listed('Map', 'Other')],
    ])('switches after a changed event when %s', async (_case, current, all, result) => {
      const made = await editing();
      answer(made, current, all, result);
      await finish(made);
      expect(switches(made)).toBe(1);
      expect(memoriesOf(made.storage)).toEqual(inDefaultObs({ A: 'Map' }));
    });

    it('takes a new name found after a reconnect for another collection', async () => {
      const made = await editing();
      made.f.close(1006);
      await settle(500);
      answer(made, 'B', ['B', 'C']);
      await made.session.reloadSources();
      expect(switches(made)).toBe(1);
    });

    it('recognises a rename that follows a real switch', async () => {
      const made = await editing();
      made.session.collectionChanging();
      answer(made, 'C', ['A', 'C']);
      await finish(made);
      made.session.selectSource('Map');
      answer(made, 'D', ['A', 'D']);
      await finish(made);
      expect(switches(made)).toBe(1);
      expect(memoriesOf(made.storage)).toEqual(inDefaultObs({ A: 'Map', D: 'Map' }));
    });
  });

  describe('a failed list after a reconnect', () => {
    const listed = (...names: string[]) => ({ ok: true, sources: names.map((name) => ({ name, width: 1, height: 1 })) }) as const;
    const failed = { ok: false, error: 'not ready' } as const;

    /** `Map` chosen in collection `A`, then reconnected to an OBS that refuses every request; the consumer lists on open. */
    const refused = async () => {
      const made = setup();
      made.session.subscribe((e) => {
        if (e.type === 'connChanged' && e.conn.kind === 'open') void made.session.reloadSources();
      });
      made.f.listMappingSources.mockResolvedValue(listed('Map', 'Other'));
      made.session.start();
      await settle();
      made.session.selectSource('Map');
      made.f.getSceneCollection.mockResolvedValue(null);
      made.f.listMappingSources.mockResolvedValue(failed);
      made.f.close(1006);
      await settle(499);
      made.events.length = 0;
      made.f.listMappingSources.mockClear();
      await settle(1);
      return made;
    };

    type Made = Awaited<ReturnType<typeof refused>>;

    const recover = ({ f }: Made): void => {
      f.getSceneCollection.mockResolvedValue('A');
      f.listMappingSources.mockResolvedValue(listed('Map', 'Other'));
    };

    const requests = ({ f }: Made): number => f.listMappingSources.mock.calls.length;
    const typesOf = ({ events }: Made): string[] => events.map((e) => e.type);

    it('stays paused with the selection kept, and shows the error', async () => {
      const made = await refused();
      expect(made.session.getState()).toMatchObject({ paused: true, selectedSource: 'Map', sourcesError: 'not ready' });
      expect(made.session.getState().sources).toHaveLength(2);
      expect(typesOf(made)).toContain('sourcesChanged');
      expect(typesOf(made)).not.toContain('collectionSwitched');
      expect(typesOf(made)).not.toContain('listSettled');
    });

    it('resumes in the same collection once a retry succeeds', async () => {
      const made = await refused();
      recover(made);
      await settle(500);
      expect(made.session.getState()).toMatchObject({ paused: false, selectedSource: 'Map', sourcesError: null });
      expect(typesOf(made)).not.toContain('collectionSwitched');
      expect(made.events.filter((e) => e.type === 'listSettled')).toEqual([{ type: 'listSettled', switched: false, recreated: false, reselected: false }]);
      await settle(60_000);
      expect(requests(made)).toBe(2);
    });

    it('retries after 0.5, 1 and 2 seconds, then settles with the failure', async () => {
      const made = await refused();
      for (const [index, ms] of [500, 1000, 2000].entries()) {
        await settle(ms - 1);
        expect(requests(made)).toBe(index + 1);
        expect(made.session.getState().paused).toBe(true);
        await settle(1);
        expect(requests(made)).toBe(index + 2);
      }
      expect(made.session.getState()).toMatchObject({ paused: false, selectedSource: null, sourcesError: 'not ready' });
      await settle(60_000);
      expect(requests(made)).toBe(4);
    });

    it.each<[string, (made: Made) => void]>([
      ['disconnect()', ({ session }) => session.disconnect()],
      ['dispose()', ({ session }) => session.dispose()],
      ['a collection change', ({ session }) => session.collectionChanging()],
    ])('retries nothing after %s', async (_case, stop) => {
      const made = await refused();
      stop(made);
      await settle(60_000);
      expect(requests(made)).toBe(1);
    });

    it('leaves no timer behind on dispose()', async () => {
      const made = await refused();
      // the pending retry and the pause's clock
      expect(vi.getTimerCount()).toBe(2);
      made.session.dispose();
      expect(vi.getTimerCount()).toBe(0);
    });

    it('starts over with the lists of another OBS', async () => {
      const made = await refused();
      recover(made);
      made.session.connect({ url: 'ws://other:4455', password: '' });
      await settle();
      expect(made.session.getState()).toMatchObject({ paused: false, origin: { url: 'ws://other:4455', collection: 'A' } });
      await settle(60_000);
      expect(requests(made)).toBe(2);
    });

    it('starts over when the connection drops again', async () => {
      const made = await refused();
      await settle(400);
      made.f.close(1006);
      await settle(499);
      expect(requests(made)).toBe(1);
      await settle(1);
      expect(requests(made)).toBe(2);
      await settle(499);
      expect(requests(made)).toBe(2);
      await settle(1);
      expect(requests(made)).toBe(3);
    });

    it.each<[string, (session: Made['session']) => void]>([
      ['a manual reload', (session) => void session.reloadSources()],
      ['an inventory change', (session) => session.inventoryChanged()],
    ])('drops the pending retry when %s succeeds first', async (_case, reload) => {
      const made = await refused();
      await settle(100);
      recover(made);
      reload(made.session);
      await settle();
      expect(made.session.getState().paused).toBe(false);
      await settle(60_000);
      expect(requests(made)).toBe(2);
    });

    it('schedules nothing for a failure that arrives after disconnect()', async () => {
      const made = await refused();
      const late = Promise.withResolvers<typeof failed>();
      made.f.listMappingSources.mockReturnValueOnce(late.promise);
      await settle(500);
      made.session.disconnect();
      late.resolve(failed);
      await settle(60_000);
      expect(requests(made)).toBe(2);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('replaces the pending retry when a manual reload fails too', async () => {
      const made = await refused();
      await settle(100);
      await made.session.reloadSources();
      // one retry only, beside the pause's clock
      expect(vi.getTimerCount()).toBe(2);
      await settle(499);
      expect(requests(made)).toBe(2);
      await settle(1);
      expect(requests(made)).toBe(3);
    });

    it('retries again on a reconnect that follows a collection change', async () => {
      const made = await refused();
      made.session.collectionChanging();
      made.session.collectionChanged();
      recover(made);
      await made.session.reloadSources();
      made.f.listMappingSources.mockResolvedValue(failed);
      made.f.close(1006);
      await settle(500);
      expect(made.session.getState().paused).toBe(true);
      await settle(500);
      expect(requests(made)).toBe(4);
    });

    it('schedules no retry for a reload pressed while disconnected', async () => {
      const made = await refused();
      made.session.disconnect();
      await made.session.reloadSources();
      expect(vi.getTimerCount()).toBe(0);
    });

    it('does not retry a failure after a collection change', async () => {
      const made = await refused();
      made.session.collectionChanging();
      made.session.collectionChanged();
      await made.session.reloadSources();
      expect(made.session.getState()).toMatchObject({ paused: false, selectedSource: null });
      await settle(60_000);
      expect(requests(made)).toBe(2);
    });

    it('does not retry a failure while nothing is held back', async () => {
      const made = await refused();
      recover(made);
      await settle(500);
      made.f.listMappingSources.mockResolvedValue(failed);
      await made.session.reloadSources();
      await settle(60_000);
      expect(requests(made)).toBe(3);
    });
  });

  describe('lifecycle', () => {
    it('subscribe returns an unsubscribe', async () => {
      const { session } = setup();
      const cb = vi.fn();
      const off = session.subscribe(cb);
      off();
      session.selectSource('Map');
      expect(cb).not.toHaveBeenCalled();
    });

    it('dispose() stops timers, disconnects and ignores later commands', async () => {
      const { session, f } = setup();
      f.connect.mockRejectedValue(new Error('refused'));
      session.start();
      await settle();
      session.dispose();
      expect(f.disconnect).toHaveBeenCalledTimes(1);
      await settle(60_000);
      expect(f.connect).toHaveBeenCalledTimes(1);
      session.connect({ url: 'ws://x', password: '' });
      expect(f.connect).toHaveBeenCalledTimes(1);
    });

    it('dispose() leaves no timers behind', async () => {
      const { session, f } = setup();
      f.connect.mockRejectedValue(new Error('refused'));
      session.start();
      await settle();
      expect(vi.getTimerCount()).toBe(1);
      session.dispose();
      expect(vi.getTimerCount()).toBe(0);
    });

    it('terminate() disposes after a microtask', async () => {
      const { session, f } = setup();
      session.terminate();
      expect(f.disconnect).not.toHaveBeenCalled();
      await Promise.resolve();
      expect(f.disconnect).toHaveBeenCalledTimes(1);
    });

    it('cancelTerminate() keeps the session alive', async () => {
      const { session, f } = setup();
      session.terminate();
      expect(session.cancelTerminate()).toBe(true);
      await Promise.resolve();
      expect(f.disconnect).not.toHaveBeenCalled();
      session.start();
      await settle();
      expect(session.getState().conn.kind).toBe('open');
    });

    it('cancelTerminate() reports false when nothing is pending', () => {
      expect(setup().session.cancelTerminate()).toBe(false);
    });
  });
});

describe('a pause that lasts', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const connected = async () => {
    const made = setup();
    made.session.start();
    await settle();
    await made.session.reloadSources();
    return made;
  };

  const unanswered = (made: Awaited<ReturnType<typeof connected>>): void => {
    made.f.listMappingSources.mockImplementation(() => new Promise(() => undefined));
  };

  const stalled = (made: Awaited<ReturnType<typeof connected>>): boolean => made.session.getState().stalled;

  /** As the lifecycle does: the change ends and the list is asked for at once. */
  const finishAndReload = (made: Awaited<ReturnType<typeof connected>>): void => {
    made.session.collectionChanged();
    void made.session.reloadSources();
  };

  const reopened = async (made: Awaited<ReturnType<typeof connected>>): Promise<void> => {
    made.f.close(1006);
    await settle(500);
    void made.session.reloadSources();
  };

  it('is not stalled without a pause', async () => {
    const made = await connected();
    await settle(60000);
    expect(stalled(made)).toBe(false);
  });

  it('stalls an unfinished change after 5 s, at the moment the reload stops being ignored', async () => {
    const made = await connected();
    made.session.collectionChanging();
    made.f.listMappingSources.mockClear();
    await settle(4999);
    await made.session.reloadSources();
    expect(made.f.listMappingSources).not.toHaveBeenCalled();
    expect(stalled(made)).toBe(false);
    made.events.length = 0;
    await settle(1);
    expect(stalled(made)).toBe(true);
    expect(made.events).toEqual([{ type: 'paused' }]);
    await made.session.reloadSources();
    expect(made.f.listMappingSources).toHaveBeenCalledTimes(1);
    expect(made.session.getState()).toMatchObject({ paused: false, stalled: false });
  });

  it('lists the inputs anew too when the reload gets out of an unfinished change', async () => {
    const made = await connected();
    await made.session.reloadInputs();
    made.session.collectionChanging();
    made.f.listInputs.mockResolvedValue(['Camera B']);
    await settle(5000);
    await made.session.reloadSources();
    await settle();
    expect(made.session.getState().inputs).toEqual(['Camera B']);
    expect(made.events).toContainEqual({ type: 'inputsChanged', inputs: ['Camera B'] });
  });

  it('leaves nothing of the earlier inputs when that listing fails', async () => {
    const made = await connected();
    await made.session.reloadInputs();
    made.session.collectionChanging();
    made.f.listInputs.mockResolvedValue(null);
    await settle(5000);
    await made.session.reloadSources();
    await settle();
    expect(made.session.getState().inputs).toEqual([]);
  });

  it('leaves nothing of inputs listed during the unfinished change either', async () => {
    const made = await connected();
    made.session.collectionChanging();
    await made.session.reloadInputs();
    made.f.listInputs.mockResolvedValue(null);
    await settle(5000);
    await made.session.reloadSources();
    await settle();
    expect(made.session.getState().inputs).toEqual([]);
  });

  it('leaves the inputs alone on a reload that gets out of nothing', async () => {
    const made = await connected();
    made.f.listInputs.mockClear();
    await made.session.reloadSources();
    made.session.collectionChanging();
    await made.session.reloadSources();
    await settle();
    expect(made.f.listInputs).not.toHaveBeenCalled();
  });

  it('counts anew while waiting for the list of a finished change', async () => {
    const made = await connected();
    unanswered(made);
    made.session.collectionChanging();
    await settle(3000);
    finishAndReload(made);
    await settle(4999);
    expect(stalled(made)).toBe(false);
    await settle(1);
    expect(stalled(made)).toBe(true);
  });

  it('withdraws the stall when the change finishes late, and counts anew', async () => {
    const made = await connected();
    unanswered(made);
    made.session.collectionChanging();
    await settle(5000);
    finishAndReload(made);
    expect(stalled(made)).toBe(false);
    await settle(5000);
    expect(stalled(made)).toBe(true);
  });

  it('counts anew on a second change', async () => {
    const made = await connected();
    made.session.collectionChanging();
    await settle(4000);
    made.session.collectionChanging();
    await settle(4999);
    expect(stalled(made)).toBe(false);
    await settle(1);
    expect(stalled(made)).toBe(true);
  });

  it('counts from the reopening while waiting for the list after a reconnect', async () => {
    const made = await connected();
    unanswered(made);
    await reopened(made);
    expect(made.session.getState()).toMatchObject({ conn: { kind: 'open' }, paused: true, stalled: false });
    await settle(4999);
    expect(stalled(made)).toBe(false);
    await settle(1);
    expect(stalled(made)).toBe(true);
  });

  it('does not count while the connection is down', async () => {
    const made = await connected();
    made.f.connect.mockRejectedValue(new Error('refused'));
    made.f.close(1006);
    await settle(60000);
    expect(made.session.getState()).toMatchObject({ paused: true, stalled: false });
  });

  it.each([
    ['a disconnect', (made: Awaited<ReturnType<typeof connected>>) => made.session.disconnect()],
    ['disposal', (made: Awaited<ReturnType<typeof connected>>) => made.session.dispose()],
  ])('clears the stall and its timer on %s', async (_, end) => {
    const made = await connected();
    made.session.collectionChanging();
    await settle(5000);
    end(made);
    expect(stalled(made)).toBe(false);

    const other = await connected();
    other.session.collectionChanging();
    end(other);
    await settle(60000);
    expect(stalled(other)).toBe(false);
  });

  it('does not stall once the list has ended the pause', async () => {
    const made = await connected();
    made.session.collectionChanging();
    finishAndReload(made);
    await settle(60000);
    expect(made.session.getState()).toMatchObject({ paused: false, stalled: false });
  });
});
