import { css } from '../../../styled-system/css';

// The library's tree takes no class, so its rows and chevron are reached from around it.
export const treeCls = css({
  '& [role=row][data-dimmed]': { borderWidth: '1px', borderStyle: 'solid', borderColor: 'border.default' },
  '& [role=row][data-dimmed][data-hovered]': { borderColor: 'border.emphasis' },
  '& [slot=chevron]': { fontSize: 'lg', lineHeight: '[1]' },
});
