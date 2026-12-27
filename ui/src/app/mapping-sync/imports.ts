import type { Mapping } from '../../model/mapping';
import type { ObsClient, VendorResult } from '../../obs/client';
import { canonicalJson } from '../../editor/state';
import { EMPTY_RESPONSE } from '../../i18n/localize-error';
import type { SessionState } from './session-state';
import type { SourceName } from './source-name';

export type ImportsDeps = {
  client: ObsClient;
  source: SourceName;
  state: SessionState;
  /** Sends an edit an import had displaced from the outbox. */
  restore: (edit: Mapping) => void;
  onSettled: () => void;
  fail: (message: string) => void;
};

/** `answer` belongs to the request, so whichever session holds the entry when it comes settles it. */
type Waiting = { order: number; mapping: Mapping; resolve: (accepted: boolean) => void; answer: Promise<VendorResult<{}>> };

type Displaced = { edit: Mapping; by: number };

/** What a session that is replaced still owes for its imports; `checking`: a check after a reconnect was cut short. */
export type HandedImports = { waiting: readonly Waiting[]; displaced: Displaced | null; checking: boolean };

/** What the plugin holds after a reconnect; a null copy says nothing about the imports, so nothing may be sent over it. */
export type Verdict = { copy: Mapping | null; error: string };

/** The imports without an answer, oldest first. */
const createWaitingList = () => {
  let waiting: readonly Waiting[] = [];
  return {
    all: (): readonly Waiting[] => waiting,
    add: (...added: readonly Waiting[]): void => {
      waiting = [...waiting, ...added];
    },
    /** Empties the list without settling anything. */
    take: (): readonly Waiting[] => {
      const taken = waiting;
      waiting = [];
      return taken;
    },
    finish: (done: readonly Waiting[], accepted: boolean): void => {
      waiting = waiting.filter((w) => !done.includes(w));
      for (const w of done) w.resolve(accepted);
    },
  };
};

/** The newest edit the waiting imports took out of the outbox, and which import (by order) took it. */
const createDisplaced = ({ state, restore }: Pick<ImportsDeps, 'state' | 'restore'>) => {
  let held: Displaced | null = null;

  const take = (): Displaced | null => {
    const taken = held;
    held = null;
    return taken;
  };

  /** An edit that is no longer shown, or is about to be replaced by a held remote, must not come back. */
  const takeShown = (): Displaced | null => {
    const taken = take();
    const { mapping, pendingRemote } = state.editor();
    return state.unsent() === null && pendingRemote === null && taken?.edit === mapping ? taken : null;
  };

  return {
    current: (): Mapping | null => held?.edit ?? null,
    put: (edit: Mapping | null, by: number): void => {
      if (edit !== null) held = { edit, by };
    },
    forget: (): boolean => take() !== null,
    replace: (update: (edit: Mapping) => Mapping): void => {
      if (held !== null) held = { ...held, edit: update(held.edit) };
    },
    /** The plugin applied the import of this order, which supersedes every edit taken up to it. */
    supersede: (applied: number): void => {
      if (held !== null && held.by <= applied) held = null;
    },
    takeShown,
    giveBack: (): void => {
      const shown = takeShown();
      if (shown !== null) restore(shown.edit);
    },
  };
};

/** Asks what the plugin holds, since the answers may never come; null leaves them to the next reconnect. */
const createCheck = ({ client, source, state, fail }: Pick<ImportsDeps, 'client' | 'source' | 'state' | 'fail'>) => {
  let token = 0;
  let running = false;

  const invalidate = (): void => {
    token = token + 1;
    running = false;
  };

  const run = async (): Promise<Verdict | null> => {
    invalidate();
    const mine = token;
    if (state.unsent() !== null) return { copy: null, error: EMPTY_RESPONSE };
    running = true;
    const r = await source.ask(
      (name) => client.getMapping(name),
      () => mine === token && state.online(),
    );
    if (mine !== token) return null;
    running = false;
    if (!state.online()) return null;
    if (r.ok) return { copy: r.mapping, error: EMPTY_RESPONSE };
    if (r.transport !== true) return { copy: null, error: r.error };
    fail(r.error);
    return null;
  };

  return {
    run,
    invalidate,
    running: (): boolean => running,
    /** Changes with every check. */
    round: (): number => token,
  };
};

/** How many of the waiting imports the plugin got to: the one it holds and those sent before it. */
const appliedCount = (waiting: readonly Waiting[], copy: Mapping | null): number => {
  const held = copy === null ? null : canonicalJson(copy);
  return waiting.findLastIndex((w) => canonicalJson(w.mapping) === held) + 1;
};

type SettlementDeps = Pick<ImportsDeps, 'fail' | 'onSettled'> & { waiting: ReturnType<typeof createWaitingList>; displaced: ReturnType<typeof createDisplaced> };

/** Ends waiting imports, and decides what becomes of the edit they displaced. */
const createSettlement = ({ waiting, displaced, fail, onSettled }: SettlementDeps) => {
  const accept = (applied: readonly Waiting[]): void => {
    waiting.finish(applied, true);
    applied.forEach((w) => displaced.supersede(w.order));
  };

  const refuse = (lost: readonly Waiting[], error: string): void => {
    waiting.finish(lost, false);
    if (lost.length > 0) fail(error);
  };

  /** An edit goes back only when no import is left that it could overwrite. */
  const settle = (restorable: boolean): void => {
    if (waiting.all().length === 0) {
      if (restorable) displaced.giveBack();
      else displaced.forget();
    }
    onSettled();
  };

  return { accept, refuse, settle };
};

/** Numbers the writes to one source: an import sent again would overwrite whatever came after it. */
const createWriteOrder = () => {
  let newest = 0;
  return {
    next: (): number => {
      newest = newest + 1;
      return newest;
    },
    continueFrom: (order: number): void => {
      newest = Math.max(newest, order);
    },
    isNewest: (order: number): boolean => order === newest,
  };
};

type RequestParts = {
  waiting: ReturnType<typeof createWaitingList>;
  check: ReturnType<typeof createCheck>;
  writes: ReturnType<typeof createWriteOrder>;
};

/** Writes an import, again only while it waits here as the newest write and no check decides about it. */
const createRequest =
  ({ client, source, state }: Pick<ImportsDeps, 'client' | 'source' | 'state'>, { waiting, check, writes }: RequestParts) =>
  (order: number, mapping: Mapping): Promise<VendorResult<{}>> => {
    const round = check.round();
    const isWaiting = (): boolean => waiting.all().some((w) => w.order === order);
    return source.ask(
      (name) => client.setMapping(name, mapping),
      () => isWaiting() && writes.isNewest(order) && check.round() === round && state.online(),
    );
  };

/** Settles an import with its answer, unless something else has settled it or another session holds it by then. */
const createFollow =
  (waiting: ReturnType<typeof createWaitingList>, { accept, refuse, settle }: ReturnType<typeof createSettlement>) =>
  async (w: Waiting): Promise<void> => {
    const r = await w.answer;
    if (!waiting.all().includes(w)) return;
    if (r.ok) accept([w]);
    else refuse([w], r.error);
    settle(true);
  };

type HandoverParts = RequestParts & { displaced: ReturnType<typeof createDisplaced>; follow: (w: Waiting) => Promise<void> };

/** Moves the unanswered imports and the edit they displaced to the session that replaces this one. */
const createHandover = ({ waiting, displaced, check, writes, follow }: HandoverParts) => ({
  handOver: (): HandedImports => {
    const checking = check.running();
    check.invalidate();
    return { waiting: waiting.take(), displaced: displaced.takeShown(), checking };
  },
  adopt: (handed: HandedImports): void => {
    if (handed.displaced !== null) displaced.put(handed.displaced.edit, handed.displaced.by);
    [handed.displaced?.by ?? 0, ...handed.waiting.map((w) => w.order)].forEach(writes.continueFrom);
    waiting.add(...handed.waiting);
    handed.waiting.forEach((w) => void follow(w));
  },
});

/** Direct writes to the plugin; each is settled by its answer or, when that was lost, by the check after a reconnect. */
export const createImports = (d: ImportsDeps) => {
  const waiting = createWaitingList();
  const displaced = createDisplaced(d);
  const check = createCheck(d);
  const settlement = createSettlement({ ...d, waiting, displaced });
  const { accept, refuse, settle } = settlement;

  const writes = createWriteOrder();
  const request = createRequest(d, { waiting, check, writes });
  const follow = createFollow(waiting, settlement);

  const send = (mapping: Mapping, dropped: Mapping | null): Promise<boolean> => {
    const order = writes.next();
    displaced.put(dropped, order);
    return new Promise((resolve) => {
      const w = { order, mapping, resolve, answer: request(order, mapping) };
      waiting.add(w);
      void follow(w);
    });
  };

  const conclude = ({ copy, error }: Verdict): void => {
    const all = waiting.all();
    if (all.length === 0) return;
    const applied = appliedCount(all, copy);
    accept(all.slice(0, applied));
    refuse(all.slice(applied), error);
    settle(copy !== null);
  };

  /** The source they were sent to is gone, and nothing can tell any more whether it took them. */
  const lose = (): void => refuse(waiting.all(), EMPTY_RESPONSE);

  return {
    send,
    /** Something newer was written: the imports still waiting must not be sent again. */
    overtake: (): void => void writes.next(),
    lose,
    check: check.run,
    conclude,
    pending: (): boolean => waiting.all().length > 0,
    displaced: displaced.current,
    replaceDisplaced: displaced.replace,
    ...createHandover({ waiting, displaced, check, writes, follow }),
    /** Stops a running check, as the source may no longer be the one it was; true when a displaced edit was lost. */
    abandon: (): boolean => {
      check.invalidate();
      return displaced.forget();
    },
  };
};
