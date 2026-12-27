import type { Mapping } from '../../model/mapping';
import type { ObsClient, VendorResult } from '../../obs/client';
import { createSendQueue } from '../../editor/send-queue';
import { canonicalJson } from '../../editor/state';
import type { RequestIds } from './request-ids';
import type { SessionState } from './session-state';
import type { SourceName } from './source-name';

export type OutboxDeps = {
  client: ObsClient;
  source: SourceName;
  state: SessionState;
  intervalMs: number;
  now: () => number;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
  nextRequestId: RequestIds;
  onSent: (requestId: string, json: string) => void;
  onSettled: () => void;
  onSubmit: () => void;
  onDrained: () => void;
  /** Whether an import still waits for its answer and may give an edit back. */
  importing: () => boolean;
  fail: (message: string) => void;
};

/** SetMapping that follows a rename, unless it was given up meanwhile. */
const createWriter = ({ client, source, state, nextRequestId, onSent }: Pick<OutboxDeps, 'client' | 'source' | 'state' | 'nextRequestId' | 'onSent'>) => {
  let epoch = 0;

  return {
    /** Rejecting (not resolving ok:false) tells the queue the connection is down: keep and resend later. */
    write: async (m: Mapping): Promise<VendorResult<{}>> => {
      if (!state.online()) throw new Error('offline');
      const mine = epoch;
      const requestId = nextRequestId();
      if (!state.closed()) onSent(requestId, canonicalJson(m));
      const r = await source.ask(
        (name) => client.setMapping(name, m, requestId),
        () => mine === epoch && state.online(),
      );
      // a transport failure can settle before the online flag flips, and a given up write must not settle the edit resent since
      if (!r.ok && (r.transport === true || !state.online() || mine !== epoch)) throw new Error(r.error);
      return r;
    },
    giveUpUnanswered: (): void => {
      epoch = epoch + 1;
    },
  };
};

/** Local edits on their way to the plugin: the send queue plus the newest mapping not yet answered. */
export const createOutbox = (d: OutboxDeps) => {
  const { state } = d;
  const writer = createWriter(d);
  let draining = false;

  const finishDrain = (): void => {
    if (!draining || state.unsent() !== null || d.importing()) return;
    queue.dispose();
    d.onDrained();
  };

  const send = async (m: Mapping) => {
    const r = await writer.write(m);
    if (state.unsent() !== m) return r;
    state.setUnsent(null);
    d.onSettled();
    finishDrain();
    return r;
  };

  const queue = createSendQueue({ send, onError: d.fail, intervalMs: d.intervalMs, now: d.now, setTimer: d.setTimer, clearTimer: d.clearTimer });

  const submit = (m: Mapping, dragging: boolean): void => {
    d.onSubmit();
    state.setUnsent(m);
    queue.enqueue(m, { dragging });
  };

  const discard = (): Mapping | null => {
    const dropped = state.unsent();
    writer.giveUpUnanswered();
    queue.discard();
    state.setUnsent(null);
    return dropped;
  };

  /** Flush what is pending; true when an unanswered edit or import keeps the outbox alive until it is settled. */
  const release = (): boolean => {
    queue.flush();
    draining = state.unsent() !== null || d.importing();
    if (!draining) queue.dispose();
    return draining;
  };

  const reconnect = (): void => {
    writer.giveUpUnanswered();
    queue.onReconnect();
  };

  return {
    submit,
    flush: (): void => queue.flush(),
    reconnect,
    discard,
    release,
    finishDrain,
    dispose: (): void => queue.dispose(),
  };
};
