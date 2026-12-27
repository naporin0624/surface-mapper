import type { MappingSourceInfo, ObsClient, VendorResult } from '../../obs/client';
import { createListRetry } from './list-retry';
import type { UuidAnswer } from './source-identity';

export type SourcesResult = VendorResult<{ sources: MappingSourceInfo[] }>;

/** One answer from OBS; a null collection could not be named, null collections could not be listed. */
export type Listing = { collection: string | null; collections: readonly string[] | null; uuids: UuidAnswer; result: SourcesResult };

export type CatalogDeps = {
  client: () => ObsClient;
  /** Whether a failed source list is worth retrying before it counts. */
  retries: () => boolean;
  /** Whether a later list should decide instead, e.g. as the collection may still be loading. */
  unfinished: (listing: Listing) => boolean;
  onSources: (listing: Listing) => void;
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
    const collections = (await client.listSceneCollections?.()) ?? null;
    const result = await client.listMappingSources();
    // asked last, as close as possible to the writes that rely on it
    const uuids = (await client.listMappingUuids?.()) ?? null;
    if (mine === latest) settle({ collection, collections, uuids, result });
  };

  const retry = createListRetry({ retry: () => void request(), setTimer: d.setTimer, clearTimer: d.clearTimer });

  const settle = (listing: Listing): void => {
    const { result } = listing;
    if (d.unfinished(listing) && retry.next()) return;
    if (!result.ok && d.retries() && retry.next()) {
      d.onRetrying(result.error);
      return;
    }
    retry.reset();
    d.onSources(listing);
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
  /** Whether the last list may belong to another collection or OBS than the next one. */
  let outdated = false;

  const settle = (inputs: string[] | null): void => {
    if (inputs === null) retry.next();
    else retry.reset();
    if (inputs === null && !outdated) return;
    outdated = false;
    d.onInputs(inputs ?? []);
  };

  const request = async (): Promise<void> => {
    latest = latest + 1;
    const mine = latest;
    const inputs = await d.client().listInputs();
    if (mine === latest) settle(inputs);
  };

  const retry = createListRetry({ retry: () => void request(), setTimer: d.setTimer, clearTimer: d.clearTimer });

  return {
    reload: (): Promise<void> => {
      retry.reset();
      return request();
    },
    invalidate: (): void => {
      latest = latest + 1;
      outdated = true;
      retry.reset();
    },
  };
};

/** Source and input lists (sources with their scene collection); a newer request supersedes an older one still in flight. */
export const createCatalog = (d: CatalogDeps) => {
  const sources = createSourcesCatalog(d);
  const inputs = createInputsCatalog(d);
  let disposed = false;

  /** Makes every answer still on its way stale and cancels the scheduled retries; the lists are to be asked for anew. */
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
