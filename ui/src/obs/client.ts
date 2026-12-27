import OBSWebSocket, { OBSWebSocketError } from 'obs-websocket-js';
import type { Mapping } from '../model/mapping';
import { EMPTY_RESPONSE, UNKNOWN_ERROR } from '../i18n/localize-error';
import { readMapping } from '../model/read';

/** Neither reached the plugin: `transport` (socket down) can be sent again after a reconnect, `notReady` (OBS is busy) after a while. */
export type VendorFailure = { ok: false; error: string; transport?: true; notReady?: true };

export type VendorResult<T> = ({ ok: true } & T) | VendorFailure;

export type OverlayState = {
  /** Omit to leave the plugin's current flag alone (selection-only update). */
  enabled?: boolean;
  selectedSurfaceIds: string[];
  selectedCorner: { surfaceId: string; index: number } | null;
};

/** overlayEnabled is undefined when the event did not carry it; requestId is null unless it answers a SetMapping that had one. */
export type MappingChangedHandler = (sourceName: string, mapping: Mapping, overlayEnabled: boolean | undefined, requestId: string | null) => void;

export type MappingSourceInfo = { name: string; width: number; height: number };

export interface ObsClient {
  listMappingSources(): Promise<VendorResult<{ sources: MappingSourceInfo[] }>>;
  getMapping(sourceName: string): Promise<VendorResult<{ mapping: Mapping; overlayEnabled: boolean }>>;
  /** requestId comes back on the resulting MappingChanged so the sender can recognise its own echo. */
  setMapping(sourceName: string, mapping: Mapping, requestId?: string): Promise<VendorResult<{}>>;
  setOverlay(sourceName: string, state: OverlayState): Promise<VendorResult<{}>>;
  screenshot(sourceName: string, width: number): Promise<string>;
  /** Names of OBS inputs that can be assigned to a surface (Mapping sources excluded); null when they cannot be listed. */
  listInputs(): Promise<string[] | null>;
  onMappingChanged(cb: MappingChangedHandler): () => void;
  onOverlayChanged(cb: (sourceName: string, enabled: boolean) => void): () => void;
  /** Fires when the set of OBS inputs (Mapping sources included) may have changed. */
  onInventoryChanged(cb: () => void): () => void;
  onInputCreated(cb: (name: string) => void): () => void;
  /** The current scene collection; null when OBS cannot tell. */
  getSceneCollection(): Promise<string | null>;
  /** Every scene collection; null, or no such method, when they cannot be listed. */
  listSceneCollections?(): Promise<string[] | null>;
  /** The OBS uuid of every Mapping source by name; null, or no such method, when this OBS names none. */
  listMappingUuids?(): Promise<ReadonlyMap<string, string> | null | 'failed'>;
  /** From here until onCollectionChanged the input lists are partial. */
  onCollectionChanging(cb: () => void): () => void;
  onCollectionChanged(cb: () => void): () => void;
  onInputRenamed(cb: (from: string, to: string) => void): () => void;
}

const VENDOR = 'surface-mapper';
const MAPPING_INPUT_KIND = 'surface_mapper_source';
/** obs-websocket close code for AuthenticationFailed */
export const AUTH_FAILED_CODE = 4009;
/** obs-websocket request status NotReady, e.g. while a scene collection loads */
const NOT_READY_CODE = 207;

type Reply = { ok: true; [key: string]: unknown } | VendorFailure;

const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** The library throws OBSWebSocketError from a request only when OBS answered it. */
const requestFailure = (e: unknown): VendorFailure => {
  if (!(e instanceof OBSWebSocketError)) return { ok: false, error: errorMessage(e), transport: true };
  const error = e.message === '' ? UNKNOWN_ERROR : e.message;
  return e.code === NOT_READY_CODE ? { ok: false, error, notReady: true } : { ok: false, error };
};

/** The answer of the plugin itself. */
const readReply = (data: Record<string, unknown> | undefined): Reply => {
  if (data === undefined) return { ok: false, error: EMPTY_RESPONSE };
  if (data['ok'] === true) return { ...data, ok: true };
  return { ok: false, error: typeof data['error'] === 'string' ? data['error'] : UNKNOWN_ERROR };
};

const parseMapping = (json: unknown): VendorResult<{ mapping: Mapping }> => {
  if (typeof json !== 'string') return { ok: false, error: 'mappingJson: missing' };
  try {
    const read = readMapping(JSON.parse(json));
    return read.kind === 'ok' ? { ok: true, mapping: read.mapping } : { ok: false, error: `mappingJson: ${read.message}` };
  } catch (e) {
    return { ok: false, error: `mappingJson: ${errorMessage(e)}` };
  }
};

type VendorEventPayload = { vendorName: string; eventType: string; eventData: unknown };

const eventData = (ev: VendorEventPayload, eventType: string): Record<string, unknown> | null => {
  if (ev.vendorName !== VENDOR || ev.eventType !== eventType) return null;
  if (typeof ev.eventData !== 'object' || ev.eventData === null) return null;
  return ev.eventData as Record<string, unknown>;
};

const mappingChangedHandler =
  (cb: MappingChangedHandler) =>
  (ev: VendorEventPayload): void => {
    const data = eventData(ev, 'MappingChanged');
    if (data === null) return;
    const parsed = parseMapping(data['mappingJson']);
    const name = data['sourceName'];
    const overlay = data['overlayEnabled'];
    const requestId = data['requestId'];
    if (parsed.ok && typeof name === 'string') cb(name, parsed.mapping, typeof overlay === 'boolean' ? overlay : undefined, typeof requestId === 'string' ? requestId : null);
  };

const overlayChangedHandler =
  (cb: (sourceName: string, enabled: boolean) => void) =>
  (ev: VendorEventPayload): void => {
    const data = eventData(ev, 'OverlayChanged');
    if (data === null) return;
    const name = data['sourceName'];
    const enabled = data['enabled'];
    if (typeof name === 'string' && typeof enabled === 'boolean') cb(name, enabled);
  };

export type ObsConnection = {
  client: ObsClient;
  connect(url: string, password: string): Promise<void>;
  disconnect(): Promise<void>;
  onClose(cb: (code: number) => void): () => void;
};

const listInputNames = async (obs: ObsSocket): Promise<string[] | null> => {
  try {
    const res = await obs.call('GetInputList');
    return res.inputs.flatMap((i) => (i['inputKind'] === MAPPING_INPUT_KIND || typeof i['inputName'] !== 'string' ? [] : [i['inputName']]));
  } catch (e) {
    console.warn('GetInputList failed', e);
    return null;
  }
};

/** obs-websocket names no uuid before 5.4. */
const mappingUuids = async (obs: ObsSocket): Promise<ReadonlyMap<string, string> | null | 'failed'> => {
  try {
    const { inputs } = await obs.call('GetInputList', { inputKind: MAPPING_INPUT_KIND });
    const pairs = inputs.flatMap(({ inputName, inputUuid }): [string, string][] => (typeof inputName === 'string' && typeof inputUuid === 'string' ? [[inputName, inputUuid]] : []));
    return pairs.length === inputs.length ? new Map(pairs) : null;
  } catch (e) {
    console.warn('GetInputList failed', e);
    return 'failed';
  }
};

const subscribeVendor = (obs: ObsSocket, handler: (ev: VendorEventPayload) => void): (() => void) => {
  obs.on('VendorEvent', handler);
  return () => {
    obs.off('VendorEvent', handler);
  };
};

const INVENTORY_EVENTS = ['InputCreated', 'InputRemoved', 'InputNameChanged'] as const;

type SignalEvent = (typeof INVENTORY_EVENTS)[number] | 'CurrentSceneCollectionChanging' | 'CurrentSceneCollectionChanged';

const subscribeSignals = (obs: ObsSocket, events: readonly SignalEvent[], cb: () => void): (() => void) => {
  const handler = (): void => cb();
  for (const event of events) obs.on(event, handler);
  return () => {
    for (const event of events) obs.off(event, handler);
  };
};

const subscribeRenames = (obs: ObsSocket, cb: (from: string, to: string) => void): (() => void) => {
  const handler = (e: { oldInputName: string; inputName: string }): void => cb(e.oldInputName, e.inputName);
  obs.on('InputNameChanged', handler);
  return () => {
    obs.off('InputNameChanged', handler);
  };
};

const subscribeCreations = (obs: ObsSocket, cb: (name: string) => void): (() => void) => {
  const handler = (e: { inputName: string }): void => cb(e.inputName);
  obs.on('InputCreated', handler);
  return () => {
    obs.off('InputCreated', handler);
  };
};

const readSceneCollections = async (obs: ObsSocket) => {
  try {
    return await obs.call('GetSceneCollectionList');
  } catch (e) {
    console.warn('GetSceneCollectionList failed', e);
    return null;
  }
};

const sceneCollectionName = async (obs: ObsSocket): Promise<string | null> => {
  const name: unknown = (await readSceneCollections(obs))?.currentSceneCollectionName;
  return typeof name === 'string' ? name : null;
};

const sceneCollectionNames = async (obs: ObsSocket): Promise<string[] | null> => {
  const names: unknown = (await readSceneCollections(obs))?.sceneCollections;
  return Array.isArray(names) ? names.filter((name) => typeof name === 'string') : null;
};

/** The slice of OBSWebSocket the client uses (lets tests pass a fake). */
export type ObsSocket = Pick<OBSWebSocket, 'call' | 'on' | 'off'>;

export const createClient = (obs: ObsSocket): ObsClient => {
  const call = async (requestType: string, requestData: Record<string, unknown>): Promise<Reply> => {
    try {
      const res = await obs.call('CallVendorRequest', { vendorName: VENDOR, requestType, requestData: requestData as never });
      return readReply(res.responseData as Record<string, unknown> | undefined);
    } catch (e) {
      return requestFailure(e);
    }
  };

  return {
    async listMappingSources() {
      const r = await call('ListMappingSources', {});
      if (!r.ok) return r;
      return { ok: true, sources: (r['sources'] as MappingSourceInfo[] | undefined) ?? [] };
    },
    async getMapping(sourceName) {
      const r = await call('GetMapping', { sourceName });
      if (!r.ok) return r;
      const parsed = parseMapping(r['mappingJson']);
      return parsed.ok ? { ok: true, mapping: parsed.mapping, overlayEnabled: r['overlayEnabled'] === true } : parsed;
    },
    async setMapping(sourceName, mapping, requestId) {
      const mappingJson = JSON.stringify(mapping);
      const r = await call('SetMapping', requestId === undefined ? { sourceName, mappingJson } : { sourceName, mappingJson, requestId });
      return r.ok ? { ok: true } : r;
    },
    async setOverlay(sourceName, state) {
      const selectionJson = JSON.stringify({ selectedSurfaceIds: state.selectedSurfaceIds, selectedCorner: state.selectedCorner });
      const r = await call('SetOverlay', state.enabled === undefined ? { sourceName, selectionJson } : { sourceName, enabled: state.enabled, selectionJson });
      return r.ok ? { ok: true } : r;
    },
    async screenshot(sourceName, width) {
      const res = await obs.call('GetSourceScreenshot', { sourceName, imageFormat: 'jpg', imageWidth: width, imageCompressionQuality: 70 });
      return res.imageData;
    },
    listInputs: () => listInputNames(obs),
    onMappingChanged: (cb) => subscribeVendor(obs, mappingChangedHandler(cb)),
    onOverlayChanged: (cb) => subscribeVendor(obs, overlayChangedHandler(cb)),
    onInventoryChanged: (cb) => subscribeSignals(obs, INVENTORY_EVENTS, cb),
    onInputCreated: (cb) => subscribeCreations(obs, cb),
    getSceneCollection: () => sceneCollectionName(obs),
    listSceneCollections: () => sceneCollectionNames(obs),
    listMappingUuids: () => mappingUuids(obs),
    onCollectionChanging: (cb) => subscribeSignals(obs, ['CurrentSceneCollectionChanging'], cb),
    onCollectionChanged: (cb) => subscribeSignals(obs, ['CurrentSceneCollectionChanged'], cb),
    onInputRenamed: (cb) => subscribeRenames(obs, cb),
  };
};

export const createObsConnection = (): ObsConnection => {
  const obs = new OBSWebSocket();
  const client = createClient(obs);

  return {
    client,
    async connect(url, password) {
      await obs.connect(url, password === '' ? undefined : password);
    },
    async disconnect() {
      await obs.disconnect();
    },
    onClose(cb) {
      const handler = (e: { code: number }): void => cb(e.code);
      obs.on('ConnectionClosed', handler);
      return () => {
        obs.off('ConnectionClosed', handler);
      };
    },
  };
};
