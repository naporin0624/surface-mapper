import type { Mapping } from '../../model/mapping';
import type { ObsClient } from '../../obs/client';
import { canonicalJson } from '../../editor/state';
import { EMPTY_RESPONSE } from '../../i18n/localize-error';
import type { SessionState } from './session-state';

export type ImportsDeps = {
  client: ObsClient;
  source: string;
  state: SessionState;
  /** Sends an edit an import had displaced from the outbox. */
  restore: (edit: Mapping) => void;
  onSettled: () => void;
  fail: (message: string) => void;
};

type Waiting = { mapping: Mapping; resolve: (accepted: boolean) => void };

/** What the plugin holds after a reconnect; a null copy says nothing about the imports, so nothing may be sent over it. */
export type Verdict = { copy: Mapping | null; error: string };

/** The imports without an answer, oldest first. */
const createWaitingList = () => {
  let waiting: readonly Waiting[] = [];
  return {
    all: (): readonly Waiting[] => waiting,
    add: (w: Waiting): void => {
      waiting = [...waiting, w];
    },
    finish: (done: readonly Waiting[], accepted: boolean): void => {
      waiting = waiting.filter((w) => !done.includes(w));
      for (const w of done) w.resolve(accepted);
    },
  };
};

/** The newest edit the waiting imports took out of the outbox. */
const createDisplaced = ({ state, restore }: Pick<ImportsDeps, 'state' | 'restore'>) => {
  let edit: Mapping | null = null;

  const take = (): Mapping | null => {
    const taken = edit;
    edit = null;
    return taken;
  };

  return {
    current: (): Mapping | null => edit,
    put: (dropped: Mapping | null): void => {
      edit = dropped ?? edit;
    },
    forget: (): boolean => take() !== null,
    /** An edit that is no longer shown was replaced meanwhile and must not come back. */
    giveBack: (): void => {
      const taken = take();
      if (taken !== null && state.unsent() === null && state.editor().mapping === taken) restore(taken);
    },
  };
};

/** Asks what the plugin holds, since the answers may never come; null when the connection was lost again. */
const createCheck = ({ client, source, state }: Pick<ImportsDeps, 'client' | 'source' | 'state'>) => {
  let token = 0;

  const invalidate = (): void => {
    token = token + 1;
  };

  const run = async (): Promise<Verdict | null> => {
    invalidate();
    const mine = token;
    if (state.unsent() !== null) return { copy: null, error: EMPTY_RESPONSE };
    const r = await client.getMapping(source);
    if (mine !== token || !state.online() || (!r.ok && r.transport === true)) return null;
    return r.ok ? { copy: r.mapping, error: EMPTY_RESPONSE } : { copy: null, error: r.error };
  };

  return { run, invalidate };
};

/** How many of the waiting imports the plugin got to: the one it holds and those sent before it. */
const appliedCount = (waiting: readonly Waiting[], copy: Mapping | null): number => {
  const held = copy === null ? null : canonicalJson(copy);
  return waiting.findLastIndex((w) => canonicalJson(w.mapping) === held) + 1;
};

/** Direct writes to the plugin; each is settled by its answer or, when that was lost, by the check after a reconnect. */
export const createImports = (d: ImportsDeps) => {
  const waiting = createWaitingList();
  const displaced = createDisplaced(d);
  const check = createCheck(d);

  const settle = (restorable: boolean): void => {
    if (waiting.all().length === 0 && restorable) displaced.giveBack();
    if (waiting.all().length === 0) displaced.forget();
    d.onSettled();
  };

  const deliver = async (w: Waiting): Promise<void> => {
    const r = await d.client.setMapping(d.source, w.mapping);
    if (!waiting.all().includes(w)) return;
    waiting.finish([w], r.ok);
    if (!r.ok) d.fail(r.error);
    settle(!r.ok);
  };

  const send = (mapping: Mapping, dropped: Mapping | null): Promise<boolean> => {
    displaced.put(dropped);
    return new Promise((resolve) => {
      const w = { mapping, resolve };
      waiting.add(w);
      void deliver(w);
    });
  };

  const conclude = ({ copy, error }: Verdict): void => {
    const all = waiting.all();
    if (all.length === 0) return;
    const applied = appliedCount(all, copy);
    const lost = all.slice(applied);
    waiting.finish(all.slice(0, applied), true);
    waiting.finish(lost, false);
    if (lost.length > 0) d.fail(error);
    settle(copy !== null && lost.length > 0);
  };

  return {
    send,
    check: check.run,
    conclude,
    pending: (): boolean => waiting.all().length > 0,
    displaced: displaced.current,
    forgetDisplaced: displaced.forget,
    /** Stops a running check, as the source may no longer be the one it was; true when a displaced edit was lost. */
    abandon: (): boolean => {
      check.invalidate();
      return displaced.forget();
    },
  };
};
