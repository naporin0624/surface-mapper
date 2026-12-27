import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { localeAtom, type Locale } from '../../i18n/locale';
import type { Mapping } from '../../model/mapping';
import { fakeObs, mapping, withCollections, type Collections } from '../../test/fake-obs';
import { recordNotices } from '../../test/notices';
import { buildStore, settle } from '../../test/store-harness';
import { activateMappingAtom, dispatchAtom, importAtom, mappingViewAtom } from '../mapping';
import { connectAtom, loadGenerationAtom, selectSourceAtom } from '../session';
import { lifecycleAtom } from '.';

const RETRY_MS = 5000;
const OTHER_OBS = { url: 'ws://other:4455', password: '' };
const noop = (): void => undefined;

/** `Map` open in collection A; B also has a `Map`. */
const opened = async (locale: Locale) => {
  const sources: Record<string, Mapping> = { Map: mapping(10), Other: mapping(20) };
  const collections: Collections = { A: sources, B: { Map: mapping(40) } };
  const obs = fakeObs(mapping(10));
  const world = withCollections(obs, collections, 'A');
  const { store } = buildStore(obs);
  store.set(localeAtom, locale);
  const notices = recordNotices(store);
  store.sub(mappingViewAtom, noop);
  store.sub(lifecycleAtom, noop);
  await settle();
  store.set(selectSourceAtom, 'Map');
  await store.set(activateMappingAtom);
  await settle();
  return {
    obs,
    world,
    collections,
    store,
    notices,
    unnamed: (): void => void obs.getSceneCollection.mockResolvedValueOnce(null).mockResolvedValueOnce(null),
    remove: (): void => void delete sources['Map'],
    startImport: () => store.set(importAtom, { source: 'Map', generation: store.get(loadGenerationAtom) }, mapping(70)),
  };
};

type Made = Awaited<ReturnType<typeof opened>>;

const LOCALES = ['ja', 'en'] as const;

const switched = { ja: 'シーンコレクションが切り替わったため、送信前の変更を破棄しました。', en: 'The scene collection changed, so unsent changes were discarded.' };
const unconfirmed = { ja: 'シーンコレクションを確認できなかったため、送信前の変更を破棄しました。', en: 'The scene collection could not be confirmed, so unsent changes were discarded.' };
const originChanged = { ja: '接続先が変わったため、送信前の変更を破棄しました。', en: 'The connection now points to another OBS address, so unsent changes were discarded.' };
const recreated = {
  ja: 'Mapping が同じ名前の別のものに入れ替わったため、送信前の変更を破棄しました。',
  en: 'The Mapping was replaced by another one of the same name, so unsent changes were discarded.',
};
const removed = { ja: 'Mapping が見つからなくなったため、送信前の変更を破棄しました。', en: 'The Mapping can no longer be found, so unsent changes were discarded.' };
const checking = { ja: 'シーンコレクションを確認中です。少し待ってからもう一度インポートしてください。', en: 'Still checking the scene collection. Wait a moment, then import again.' };
const disconnected = {
  ja: 'OBS に接続していないため、インポートできませんでした。接続してからもう一度インポートしてください。',
  en: 'Not connected to OBS, so nothing was imported. Connect, then import again.',
};

describe.each(LOCALES)('the reason given (%s)', (locale) => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each<[string, Record<Locale, string>, (made: Made) => void]>([
    ['another collection is found after a reconnect', switched, ({ world }) => world.moveTo('B')],
    ['the collection cannot be named after a reconnect', unconfirmed, ({ unnamed }) => unnamed()],
    [
      'the collection was renamed or removed meanwhile',
      unconfirmed,
      ({ world, collections }) => {
        delete collections['A'];
        world.moveTo('B');
      },
    ],
    ['the dock connects to another address', originChanged, ({ store }) => store.set(connectAtom, OTHER_OBS)],
    [
      'another address also has another collection',
      originChanged,
      ({ world, store }) => {
        world.moveTo('B');
        store.set(connectAtom, OTHER_OBS);
      },
    ],
    [
      'the collection of another address cannot be named',
      originChanged,
      ({ unnamed, store }) => {
        unnamed();
        store.set(connectAtom, OTHER_OBS);
      },
    ],
    ['the Mapping was recreated', recreated, ({ world }) => world.recreate('Map', mapping(77))],
    ['the Mapping is gone', removed, ({ remove }) => remove()],
  ])('for discarding edits when %s', async (_case, reason, happen) => {
    const made = await opened(locale);
    made.obs.dropSocket();
    made.store.set(dispatchAtom, { type: 'setGrid', size: 30 });
    happen(made);
    await settle(RETRY_MS);
    expect(made.notices()).toEqual([reason[locale]]);
    expect(made.obs.setMapping).not.toHaveBeenCalled();
  });

  it('for discarding edits when the collection is switched while connected', async () => {
    const made = await opened(locale);
    made.obs.startCollectionChange();
    made.store.set(dispatchAtom, { type: 'setGrid', size: 30 });
    made.world.moveTo('B');
    made.obs.finishCollectionChange();
    await settle(RETRY_MS);
    expect(made.notices()).toEqual([switched[locale]]);
  });

  it('for discarding edits when the connection is lost during a switch and the collection cannot be named', async () => {
    const made = await opened(locale);
    made.obs.startCollectionChange();
    made.store.set(dispatchAtom, { type: 'setGrid', size: 30 });
    made.obs.dropSocket();
    made.unnamed();
    await settle(RETRY_MS);
    expect(made.notices()).toEqual([switched[locale]]);
  });

  it.each<[string, Record<Locale, string>, (made: Made) => unknown]>([
    ['the connection is lost', disconnected, ({ obs }) => obs.dropSocket()],
    [
      'the connection is lost during a collection change',
      disconnected,
      ({ obs }) => {
        obs.startCollectionChange();
        obs.dropSocket();
      },
    ],
    ['the collection is changing', checking, ({ obs }) => obs.startCollectionChange()],
    [
      'the list has not arrived after a reconnect',
      checking,
      async ({ obs }) => {
        obs.listMappingSources.mockReturnValueOnce(new Promise(noop));
        obs.dropSocket();
        await settle(500);
      },
    ],
  ])('for refusing an import while %s', async (_case, reason, happen) => {
    const made = await opened(locale);
    await happen(made);
    expect(await made.startImport()).toBe(false);
    expect(made.notices()).toEqual([reason[locale]]);
    expect(made.obs.setMapping).not.toHaveBeenCalled();
  });
});
