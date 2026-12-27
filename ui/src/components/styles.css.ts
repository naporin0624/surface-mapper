import { css } from '../../styled-system/css';

const gradient = 'linear-gradient(90deg, token(colors.accent.base) 50%, transparent 0)';
const gradientV = 'linear-gradient(0deg, token(colors.accent.base) 50%, transparent 0)';

export const focusRing = {
  position: 'relative',
  _focusVisible: {
    outline: 'none',
    _after: {
      content: '""',
      position: 'absolute',
      inset: '[-3px]',
      pointerEvents: 'none',
      backgroundImage: `${gradient}, ${gradient}, ${gradientV}, ${gradientV}`,
      backgroundRepeat: 'repeat-x, repeat-x, repeat-y, repeat-y',
      backgroundSize: '8px 1px, 8px 1px, 1px 8px, 1px 8px',
      backgroundPosition: '0 0, 0 100%, 0 0, 100% 0',
      animation: '[marching 0.6s linear infinite]',
      _motionReduce: { animation: '[none]' },
    },
  },
} as const;

export const rowCls = css({ display: 'flex', alignItems: 'center', gap: '2', flexWrap: 'wrap' });

export const barCls = css({ paddingInline: '2', paddingBlock: '1', bg: 'bg.surface', borderBottomWidth: '1px', borderBottomStyle: 'solid', borderBottomColor: 'border.subtle' });

// ButtonGroup shares its parent's width between the options; this keeps them as compact as their names.
export const fitCls = css({ width: '[fit-content]', maxWidth: 'full' });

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
