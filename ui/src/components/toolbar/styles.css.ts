import { css } from '../../../styled-system/css';

export const toolbarCls = css({ display: 'flex', flexDirection: 'column', gap: '1' });
export const groupCls = css({ display: 'flex', gap: '1', alignItems: 'center' });
export const separatorCls = css({ alignSelf: 'stretch', width: '0', marginInline: '1', borderLeftWidth: '1px', borderLeftStyle: 'solid', borderLeftColor: 'border.subtle' });
export const gridFieldCls = css({ display: 'flex', alignItems: 'center', gap: '1', '& input': { width: '[56px]', minWidth: '[0]' } });
