import { css } from '../../../styled-system/css';

export const sectionCls = css({ display: 'flex', flexDirection: 'column', gap: '2', padding: '2' });
export const headingCls = css({ fontWeight: 'semibold', color: 'text.secondary' });
export const gridCls = css({
  display: 'grid',
  gridTemplateColumns: '[repeat(2, max-content)]',
  columnGap: '2',
  rowGap: '1',
  justifyContent: 'start',
  '& label': { minWidth: '4' },
  '& input': { width: '[80px]' },
});
export const hintCls = css({ color: 'text.muted' });
