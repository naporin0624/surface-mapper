import { css, cva } from '../../../styled-system/css';

export const outlineCls = css({ fill: 'transparent', stroke: 'accent.base', strokeWidth: '1px' });
export const selectedCls = css({ strokeWidth: '2px' });
export const movableCls = css({ cursor: 'move' });
export const lockedCls = css({ cursor: 'not-allowed' });
export const hiddenCls = css({ stroke: 'border.default', strokeDasharray: '4 4' });
export const warnCls = css({ stroke: 'danger.base', strokeDasharray: '6 4', strokeWidth: '2px' });
export const handleCls = cva({
  base: { stroke: 'accent.base', strokeWidth: '1px', cursor: 'crosshair' },
  variants: { selected: { true: { fill: 'accent.base' }, false: { fill: 'bg.canvas' } } },
});
export const gridLineCls = css({ stroke: 'border.subtle', strokeWidth: '1px', opacity: 0.6 });
export const warnTextCls = css({ fill: 'danger.base', fontFamily: 'mono', fontWeight: 'semibold', pointerEvents: 'none', paintOrder: 'stroke', stroke: 'bg.canvas', strokeWidth: '3px' });
export const guideLineCls = css({ stroke: 'accent.base', strokeWidth: '1px', strokeDasharray: '6 4', opacity: 0.55 });
