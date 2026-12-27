import { css } from '../../../styled-system/css';

export const urlCls = css({ flex: '[0 1 220px]', minWidth: '[0]' });
export const passwordCls = css({ display: 'flex', alignItems: 'center', gap: '1', flex: '[0 1 260px]', minWidth: '[0]', '& > :first-child': { flex: '1', minWidth: '[0]' } });
export const statusCls = css({
  color: 'text.muted',
  '&[data-kind=open]': { color: 'accent.base' },
  '&[data-kind=auth_failed]': { color: 'danger.base' },
  '&[data-reserve]': { display: 'inline-flex', flexDirection: 'column' },
  '&[data-reserve]::after': { content: 'attr(data-reserve)', height: '[0]', overflow: 'hidden', visibility: 'hidden' },
});
