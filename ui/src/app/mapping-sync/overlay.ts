import type { ObsClient, OverlayState } from '../../obs/client';
import { selectedSurfaceIdsDeep } from '../../model/layers';
import type { SessionState } from './session-state';
import type { SourceName } from './source-name';

export type OverlayDeps = {
  client: ObsClient;
  source: SourceName;
  state: SessionState;
  initial: boolean;
  /** Whether this dock had already turned it on, in an earlier session of the source. */
  claimed: boolean;
  emit: (enabled: boolean) => void;
  fail: (message: string) => void;
};

const overlayOff = (): OverlayState => ({ enabled: false, selectedSurfaceIds: [], selectedCorner: null });

/** The flag, and whether this dock turned it on itself. */
type Flag = { enabled: boolean; owned: boolean };

/** What a toggle without an answer asked for, whether OBS has announced that value since, and whether the button waits for it. */
type Asked = { value: boolean; announced: boolean; awaited: boolean };

type ToggleId = symbol;

/** What the button shows, and what OBS is known to hold; the two agree again once no toggle is waited for. */
const createFlags = (initial: Flag, emit: (enabled: boolean) => void) => {
  let known = initial;
  let shown = initial;
  const unanswered = new Map<ToggleId, Asked>();

  const show = (next: Flag): void => {
    const changed = next.enabled !== shown.enabled;
    shown = next;
    if (changed) emit(next.enabled);
  };

  const settle = (): void => {
    if (![...unanswered.values()].some((a) => a.awaited)) show(known);
  };

  const announce = (enabled: boolean): void => {
    const asked = enabled === known.enabled ? undefined : [...unanswered].find(([, a]) => a.value === enabled && !a.announced);
    if (asked !== undefined) unanswered.set(asked[0], { ...asked[1], announced: true });
  };

  /** An announced value may have been changed again elsewhere since. */
  const afterAccepted = ({ value, announced }: Asked): Flag => (announced && known.enabled !== value ? known : { enabled: value, owned: value });

  const ask = (id: ToggleId, value: boolean): void => void unanswered.set(id, { value, announced: false, awaited: true });

  return {
    shown: (): Flag => shown,
    press: (value: boolean): ToggleId => {
      const id = Symbol('toggle');
      ask(id, value);
      show({ enabled: value, owned: value });
      return id;
    },
    /** The value to send for a toggle: a repeated request must not undo a later one. */
    request: (id: ToggleId): boolean => {
      ask(id, shown.enabled);
      return shown.enabled;
    },
    answered: (id: ToggleId, accepted: boolean): void => {
      const asked = unanswered.get(id);
      unanswered.delete(id);
      if (accepted && asked !== undefined) known = afterAccepted(asked);
      settle();
    },
    /** OBS holds this value now. */
    learn: (next: Flag): void => {
      announce(next.enabled);
      known = next;
      settle();
    },
    known: (): Flag => known,
    /** The answers may never come: whatever is learned next is shown at once. */
    stopWaiting: (): void => {
      unanswered.forEach((a, id) => unanswered.set(id, { ...a, awaited: false }));
      known = { ...known, owned: known.owned || shown.owned };
    },
  };
};

/** The plugin's overlay flag for one source. */
export const createOverlayControl = (d: OverlayDeps) => {
  const flags = createFlags({ enabled: d.initial, owned: d.claimed && d.initial }, d.emit);

  const live = (): boolean => d.state.online() && !d.state.closed();

  const selectionState = (): Pick<OverlayState, 'selectedSurfaceIds' | 'selectedCorner'> => {
    const { mapping, selection } = d.state.editor();
    return { selectedSurfaceIds: selectedSurfaceIdsDeep(mapping, selection), selectedCorner: selection.corner };
  };

  const sendSelection = (): void => {
    if (!live()) return;
    void d.source.ask((name) => d.client.setOverlay(name, selectionState()), live);
  };

  const sendToggle = async (id: ToggleId): Promise<void> => {
    const r = await d.source.ask((name) => d.client.setOverlay(name, { enabled: flags.request(id), ...selectionState() }), live);
    // a closed source may no longer exist under this name: its refusal says nothing useful
    if (d.state.closed()) return;
    flags.answered(id, r.ok);
    // offline, the source may be leaving with its scene collection; the reconnect reads the flag again
    if (!r.ok && d.state.online()) d.fail(r.error);
  };

  const toggle = (value: boolean): void => {
    if (live()) void sendToggle(flags.press(value));
  };

  const release = (): void => {
    if (flags.shown().owned && d.state.online()) void d.client.setOverlay(d.source.current(), overlayOff());
  };

  return {
    enabled: (): boolean => flags.shown().enabled,
    announce: (): void => d.emit(flags.shown().enabled),
    sendSelection,
    toggle,
    adopt: (value: boolean): void => flags.learn({ enabled: value, owned: flags.known().owned && value }),
    follow: (value: boolean): void => flags.learn({ ...flags.known(), enabled: value }),
    reconnected: flags.stopWaiting,
    release,
    owned: (): boolean => flags.shown().owned,
  };
};
