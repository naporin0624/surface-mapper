import { css } from '../../../styled-system/css';

export const cornerCls = css({ display: 'flex', flexDirection: 'column', gap: '2' });

export const warningCls = css({ margin: '0', color: 'danger.base', '&:not(:empty)': { marginTop: '2' } });
