// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Provider, useAtomValue } from 'jotai';
import { RefreshIcon } from '@naporin0624/ui/icons';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeObs, mapping } from '../../test/fake-obs';
import { buildStore } from '../../test/store-harness';
import { lifecycleAtom } from '../../atoms/lifecycle';
import { selectSourceAtom } from '../../atoms/session';
import { glyph, glyphOf } from '../../test/glyph';
import { SourcePicker } from '.';

afterEach(cleanup);

describe('SourcePicker reload', () => {
  it('reloads sources from an icon-only button named 再読み込み', async () => {
    const { store, instances } = buildStore(fakeObs(mapping(10)));
    const reload = vi.spyOn(instances.session, 'reloadSources').mockResolvedValue(undefined);
    render(
      <Provider store={store}>
        <SourcePicker />
      </Provider>,
    );
    const button = screen.getByRole('button', { name: '再読み込み' });
    expect(button.textContent).toBe('');
    expect(glyphOf(button)).toBe(glyph(RefreshIcon));
    await userEvent.click(button);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe('SourcePicker field', () => {
  const show = () => {
    const { store } = buildStore(fakeObs(mapping(10)));
    render(
      <Provider store={store}>
        <SourcePicker />
      </Provider>,
    );
    return screen.getByRole('button', { name: /ソース(?!を)/ });
  };

  it('keeps the field between 240px and 480px wide', () => {
    const classes = show().closest('[data-mapping-field]')?.className;
    expect(classes).toContain('[&_button]:min-w_[min(240px,_100%)]');
    expect(classes).toContain('[&_button]:max-w_[480px]');
  });

  it('is disabled and says inside that there is no Mapping source', () => {
    const trigger = show();
    expect(trigger.hasAttribute('disabled')).toBe(true);
    expect(trigger.textContent).toContain('Mapping ソースがありません');
  });

  it('marks the empty field so that its message is not faded with it', () => {
    const field = show().closest('[data-mapping-field]');
    expect(field?.hasAttribute('data-empty')).toBe(true);
    expect(field?.className).toContain('[&[data-empty]_button]:op_[1]');
  });
});

const Mounted = () => {
  useAtomValue(lifecycleAtom);
  return <SourcePicker />;
};

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const text = '確認が終わらないため、変更を送信していません。再読み込みすると送信を再開できます。送信前の変更は破棄される場合があります。';

const changing = async () => {
  const obs = fakeObs(mapping(10));
  const { store, instances } = buildStore(obs);
  render(
    <Provider store={store}>
      <Mounted />
    </Provider>,
  );
  await advance(0);
  await act(async () => store.set(selectSourceAtom, 'Map'));
  const region = screen.getByRole('status');
  await act(async () => obs.startCollectionChange());
  return { obs, instances, region };
};

const reloadIcon = () => screen.getAllByRole('button', { name: '再読み込み' })[0] as HTMLElement;
const noticeButton = () => screen.getAllByRole('button', { name: '再読み込み' })[1];

const useFakeClock = (): void => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
};

describe('SourcePicker stall notice', () => {
  useFakeClock();

  it('is an empty status region until the pause has lasted 5 s', async () => {
    const { region } = await changing();
    await advance(4999);
    expect(region.textContent).toBe('');
    expect(noticeButton()).toBeUndefined();
    await advance(1);
    expect(screen.getByRole('status')).toBe(region);
    expect(region.textContent).toBe(text);
    expect(noticeButton()?.textContent).toBe('再読み込み');
    expect(region.contains(noticeButton() ?? null)).toBe(false);
  });
});

describe('SourcePicker stall notice focus', () => {
  useFakeClock();

  it('leaves the pause from its button and moves the focus to the reload icon once the notice has gone', async () => {
    const { instances, region } = await changing();
    await advance(5000);
    const button = noticeButton() as HTMLElement;
    button.focus();
    fireEvent.click(button);
    await advance(0);
    expect(instances.session.getState().paused).toBe(false);
    expect(region.textContent).toBe('');
    expect(noticeButton()).toBeUndefined();
    expect(document.activeElement).toBe(reloadIcon());
  });

  it('keeps the focus on its button while the notice stays after a press', async () => {
    const { obs } = await changing();
    await advance(5000);
    obs.listMappingSources.mockReturnValueOnce(new Promise(() => undefined));
    const button = noticeButton() as HTMLElement;
    button.focus();
    fireEvent.click(button);
    await advance(0);
    expect(noticeButton()).toBe(button);
    expect(document.activeElement).toBe(button);
    await act(async () => obs.finishCollectionChange());
    await advance(0);
    expect(document.activeElement).toBe(reloadIcon());
  });

  it('moves the focus to the reload icon when the notice goes away on its own', async () => {
    const { obs } = await changing();
    await advance(5000);
    noticeButton()?.focus();
    await act(async () => obs.finishCollectionChange());
    await advance(0);
    expect(noticeButton()).toBeUndefined();
    expect(document.activeElement).toBe(reloadIcon());
  });

  it('leaves the focus alone when it was elsewhere', async () => {
    const { obs } = await changing();
    await advance(5000);
    await act(async () => obs.finishCollectionChange());
    await advance(0);
    expect(document.activeElement).toBe(document.body);
  });
});
