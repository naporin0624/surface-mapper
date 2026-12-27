import { css } from '../../styled-system/css';

export const rowCls = css({ display: 'flex', alignItems: 'center', gap: '2', flexWrap: 'wrap' });

export const barCls = css({ paddingInline: '2', paddingBlock: '1', bg: 'bg.surface', borderBottomWidth: '1px', borderBottomStyle: 'solid', borderBottomColor: 'border.subtle' });

// ButtonGroup shares its parent's width between the options and has no wrapping of its own.
// This sizes each one to its name and wraps them when they do not fit a narrow dock.
export const fitCls = css({ width: '[fit-content]', maxWidth: 'full', '& [role="radiogroup"]': { flexWrap: 'wrap' }, '& [role="radio"]': { flexBasis: '[auto]' } });

// The values the number fields next to it accept.
export const rangesCls = css({ display: 'flex', flexWrap: 'wrap', columnGap: '3', margin: '0', color: 'text.muted' });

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
