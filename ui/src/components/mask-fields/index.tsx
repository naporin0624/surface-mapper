import { fitCls, gridCls, hintCls, rangesCls } from '../styles.css';
import { useId, type Dispatch } from 'react';
import { Button } from '@naporin0624/ui/button';
import { ButtonGroup, type ButtonGroupOption } from '@naporin0624/ui/button-group';
import { FieldRow } from '@naporin0624/ui/field-row';
import { IconButton } from '@naporin0624/ui/icon-button';
import { PlusIcon, TrashIcon } from '@naporin0624/ui/icons';
import { NumberField } from '@naporin0624/ui/number-field';
import { SelectField } from '@naporin0624/ui/select-field';
import { edgeInserted } from '../../editor/mask-drag';
import { edgeMidpoint, initialMask, isFiniteMask, maskKind, moveVertex, type MaskKind } from '../../editor/mask-edit';
import type { UiAction } from '../../editor/reducer';
import type { ShapeEdit } from '../../editor/state';
import { maskToPx } from '../../geometry/mask';
import { boundsOf } from '../../geometry/rect';
import type { Messages } from '../../i18n/messages';
import { useT } from '../../i18n/use-t';
import { MASK_MAX_POINTS, MASK_MIN_POINTS, type EllipseMask, type PolygonMask, type Surface } from '../../model/mapping';
import { describedBy } from '../described-by';
import { maskCls, vertexRowCls, vertexSelectCls } from './styles.css';

type FieldProps = { surface: Surface; dispatch: Dispatch<UiAction> };

const kindsOf = (t: Messages): readonly ButtonGroupOption<MaskKind>[] => [
  { value: 'none', label: t.maskNone },
  { value: 'ellipse', label: t.maskEllipse },
  { value: 'polygon', label: t.maskPolygon },
];

const FlatHint = ({ id, text }: { id: string | undefined; text: string }) =>
  id === undefined ? null : (
    <div id={id} className={hintCls}>
      {text}
    </div>
  );

const EllipseFields = ({ surface, mask, dispatch }: FieldProps & { mask: EllipseMask }) => {
  const t = useT();
  const bounds = boundsOf(surface);
  const rangeId = useId();
  const px = maskToPx(mask, bounds) as EllipseMask;
  // a typed px value is divided by the side, so a flat side takes no input
  const flatX = bounds.width === 0;
  const flatY = bounds.height === 0;
  const hintId = useId();
  const widthHintId = flatX ? `${hintId}w` : undefined;
  const heightHintId = flatY ? `${hintId}h` : undefined;
  const set = (patch: Partial<EllipseMask>): void => {
    const next = { ...mask, ...patch };
    if (!(next.width > 0 && next.height > 0 && isFiniteMask(next))) return;
    dispatch({ type: 'setMask', surfaceId: surface.id, mask: next });
  };
  return (
    <>
      <FlatHint id={widthHintId} text={t.flatWidthHint(['X', 'W'])} />
      <FlatHint id={heightHintId} text={t.flatHeightHint(['Y', 'H'])} />
      <div role="group" aria-label={t.maskEllipse} className={gridCls}>
        <NumberField labelPlacement="side" label="X" value={px.x} onCommit={(x) => set({ x: x / bounds.width })} isDisabled={flatX} aria-describedby={widthHintId} />
        <NumberField labelPlacement="side" label="Y" value={px.y} onCommit={(y) => set({ y: y / bounds.height })} isDisabled={flatY} aria-describedby={heightHintId} />
        <NumberField
          labelPlacement="side"
          label="W"
          value={px.width}
          onCommit={(width) => set({ width: width / bounds.width })}
          isDisabled={flatX}
          aria-describedby={describedBy(widthHintId, rangeId)}
        />
        <NumberField
          labelPlacement="side"
          label="H"
          value={px.height}
          onCommit={(height) => set({ height: height / bounds.height })}
          isDisabled={flatY}
          aria-describedby={describedBy(heightHintId, rangeId)}
        />
      </div>
      <p id={rangeId} className={rangesCls}>
        {t.fieldRangeAbove(['W', 'H'], 0)}
      </p>
    </>
  );
};

const VertexFields = ({ surface, mask, index, dispatch }: FieldProps & { mask: PolygonMask; index: number }) => {
  const t = useT();
  const hintId = useId();
  const bounds = boundsOf(surface);
  const widthHintId = bounds.width === 0 ? `${hintId}w` : undefined;
  const heightHintId = bounds.height === 0 ? `${hintId}h` : undefined;
  const unit = mask.points[index];
  if (unit === undefined) return null;
  const point = [unit[0] * bounds.width, unit[1] * bounds.height] as const;
  const set = (to: readonly [number, number]): void => dispatch({ type: 'setMask', surfaceId: surface.id, mask: moveVertex(mask, index, to) });
  return (
    <>
      <FlatHint id={widthHintId} text={t.flatWidthHint(['X'])} />
      <FlatHint id={heightHintId} text={t.flatHeightHint(['Y'])} />
      <div role="group" aria-label={t.maskVertexHeading(index + 1)} className={gridCls}>
        <NumberField labelPlacement="side" label="X" value={point[0]} onCommit={(x) => set([x / bounds.width, unit[1]])} isDisabled={bounds.width === 0} aria-describedby={widthHintId} />
        <NumberField labelPlacement="side" label="Y" value={point[1]} onCommit={(y) => set([unit[0], y / bounds.height])} isDisabled={bounds.height === 0} aria-describedby={heightHintId} />
      </div>
    </>
  );
};

const addBlockedBy = (t: Messages, mask: PolygonMask, vertex: number | null): string | undefined => {
  if (vertex === null) return t.reasonSelectVertex;
  return mask.points.length >= MASK_MAX_POINTS ? t.reasonVertexMax(MASK_MAX_POINTS) : undefined;
};

const removeBlockedBy = (t: Messages, mask: PolygonMask, vertex: number | null): string | undefined => {
  if (vertex === null) return t.reasonSelectVertex;
  return mask.points.length <= MASK_MIN_POINTS ? t.reasonVertexMin(MASK_MIN_POINTS) : undefined;
};

const unavailableFor = (reason: string | undefined): { reason: string } | undefined => (reason === undefined ? undefined : { reason });

type VertexProps = FieldProps & { mask: PolygonMask; vertex: number | null };

const VertexButtons = ({ surface, mask, vertex, dispatch }: VertexProps) => {
  const t = useT();
  const add = (): void => {
    if (vertex === null) return;
    const next = edgeInserted(mask, vertex, edgeMidpoint(mask, vertex));
    if (next === null) return;
    dispatch({ type: 'setMask', surfaceId: surface.id, mask: next });
    dispatch({ type: 'selectVertex', index: vertex + 1 });
  };
  return (
    <>
      <IconButton aria-label={t.maskVertexAdd} tooltip={t.maskVertexAdd} unavailable={unavailableFor(addBlockedBy(t, mask, vertex))} onPress={add}>
        <PlusIcon />
      </IconButton>
      <IconButton aria-label={t.maskVertexRemove} tooltip={t.maskVertexRemove} unavailable={unavailableFor(removeBlockedBy(t, mask, vertex))} onPress={() => dispatch({ type: 'removeSelected' })}>
        <TrashIcon />
      </IconButton>
    </>
  );
};

const VertexRow = ({ surface, mask, vertex, dispatch }: VertexProps) => {
  const t = useT();
  return (
    <div className={vertexRowCls}>
      <div className={vertexSelectCls}>
        <SelectField
          label={t.maskVertexLabel}
          labelPlacement="side"
          placeholder={t.maskVertexPlaceholder}
          options={mask.points.map((_, i) => ({ id: String(i), label: t.maskVertexHeading(i + 1) }))}
          selectedKey={vertex === null ? null : String(vertex)}
          onChange={(id) => dispatch({ type: 'selectVertex', index: Number(id) })}
        />
      </div>
      <VertexButtons surface={surface} mask={mask} vertex={vertex} dispatch={dispatch} />
    </div>
  );
};

const PolygonValues = ({ surface, mask, vertex, dispatch }: VertexProps) => (
  <>
    <VertexRow surface={surface} mask={mask} vertex={vertex} dispatch={dispatch} />
    {vertex === null ? null : <VertexFields key={vertex} surface={surface} mask={mask} index={vertex} dispatch={dispatch} />}
  </>
);

const ShapeValues = ({ surface, shapeEdit, dispatch }: FieldProps & { shapeEdit: ShapeEdit | null }) => {
  const mask = surface.mask;
  if (mask?.type === 'ellipse') return <EllipseFields surface={surface} mask={mask} dispatch={dispatch} />;
  if (mask?.type === 'polygon' && shapeEdit?.surfaceId === surface.id) return <PolygonValues surface={surface} mask={mask} vertex={shapeEdit.vertex} dispatch={dispatch} />;
  return null;
};

const changeKind = (surface: Surface, kind: MaskKind): UiAction => ({ type: 'setMask', surfaceId: surface.id, mask: kind === 'none' ? null : initialMask(kind) });

/** Inspector section for the surface mask: kind, edit toggle and exact values. */
export const MaskFields = ({ surface, shapeEdit, dispatch }: FieldProps & { shapeEdit: ShapeEdit | null }) => {
  const t = useT();
  const editing = shapeEdit?.surfaceId === surface.id;
  return (
    <div role="group" aria-label={t.maskHeading} className={maskCls}>
      <FieldRow label={t.maskHeading} labelPlacement="side" labelElement="span">
        <div className={fitCls}>
          <ButtonGroup
            aria-label={t.maskHeading}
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
