import { css } from '../../../styled-system/css';

export const bodyCls = css({ display: 'flex', alignItems: 'flex-start', gap: '2', padding: '2', flexWrap: 'wrap' });
export const stageColCls = css({ flex: '[3 1 480px]', minWidth: '[0]' });
export const sideCls = css({ flex: '[1 1 260px]', minWidth: '[240px]', bg: 'bg.surface', borderWidth: '1px', borderStyle: 'solid', borderColor: 'border.subtle' });
export const noteCls = css({ padding: '3', color: 'text.muted', display: 'flex', alignItems: 'center', gap: '3' });
