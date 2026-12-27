import type { MappingSourceInfo, ObsClient, VendorResult } from '../../obs/client';
import { createListRetry } from './list-retry';

export type SourcesResult = VendorResult<{ sources: MappingSourceInfo[] }>;

export type CatalogDeps = {
  client: () => ObsClient;
  /** Whether a failed source list is worth retrying before it counts. */
  retries: () => boolean;
  onSources: (collection: string | null, result: SourcesResult) => void;
  /** A failed list that will be retried. */
  onRetrying: (error: string) => void;
  onInputs: (inputs: string[]) => void;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
};

const createSourcesCatalog = (d: CatalogDeps) => {
  let latest = 0;

  const request = async (): Promise<void> => {
    latest = latest + 1;
    const mine = latest;
    const client = d.client();
    // asked twice: a single unanswered request would otherwise count as a switch after a reconnect
    const collection = (await client.getSceneCollection()) ?? (await client.getSceneCollection());
    const result = await client.listMappingSources();
    if (mine === latest) settle(collection, result);
  };

  const retry = createListRetry({ retry: () => void request(), setTimer: d.setTimer, clearTimer: d.clearTimer });

  const settle = (collection: string | null, result: SourcesResult): void => {
    if (!result.ok && d.retries() && retry.next()) {
      d.onRetrying(result.error);
      return;
    }
    retry.reset();
    d.onSources(collection, result);
  };

  return {
    reload: (): Promise<void> => {
      retry.reset();
      return request();
    },
    invalidate: (): void => {
      latest = latest + 1;
      retry.reset();
    },
  };
};

const createInputsCatalog = (d: CatalogDeps) => {
  let latest = 0;

  return {
    reload: async (): Promise<void> => {
      latest = latest + 1;
      const mine = latest;
      const inputs = await d.client().listInputs();
      if (mine === latest) d.onInputs(inputs);
    },
    invalidate: (): void => {
      latest = latest + 1;
    },
  };
};

/** Source and input lists (sources with their scene collection); a newer request supersedes an older one still in flight. */
export const createCatalog = (d: CatalogDeps) => {
  const sources = createSourcesCatalog(d);
  const inputs = createInputsCatalog(d);
  let disposed = false;

  /** Makes every answer still on its way stale and cancels the scheduled retry. */
  const invalidate = (): void => {
    sources.invalidate();
    inputs.invalidate();
  };

  return {
    /** Settles after one attempt; the retries of a failed one go on by timer until invalidate(), dispose() or the next reload. */
    reloadSources: (): Promise<void> => (disposed ? Promise.resolve() : sources.reload()),
    reloadInputs: (): Promise<void> => (disposed ? Promise.resolve() : inputs.reload()),
    invalidate,
    dispose: (): void => {
      disposed = true;
      invalidate();
    },
  };
};
