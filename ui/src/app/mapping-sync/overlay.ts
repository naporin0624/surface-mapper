import type { ObsClient, OverlayState } from '../../obs/client';
import { selectedSurfaceIdsDeep } from '../../model/layers';
import type { SessionState } from './session-state';

export type OverlayDeps = {
  client: ObsClient;
  source: string;
  state: SessionState;
  initial: boolean;
  /** Whether this dock had already turned it on, in an earlier session of the source. */
  claimed: boolean;
  emit: (enabled: boolean) => void;
  fail: (message: string) => void;
};

const overlayOff = (): OverlayState => ({ enabled: false, selectedSurfaceIds: [], selectedCorner: null });

/** Whose overlay it is: `owned` marks one this dock turned on itself, `target` the name OBS now has for the source. */
const createOwnership = (source: string, initial: boolean) => {
  let owned = initial;
  let target = source;
  return {
    owned: (): boolean => owned,
    setOwned: (value: boolean): void => {
      owned = value;
    },
    target: (): string => target,
    sourceRenamed: (from: string, to: string): void => {
      if (target === from) target = to;
    },
  };
};

/** The plugin's overlay flag for one source. */
export const createOverlayControl = (d: OverlayDeps) => {
  let enabled = d.initial;
  const { owned, setOwned, target, sourceRenamed } = createOwnership(d.source, d.claimed && d.initial);

  const live = (): boolean => d.state.online() && !d.state.closed();

  const setFlag = (value: boolean): void => {
    if (value === enabled) return;
    enabled = value;
    d.emit(value);
  };

  const selectionState = (): Pick<OverlayState, 'selectedSurfaceIds' | 'selectedCorner'> => {
    const { mapping, selection } = d.state.editor();
    return { selectedSurfaceIds: selectedSurfaceIdsDeep(mapping, selection), selectedCorner: selection.corner };
  };

  const sendSelection = (): void => {
    if (!live()) return;
    void d.client.setOverlay(target(), selectionState());
  };

  const sendToggle = async (value: boolean): Promise<void> => {
    const r = await d.client.setOverlay(target(), { enabled: value, ...selectionState() });
    // a closed source may no longer exist under this name: its refusal says nothing useful
    if (r.ok || d.state.closed()) return;
    setOwned(false);
    setFlag(!value);
    // offline, the source may be leaving with its scene collection; the reconnect reads the flag again
    if (d.state.online()) d.fail(r.error);
  };

  const toggle = (value: boolean): void => {
    if (!live()) return;
    setOwned(value);
    setFlag(value);
    void sendToggle(value);
  };

  const adopt = (value: boolean): void => {
    setOwned(owned() && value);
    setFlag(value);
  };

  const release = (): void => {
    if (owned() && d.state.online()) void d.client.setOverlay(target(), overlayOff());
  };

  return {
    enabled: (): boolean => enabled,
    announce: (): void => d.emit(enabled),
    sendSelection,
    toggle,
    adopt,
    follow: setFlag,
    release,
    sourceRenamed,
    /** The source whose overlay this dock turned on, if any. */
    ownedSource: (): string | null => (owned() ? target() : null),
    disown: (): void => setOwned(false),
  };
};
