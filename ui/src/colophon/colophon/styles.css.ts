import { css } from '../../../styled-system/css';

export const pageCls = css({ display: 'flex', flexDirection: 'column', gap: '6', padding: '6', maxWidth: '[480px]' });
export const headingCls = css({ fontFamily: 'mono', fontWeight: 'semibold', fontSize: 'base' });
export const caseCls = css({ display: 'flex', flexDirection: 'column', gap: '2' });
export const captionCls = css({ color: 'text.muted' });
export const linkCls = css({ color: 'accent.base', textDecoration: 'underline' });
export const frameCls = css({
  position: 'relative',
  width: 'full',
  aspectRatio: '[16 / 9]',
  bg: 'bg.canvas',
  borderWidth: '1px',
  borderStyle: 'solid',
  borderColor: 'border.default',
  overflow: 'hidden',
});
