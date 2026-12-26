// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Provider } from 'jotai';
import { RefreshIcon } from '@naporin0624/ui/icons';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeObs, mapping } from '../../test/fake-obs';
import { buildStore } from '../../test/store-harness';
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
