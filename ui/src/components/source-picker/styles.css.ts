import { css } from '../../../styled-system/css';

// The label takes part of the basis; below 240px of room the reload button moves to the next line.
export const fieldCls = css({
  flex: '[1 1 280px]',
  minWidth: '[0]',
  maxWidth: '[520px]',
  '& button': { minWidth: '[min(240px, 100%)]', maxWidth: '[480px]' },
  // The library fades a disabled field as a whole; with no source its message has to stay readable.
  '&[data-empty] button': { opacity: '[1]', borderColor: 'border.subtle' },
  '&[data-empty] button svg': { opacity: 0.5 },
});
export const errorCls = css({ color: 'danger.base' });
