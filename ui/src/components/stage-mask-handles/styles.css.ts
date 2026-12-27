import { css, cva } from '../../../styled-system/css';

export const bodyCls = css({ fill: 'transparent', stroke: 'none', cursor: 'move' });
export const edgeCls = css({ fill: 'none', stroke: 'transparent', strokeWidth: '10px', strokeLinecap: 'round', cursor: 'copy' });
export const handleCls = cva({
  base: { stroke: 'accent.base', strokeWidth: '1.5px', cursor: 'crosshair' },
  variants: { selected: { true: { fill: 'accent.base' }, false: { fill: 'bg.canvas' } } },
});
