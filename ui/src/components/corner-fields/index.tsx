import type { Dispatch } from 'react';
import { ButtonGroup, type ButtonGroupOption } from '@naporin0624/ui/button-group';
import { FieldRow } from '@naporin0624/ui/field-row';
import { NumberField } from '@naporin0624/ui/number-field';
import type { UiAction } from '../../editor/reducer';
import type { CornerIndex, Selection, ShapeEdit } from '../../editor/state';
import type { Messages } from '../../i18n/messages';
import { useT } from '../../i18n/use-t';
import type { Surface } from '../../model/mapping';
import { gridCls } from '../inspector/styles.css';
import { fitCls } from '../styles.css';
import { cornerCls, wrapCls } from './styles.css';

type FieldProps = { surface: Surface; dispatch: Dispatch<UiAction> };

// in the order of Surface['corners']
const namesOf = (t: Messages): readonly [string, string, string, string] => [t.cornerTopLeft, t.cornerTopRight, t.cornerBottomRight, t.cornerBottomLeft];

const optionsOf = (t: Messages): readonly ButtonGroupOption<CornerIndex | null>[] => [{ value: null, label: t.cornerNone }, ...namesOf(t).map((label, i) => ({ value: i as CornerIndex, label }))];

const CornerPosition = ({ surface, index, dispatch }: FieldProps & { index: CornerIndex }) => {
  const t = useT();
  const [cx, cy] = surface.corners[index];
  const set = (to: readonly [number, number]): void => dispatch({ type: 'setCorner', surfaceId: surface.id, index, to });
  return (
    <div role="group" aria-label={t.cornerHeading(namesOf(t)[index])} className={gridCls}>
      <NumberField labelPlacement="side" label="X" value={cx} onCommit={(x) => set([x, cy])} />
      <NumberField labelPlacement="side" label="Y" value={cy} onCommit={(y) => set([cx, y])} />
    </div>
  );
};

type Props = FieldProps & { selection: Selection; shapeEdit: ShapeEdit | null };

/** Chooses a corner of the surface, in step with the stage handles, and edits its position. */
export const CornerFields = ({ surface, selection, shapeEdit, dispatch }: Props) => {
  const t = useT();
  const index = selection.corner?.surfaceId === surface.id ? selection.corner.index : null;
  const choose = (next: CornerIndex | null): void => {
    // the stage never shows corner and mask handles together
    if (next !== null && shapeEdit?.surfaceId === surface.id) dispatch({ type: 'exitShapeEdit' });
    dispatch({ type: 'select', selection: { ...selection, corner: next === null ? null : { surfaceId: surface.id, index: next } } });
  };
  return (
    <div className={cornerCls}>
      <FieldRow label={t.cornerLabel} labelPlacement="side" labelElement="span">
        <div className={`${fitCls} ${wrapCls}`}>
          {/* no selectOnFocusMove: arrowing past a corner would end a shape edit */}
          <ButtonGroup aria-label={t.cornerLabel} options={optionsOf(t)} value={index} onChange={choose} />
        </div>
      </FieldRow>
      {index === null ? null : <CornerPosition key={index} surface={surface} index={index} dispatch={dispatch} />}
    </div>
  );
};
