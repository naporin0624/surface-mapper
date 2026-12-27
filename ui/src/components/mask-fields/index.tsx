import { fitCls, rangesCls } from '../styles.css';
import { useId, type Dispatch } from 'react';
import { Button } from '@naporin0624/ui/button';
import { ButtonGroup, type ButtonGroupOption } from '@naporin0624/ui/button-group';
import { FieldRow } from '@naporin0624/ui/field-row';
import { NumberField } from '@naporin0624/ui/number-field';
import { initialMask, isFiniteMask, maskKind, moveVertex, type MaskKind } from '../../editor/mask-edit';
import type { UiAction } from '../../editor/reducer';
import type { ShapeEdit } from '../../editor/state';
import { maskToPx } from '../../geometry/mask';
import { boundsOf } from '../../geometry/rect';
import type { Messages } from '../../i18n/messages';
import { useT } from '../../i18n/use-t';
import type { EllipseMask, PolygonMask, Surface } from '../../model/mapping';
import { headingCls, gridCls } from '../inspector/styles.css';
import { maskCls } from './styles.css';

type FieldProps = { surface: Surface; dispatch: Dispatch<UiAction> };

const kindsOf = (t: Messages): readonly ButtonGroupOption<MaskKind>[] => [
  { value: 'none', label: t.maskNone },
  { value: 'ellipse', label: t.maskEllipse },
  { value: 'polygon', label: t.maskPolygon },
];

const EllipseFields = ({ surface, mask, dispatch }: FieldProps & { mask: EllipseMask }) => {
  const t = useT();
  const bounds = boundsOf(surface);
  const rangeId = useId();
  const px = maskToPx(mask, bounds) as EllipseMask;
  // a typed px value is divided by the side, so a flat side takes no input
  const flatX = bounds.width === 0;
  const flatY = bounds.height === 0;
  const set = (patch: Partial<EllipseMask>): void => {
    const next = { ...mask, ...patch };
    if (!(next.width > 0 && next.height > 0 && isFiniteMask(next))) return;
    dispatch({ type: 'setMask', surfaceId: surface.id, mask: next });
  };
  return (
    <>
      <div role="group" aria-label={t.maskEllipse} className={gridCls}>
        <NumberField labelPlacement="side" label="X" value={px.x} onCommit={(x) => set({ x: x / bounds.width })} isDisabled={flatX} />
        <NumberField labelPlacement="side" label="Y" value={px.y} onCommit={(y) => set({ y: y / bounds.height })} isDisabled={flatY} />
        <NumberField labelPlacement="side" label="W" value={px.width} onCommit={(width) => set({ width: width / bounds.width })} isDisabled={flatX} aria-describedby={rangeId} />
        <NumberField labelPlacement="side" label="H" value={px.height} onCommit={(height) => set({ height: height / bounds.height })} isDisabled={flatY} aria-describedby={rangeId} />
      </div>
      <p id={rangeId} className={rangesCls}>
        {t.fieldRangeAbove(['W', 'H'], 0)}
      </p>
    </>
  );
};

const VertexFields = ({ surface, mask, index, dispatch }: FieldProps & { mask: PolygonMask; index: number }) => {
  const t = useT();
  const headingId = useId();
  const bounds = boundsOf(surface);
  const unit = mask.points[index];
  if (unit === undefined) return null;
  const point = [unit[0] * bounds.width, unit[1] * bounds.height] as const;
  const set = (to: readonly [number, number]): void => dispatch({ type: 'setMask', surfaceId: surface.id, mask: moveVertex(mask, index, to) });
  return (
    <>
      <h3 id={headingId} className={headingCls}>
        {t.maskVertexHeading(index + 1)}
      </h3>
      <div role="group" aria-labelledby={headingId} className={gridCls}>
        <NumberField labelPlacement="side" label="X" value={point[0]} onCommit={(x) => set([x / bounds.width, unit[1]])} isDisabled={bounds.width === 0} />
        <NumberField labelPlacement="side" label="Y" value={point[1]} onCommit={(y) => set([unit[0], y / bounds.height])} isDisabled={bounds.height === 0} />
      </div>
    </>
  );
};

const ShapeValues = ({ surface, shapeEdit, dispatch }: FieldProps & { shapeEdit: ShapeEdit | null }) => {
  const mask = surface.mask;
  if (mask?.type === 'ellipse') return <EllipseFields surface={surface} mask={mask} dispatch={dispatch} />;
  const vertex = shapeEdit?.surfaceId === surface.id ? shapeEdit.vertex : null;
  if (mask?.type === 'polygon' && vertex !== null) return <VertexFields key={vertex} surface={surface} mask={mask} index={vertex} dispatch={dispatch} />;
  return null;
};

const changeKind = (surface: Surface, kind: MaskKind): UiAction => ({ type: 'setMask', surfaceId: surface.id, mask: kind === 'none' ? null : initialMask(kind) });

/** Inspector section for the surface mask: kind, edit toggle and exact values. */
export const MaskFields = ({ surface, shapeEdit, dispatch }: FieldProps & { shapeEdit: ShapeEdit | null }) => {
  const t = useT();
  const editing = shapeEdit?.surfaceId === surface.id;
  return (
    <div className={maskCls}>
      <FieldRow label={t.maskHeading} labelPlacement="side" labelElement="span">
        <div className={fitCls}>
          <ButtonGroup
            aria-label={t.maskHeading}
            selectOnFocusMove
            options={kindsOf(t)}
            value={maskKind(surface)}
            onChange={(kind) => {
              // choosing the current kind again would replace the drawn mask with a new one
              if (kind !== maskKind(surface)) dispatch(changeKind(surface, kind));
            }}
          />
        </div>
      </FieldRow>
      <Button isDisabled={surface.mask === undefined} onPress={() => dispatch(editing ? { type: 'exitShapeEdit' } : { type: 'enterShapeEdit', surfaceId: surface.id })}>
        {editing ? t.maskEditDone : t.maskEdit}
      </Button>
      <ShapeValues surface={surface} shapeEdit={shapeEdit} dispatch={dispatch} />
    </div>
  );
};
