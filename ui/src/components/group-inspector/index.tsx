import type { Dispatch } from 'react';
import { ButtonGroup, type ButtonGroupOption } from '@naporin0624/ui/button-group';
import { FieldRow } from '@naporin0624/ui/field-row';
import { NumberField } from '@naporin0624/ui/number-field';
import { TextField } from '@naporin0624/ui/text-field';
import type { UiAction } from '../../editor/reducer';
import type { Direction, Group, GroupLayout, LayoutAlign } from '../../model/mapping';
import type { Messages } from '../../i18n/messages';
import { useT } from '../../i18n/use-t';
import { headingCls } from '../inspector/styles.css';
import { fitCls } from '../styles.css';
import { groupCls, rowCls } from './styles.css';

const directionsOf = (t: Messages): readonly ButtonGroupOption<Direction>[] => [
  { value: 'row', label: t.directionRow },
  { value: 'column', label: t.directionColumn },
];

const alignsOf = (t: Messages): readonly ButtonGroupOption<LayoutAlign>[] => [
  { value: 'start', label: t.alignStart },
  { value: 'center', label: t.alignCenter },
  { value: 'end', label: t.alignEnd },
];

type GroupPatch = Partial<Pick<Group, 'name' | 'layout'>>;

type Props = { group: Group; dispatch: Dispatch<UiAction> };

/** Name and Auto Layout settings of the single selected group. */
export const GroupInspector = ({ group, dispatch }: Props) => {
  const t = useT();
  const patch = (p: GroupPatch): void => dispatch({ type: 'patchGroup', groupId: group.id, patch: p });
  const layout = (l: Partial<GroupLayout>): void => patch({ layout: { ...group.layout, ...l } });
  return (
    <div className={groupCls}>
      <div className={headingCls}>{t.groupHeading}</div>
      <TextField labelPlacement="side" label={t.name} value={group.name} onCommit={(name) => patch({ name })} />
      <FieldRow label={t.groupDirection} labelPlacement="side" labelElement="span">
        <div className={fitCls}>
          <ButtonGroup
            aria-label={t.groupDirection}
            selectOnFocusMove
            options={directionsOf(t)}
            value={group.layout.direction}
            onChange={(direction) => {
              if (direction !== group.layout.direction) layout({ direction });
            }}
          />
        </div>
      </FieldRow>
      <FieldRow label={t.groupAlign} labelPlacement="side" labelElement="span">
        <div className={fitCls}>
          <ButtonGroup
            aria-label={t.groupAlign}
            selectOnFocusMove
            options={alignsOf(t)}
            value={group.layout.align}
            onChange={(align) => {
              if (align !== group.layout.align) layout({ align });
            }}
          />
        </div>
      </FieldRow>
      <div className={rowCls}>
        <NumberField labelPlacement="side" label={t.groupGap} value={group.layout.gap} onCommit={(gap) => layout({ gap })} />
        <NumberField labelPlacement="side" label={t.groupPadding} value={group.layout.padding} onCommit={(padding) => layout({ padding })} />
      </div>
    </div>
  );
};
