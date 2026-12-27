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

/** The plugin's overlay flag for one source. */
export const createOverlayControl = (d: OverlayDeps) => {
  let enabled = d.initial;
  /** Whether this dock turned it on itself. */
  let owned = d.claimed && d.initial;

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
    void d.source.ask((name) => d.client.setOverlay(name, selectionState()), live);
  };

  const sendToggle = async (value: boolean): Promise<void> => {
    // a repeated request must not undo a later toggle
    const r = await d.source.ask((name) => d.client.setOverlay(name, { enabled, ...selectionState() }), live);
    // a closed source may no longer exist under this name: its refusal says nothing useful
    if (r.ok || d.state.closed()) return;
    owned = false;
    setFlag(!value);
    // offline, the source may be leaving with its scene collection; the reconnect reads the flag again
    if (d.state.online()) d.fail(r.error);
  };

  const toggle = (value: boolean): void => {
    if (!live()) return;
    owned = value;
    setFlag(value);
    void sendToggle(value);
  };

  const adopt = (value: boolean): void => {
    owned = owned && value;
    setFlag(value);
  };

  const release = (): void => {
    if (owned && d.state.online()) void d.client.setOverlay(d.source.current(), overlayOff());
  };

  return {
    enabled: (): boolean => enabled,
    announce: (): void => d.emit(enabled),
    sendSelection,
    toggle,
    adopt,
    follow: setFlag,
    release,
    owned: (): boolean => owned,
  };
};
