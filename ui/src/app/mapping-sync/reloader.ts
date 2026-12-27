import type { Mapping } from '../../model/mapping';
import type { ObsClient } from '../../obs/client';
import type { SessionState } from './session-state';
import type { SourceName } from './source-name';

export type ReloaderDeps = {
  client: ObsClient;
  source: SourceName;
  state: SessionState;
  applyLoad: (mapping: Mapping) => void;
  applyReconnect: (mapping: Mapping) => void;
  adoptOverlay: (enabled: boolean) => void;
  fail: (message: string) => void;
};

/** GetMapping refreshes; any later invalidate() (edit, offline, close) makes an unanswered one stale. */
export const createReloader = (d: ReloaderDeps) => {
  let token = 0;

  const invalidate = (): void => {
    token = token + 1;
  };

  const fetchPlugin = async () => {
    invalidate();
    const mine = token;
    const isStale = (): boolean => d.state.closed() || mine !== token;
    const r = await d.source.ask(
      (name) => d.client.getMapping(name),
      () => !isStale(),
    );
    return isStale() ? null : r;
  };

  const reloadInto = async (apply: (mapping: Mapping) => void): Promise<void> => {
    const r = await fetchPlugin();
    if (r === null) return;
    if (!r.ok) {
      d.fail(r.error);
      return;
    }
    apply(r.mapping);
    d.adoptOverlay(r.overlayEnabled);
  };

  const refreshOverlay = async (): Promise<void> => {
    const r = await fetchPlugin();
    if (r?.ok === true) d.adoptOverlay(r.overlayEnabled);
  };

  return {
    reload: (): Promise<void> => reloadInto(d.applyLoad),
    reloadAfterReconnect: (): Promise<void> => reloadInto(d.applyReconnect),
    refreshOverlay,
    invalidate,
  };
};
