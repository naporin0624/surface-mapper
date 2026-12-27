import { css } from '../../styled-system/css';

export const debugCls = css({ display: 'flex', flexDirection: 'column', gap: '2', padding: '2', borderTopWidth: '1px', borderTopStyle: 'solid', borderTopColor: 'border.subtle' });
export const debugTitleCls = css({ fontWeight: 'semibold', color: 'text.muted' });
export const logPanelCls = css({ display: 'flex', flexDirection: 'column', gap: '1', padding: '2', borderWidth: '1px', borderStyle: 'solid', borderColor: 'border.default', bg: 'bg.surface' });
export const logCls = css({ margin: '0', minHeight: '[24px]', fontFamily: 'mono', whiteSpace: 'pre-wrap' });
