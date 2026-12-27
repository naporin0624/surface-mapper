import { useCallback, type RefObject } from 'react';
import { Button } from '@naporin0624/ui/button';
import { useT } from '../../i18n/use-t';
import { barCls } from '../styles.css';
import { stallCls, stallTextCls } from './styles.css';

type Props = { stalled: boolean; onReload: () => void; focusFallback: RefObject<HTMLElement | null> };

/** The status region stays mounted and empty, so that the text put into it later is announced. */
export const StallNotice = ({ stalled, onReload, focusFallback }: Props) => {
  const t = useT();
  const focusBack = useCallback((): void => focusFallback.current?.querySelector('button')?.focus(), [focusFallback]);
  // the cleanup runs before the button leaves the DOM, while it can still be seen to hold the focus
  const keepFocus = useCallback(
    (node: HTMLSpanElement) => (): void => {
      if (node.contains(document.activeElement)) focusBack();
    },
    [focusBack],
  );
  return (
    <div className={stalled ? `${stallCls} ${barCls}` : undefined}>
      <p role="status" className={stallTextCls}>
        {stalled ? t.sourceStalled : null}
      </p>
      {stalled ? (
        <span ref={keepFocus}>
          <Button
            variant="secondary"
            size="sm"
            onPress={() => {
              focusBack();
              onReload();
            }}
          >
            {t.sourceReload}
          </Button>
        </span>
      ) : null}
    </div>
  );
};
