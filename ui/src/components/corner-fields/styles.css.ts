import { css } from '../../../styled-system/css';

export const cornerCls = css({ display: 'flex', flexDirection: 'column', gap: '2' });

// Five names do not fit one line of a narrow dock, and the ButtonGroup has no wrapping of its own.
export const wrapCls = css({ '& [role="radiogroup"]': { flexWrap: 'wrap' }, '& [role="radio"]': { flexBasis: '[auto]' } });
export const warningCls = css({ margin: '0', color: 'danger.base', '&:not(:empty)': { marginTop: '2' } });
