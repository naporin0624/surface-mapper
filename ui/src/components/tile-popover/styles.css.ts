import { css } from '../../../styled-system/css';

export const bodyCls = css({ display: 'flex', flexDirection: 'column', gap: '2', width: '[min(264px, calc(100vw - 40px))]' });
export const hintCls = css({ margin: '0', color: 'text.muted' });
export const fieldsCls = css({ display: 'flex', flexWrap: 'wrap', gap: '2', '& input': { width: '[48px]', minWidth: '[0]' }, '& > :last-child input': { width: '[56px]' } });
export const previewCls = css({ position: 'relative', width: 'full', bg: 'bg.canvas', borderWidth: '1px', borderStyle: 'solid', borderColor: 'border.default' });
const cellBase = css.raw({
  position: 'absolute',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  overflow: 'hidden',
  fontWeight: 'semibold',
  borderWidth: '1px',
  borderStyle: 'dashed',
  borderColor: 'border.default',
});
export const cellCls = css(cellBase);
export const filledCellCls = css(cellBase, { bg: 'accent.base', color: 'text.onAccent', borderStyle: 'solid', borderColor: 'bg.canvas' });
export const noteCls = css({ margin: '0', color: 'text.muted', '&:not(:empty)': { marginTop: '2' } });
export const actionsCls = css({ display: 'flex', justifyContent: 'flex-end', '& [data-pending]': { opacity: 0.5, cursor: 'not-allowed' } });
