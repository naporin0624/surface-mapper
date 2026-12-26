import type { MappingSourceInfo, ObsClient, VendorResult } from '../../obs/client';

export type SourcesResult = VendorResult<{ sources: MappingSourceInfo[] }>;

export type CatalogDeps = {
  client: () => ObsClient;
  onSources: (collection: string | null, result: SourcesResult) => void;
  onInputs: (inputs: string[]) => void;
};

/** Source and input lists (sources with their scene collection); a newer request supersedes an older one still in flight. */
export const createCatalog = (d: CatalogDeps) => {
  let sourcesRequest = 0;
  let inputsRequest = 0;
  let disposed = false;

  const reloadSources = async (): Promise<void> => {
    sourcesRequest = sourcesRequest + 1;
    const mine = sourcesRequest;
    const client = d.client();
    // asked twice: a single unanswered request would otherwise count as a switch after a reconnect
    const collection = (await client.getSceneCollection()) ?? (await client.getSceneCollection());
    const result = await client.listMappingSources();
    if (!disposed && mine === sourcesRequest) d.onSources(collection, result);
  };

  const reloadInputs = async (): Promise<void> => {
    inputsRequest = inputsRequest + 1;
    const mine = inputsRequest;
    const inputs = await d.client().listInputs();
    if (!disposed && mine === inputsRequest) d.onInputs(inputs);
  };

  return {
    reloadSources,
    reloadInputs,
    /** Makes every answer still on its way stale. */
    invalidate: (): void => {
      sourcesRequest = sourcesRequest + 1;
      inputsRequest = inputsRequest + 1;
    },
    dispose: (): void => {
      disposed = true;
    },
  };
};
