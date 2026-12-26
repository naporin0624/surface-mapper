import { css } from '../../../styled-system/css';
import { focusRing } from '../styles.css';

export const outerCls = css({ ...focusRing });
export const frameCls = css({
  position: 'relative',
  width: 'full',
  bg: 'bg.pasteboard',
  borderWidth: '1px',
  borderStyle: 'solid',
  borderColor: 'border.default',
  overflow: 'hidden',
  userSelect: 'none',
});
// outline instead of border so the inner box keeps exactly the canvas size the surfaces are scaled to
export const canvasCls = css({
  position: 'absolute',
  bg: 'bg.canvas',
  outlineWidth: '1px',
  outlineStyle: 'solid',
  outlineColor: 'border.default',
  overflow: 'hidden',
});
export const layerCls = css({ position: 'absolute', inset: '0', width: 'full', height: 'full' });
