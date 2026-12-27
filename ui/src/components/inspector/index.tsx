import { useId, type Dispatch } from 'react';
import { NumberField } from '@naporin0624/ui/number-field';
import { SelectField } from '@naporin0624/ui/select-field';
import { TextField } from '@naporin0624/ui/text-field';
import { withCrop, type CropKey } from '../../editor/crop';
import type { UiAction } from '../../editor/reducer';
import type { CornerIndex, Selection, ShapeEdit } from '../../editor/state';
import { boundsOf, type Bounds } from '../../geometry/rect';
import type { Group, Mapping, Surface } from '../../model/mapping';
import type { Messages } from '../../i18n/messages';
import { useT } from '../../i18n/use-t';
import { countSurfacesBySource } from '../../model/source-usage';
import { isLaidOut } from '../../editor/items';
import { bulkTargets, isBulkSelection } from '../../editor/bulk-source';
import { BulkSourceFields } from '../bulk-source-fields';
import { GroupInspector } from '../group-inspector';
import { MaskFields } from '../mask-fields';
import { rangesCls } from '../styles.css';
import { sectionCls, headingCls, gridCls, hintCls } from './styles.css';

/** The smallest crop side the editor keeps, in parts of the source. */
const CROP_MIN = 0.001;

const CROP_FIELDS: readonly { key: CropKey; label: string }[] = [
  { key: 'x', label: 'X' },
  { key: 'y', label: 'Y' },
  { key: 'width', label: 'W' },
  { key: 'height', label: 'H' },
];

type Props = { mapping: Mapping; selection: Selection; shapeEdit: ShapeEdit | null; inputs: readonly string[]; dispatch: Dispatch<UiAction> };

type SurfaceProps = {
  surface: Surface;
  laidOut: boolean;
  selection: Selection;
  shapeEdit: ShapeEdit | null;
  inputs: readonly string[];
  counts: ReadonlyMap<string, number>;
  dispatch: Dispatch<UiAction>;
};

type FieldProps = { surface: Surface; dispatch: Dispatch<UiAction> };

const CornerFields = ({ surface, index, dispatch }: FieldProps & { index: CornerIndex }) => {
  const t = useT();
  const headingId = useId();
  const [cx, cy] = surface.corners[index];
  const set = (to: readonly [number, number]): void => dispatch({ type: 'setCorner', surfaceId: surface.id, index, to });
  return (
    <>
      <h3 id={headingId} className={headingCls}>
        {t.cornerHeading(index + 1)}
      </h3>
      <div role="group" aria-labelledby={headingId} className={gridCls}>
        <NumberField labelPlacement="side" label="X" value={cx} onCommit={(x) => set([x, cy])} />
        <NumberField labelPlacement="side" label="Y" value={cy} onCommit={(y) => set([cx, y])} />
      </div>
    </>
  );
};

const BoundsFields = ({ surface, laidOut, hintId, dispatch }: FieldProps & { laidOut: boolean; hintId: string }) => {
  const t = useT();
  const headingId = useId();
  const bounds = boundsOf(surface);
  const set = (patch: Partial<Bounds>): void => dispatch({ type: 'setBounds', surfaceId: surface.id, bounds: { ...bounds, ...patch } });
  return (
    <>
      <h3 id={headingId} className={headingCls}>
        {t.boundsHeading}
      </h3>
      <div role="group" aria-labelledby={headingId} className={gridCls}>
        <NumberField labelPlacement="side" label="X" value={bounds.x} onCommit={(x) => set({ x })} isDisabled={laidOut} aria-describedby={laidOut ? hintId : undefined} />
        <NumberField labelPlacement="side" label="Y" value={bounds.y} onCommit={(y) => set({ y })} isDisabled={laidOut} aria-describedby={laidOut ? hintId : undefined} />
        <NumberField labelPlacement="side" label="W" value={bounds.width} onCommit={(width) => set({ width })} />
        <NumberField labelPlacement="side" label="H" value={bounds.height} onCommit={(height) => set({ height })} />
      </div>
    </>
  );
};

// Rounded as the fields show their values.
const largestCrop = (start: number): number => Math.max(CROP_MIN, Math.round((1 - start) * 1000) / 1000);

const cropRangesOf = (t: Messages, crop: Surface['crop']): readonly { keys: readonly CropKey[]; text: string }[] => [
  { keys: ['x', 'y'], text: t.fieldRange(['X', 'Y'], 0, largestCrop(CROP_MIN)) },
  { keys: ['width'], text: t.fieldRange(['W'], CROP_MIN, largestCrop(crop.x)) },
  { keys: ['height'], text: t.fieldRange(['H'], CROP_MIN, largestCrop(crop.y)) },
];

const CropFields = ({ surface, dispatch }: FieldProps) => {
  const t = useT();
  const headingId = useId();
  const rangeId = useId();
  const ranges = cropRangesOf(t, surface.crop).map((r) => ({ ...r, id: `${rangeId}${r.keys.join('')}` }));
  return (
    <>
      <h3 id={headingId} className={headingCls}>
        {t.cropHeading}
      </h3>
      <div role="group" aria-labelledby={headingId} className={gridCls}>
        {CROP_FIELDS.map((f) => (
          <NumberField
            labelPlacement="side"
            key={f.key}
            label={f.label}
            step={0.01}
            value={surface.crop[f.key]}
            onCommit={(v) => dispatch({ type: 'patchSurface', surfaceId: surface.id, patch: { crop: withCrop(surface.crop, f.key, v) } })}
            aria-describedby={ranges.find((r) => r.keys.includes(f.key))?.id}
          />
        ))}
      </div>
      <p className={rangesCls}>
        {ranges.map((r) => (
          <span key={r.id} id={r.id}>
            {r.text}
          </span>
        ))}
      </p>
    </>
  );
};

const SurfaceFields = ({ surface, laidOut, selection, shapeEdit, inputs, counts, dispatch }: SurfaceProps) => {
  const t = useT();
  const id = surface.id;
  const hintId = useId();
  const corner = selection.corner?.surfaceId === id ? selection.corner : null;
  const options = inputs.includes(surface.source) || surface.source === '' ? inputs : [surface.source, ...inputs];
  return (
    <>
      <TextField label={t.name} labelPlacement="side" value={surface.name} onCommit={(name) => dispatch({ type: 'patchSurface', surfaceId: id, patch: { name } })} />
      <SelectField
        label={t.source}
        labelPlacement="side"
        placeholder={t.unassigned}
        options={options.map((name) => ({ id: name, label: name, detail: t.surfaceCount(counts.get(name) ?? 0) }))}
        selectedKey={surface.source === '' ? null : surface.source}
        onChange={(source) => {
          if (source !== surface.source) dispatch({ type: 'patchSurface', surfaceId: id, patch: { source } });
        }}
      />
      {corner === null ? null : <CornerFields key={corner.index} surface={surface} index={corner.index} dispatch={dispatch} />}
      {laidOut ? (
        <div id={hintId} className={hintCls}>
          {t.laidOutHint}
        </div>
      ) : null}
      <BoundsFields surface={surface} laidOut={laidOut} hintId={hintId} dispatch={dispatch} />
      <CropFields surface={surface} dispatch={dispatch} />
      <MaskFields surface={surface} shapeEdit={shapeEdit} dispatch={dispatch} />
    </>
  );
};

const soleGroup = (mapping: Mapping, selection: Selection): Group | undefined =>
  selection.surfaceIds.length === 0 && selection.groupIds.length === 1 ? mapping.groups.find((g) => g.id === selection.groupIds[0]) : undefined;

const InspectorBody = ({ mapping, selection, shapeEdit, inputs, dispatch }: Props) => {
  const t = useT();
  const group = soleGroup(mapping, selection);
  if (group !== undefined) return <GroupInspector key={group.id} group={group} dispatch={dispatch} />;
  if (isBulkSelection(selection)) return <BulkSourceFields targets={bulkTargets(mapping, selection)} inputs={inputs} counts={countSurfacesBySource(mapping)} dispatch={dispatch} />;
  const surface = selection.surfaceIds.length === 1 ? mapping.surfaces.find((s) => s.id === selection.surfaceIds[0]) : undefined;
  if (surface === undefined) return <div className={hintCls}>{t.inspectorEmpty}</div>;
  return (
    <SurfaceFields
      key={surface.id}
      surface={surface}
      laidOut={isLaidOut(mapping, surface.id)}
      selection={selection}
      shapeEdit={shapeEdit}
      inputs={inputs}
      counts={countSurfacesBySource(mapping)}
      dispatch={dispatch}
    />
  );
};

/** Properties of the single selected surface or group, or the shared source of several. */
export const Inspector = (props: Props) => {
  const t = useT();
  return (
    <section className={sectionCls}>
      <h2 className={headingCls}>{t.inspectorHeading}</h2>
      <InspectorBody {...props} />
    </section>
  );
};
