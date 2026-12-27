import { fitCls, rangesCls } from '../styles.css';
import { useId, useState, type CSSProperties } from 'react';
import { Button } from '@naporin0624/ui/button';
import { ButtonGroup, type ButtonGroupOption } from '@naporin0624/ui/button-group';
import { FieldRow } from '@naporin0624/ui/field-row';
import { IconButton, type IconButtonProps } from '@naporin0624/ui/icon-button';
import { TileIcon } from '@naporin0624/ui/icons';
import { NumberField } from '@naporin0624/ui/number-field';
import { Popover } from '@naporin0624/ui/popover';
import type { Bounds } from '../../geometry/rect';
import { lineGrid, maxTracks, tileCells, type LineTile, type TileGrid } from '../../geometry/tile';
import type { Messages } from '../../i18n/messages';
import { useT } from '../../i18n/use-t';
import type { Direction } from '../../model/mapping';
import { MAX_SPACING } from '../../model/validate-tree';
import { describedBy } from '../described-by';
import { actionsCls, bodyCls, cellCls, fieldsCls, filledCellCls, hintCls, noteCls, previewCls } from './styles.css';

type Canvas = { width: number; height: number };

export type TileSubject = { kind: 'surfaces'; count: number; onApply: (grid: TileGrid) => void } | { kind: 'group'; count: number; direction: Direction; onApply: (line: LineTile) => void };

const wholeCount = (v: number): number => Math.max(1, Math.round(v));

const cellStyle = (cell: Bounds, canvas: Canvas): CSSProperties => ({
  left: `${(cell.x / canvas.width) * 100}%`,
  top: `${(cell.y / canvas.height) * 100}%`,
  width: `${(cell.width / canvas.width) * 100}%`,
  height: `${(cell.height / canvas.height) * 100}%`,
});

type PreviewProps = { cells: readonly Bounds[]; count: number; canvas: Canvas; label: string };

/** The canvas in miniature; a cell shows the number of the surface that will fill it. */
const Preview = ({ cells, count, canvas, label }: PreviewProps) => (
  <div role="img" aria-label={label} className={previewCls} style={{ aspectRatio: `${canvas.width} / ${canvas.height}` }}>
    {cells.map((cell, i) => (
      <span key={`${cell.x}-${cell.y}`} className={i < count ? filledCellCls : cellCls} style={cellStyle(cell, canvas)}>
        {i < count ? String(i + 1) : ''}
      </span>
    ))}
  </div>
);

/** Stays mounted while empty so that screen readers announce the note when it appears. */
const Note = ({ id, text }: { id: string; text: string }) => (
  <p id={id} role="status" className={noteCls}>
    {text}
  </p>
);

type ApplyRowProps = { noRoom: boolean; noteId: string; onApply: () => void };

/** Pending rather than disabled, so a button that gets focus as the gap commits keeps it. */
const ApplyRow = ({ noRoom, noteId, onApply }: ApplyRowProps) => {
  const t = useT();
  return (
    <div className={actionsCls}>
      <Button variant="primary" isPending={noRoom} aria-describedby={noRoom ? noteId : undefined} onPress={onApply}>
        {t.tileApply}
      </Button>
    </div>
  );
};

const columnsRange = (t: Messages, max: number): string => (max === 1 ? t.tileColumnsOnlyOne : t.tileCountRange(t.tileColumns, max));

const rowsRange = (t: Messages, max: number): string => (max === 1 ? t.tileRowsOnlyOne : t.tileCountRange(t.tileRows, max));

const gridNote = (t: Messages, noRoom: boolean, overflow: number): string => {
  if (noRoom) return t.tileNoRoom;
  return overflow > 0 ? t.tileOverflow(overflow) : '';
};

type GridFieldsProps = { count: number; grid: TileGrid; onChange: (grid: TileGrid) => void; noteId: string; noRoom: boolean; overflows: boolean };

const GridFields = ({ count, grid, onChange, noteId, noRoom, overflows }: GridFieldsProps) => {
  const t = useT();
  const colsId = useId();
  const rowsId = useId();
  const gapId = useId();
  const maxCols = maxTracks(count, grid.rows);
  const maxRows = maxTracks(count, grid.cols);
  const countNoteId = overflows ? noteId : undefined;
  return (
    <>
      <div className={fieldsCls}>
        <NumberField
          labelPlacement="side"
          label={t.tileColumns}
          value={grid.cols}
          max={maxCols}
          onCommit={(v) => onChange({ ...grid, cols: wholeCount(v) })}
          aria-describedby={describedBy(colsId, countNoteId)}
        />
        <NumberField
          labelPlacement="side"
          label={t.tileRows}
          value={grid.rows}
          max={maxRows}
          onCommit={(v) => onChange({ ...grid, rows: wholeCount(v) })}
          aria-describedby={describedBy(rowsId, countNoteId)}
        />
        <NumberField
          labelPlacement="side"
          label={t.tileGap}
          value={grid.gap}
          onCommit={(v) => onChange({ ...grid, gap: Math.max(0, v) })}
          aria-describedby={describedBy(gapId, noRoom ? noteId : undefined)}
        />
      </div>
      <p className={rangesCls}>
        <span id={colsId}>{columnsRange(t, maxCols)}</span>
        <span id={rowsId}>{rowsRange(t, maxRows)}</span>
        <span id={gapId}>{t.fieldRangeFrom([t.tileGap], 0)}</span>
      </p>
    </>
  );
};

type GridFormProps = { count: number; canvas: Canvas; onApply: (grid: TileGrid) => void };

const GridForm = ({ count, canvas, onApply }: GridFormProps) => {
  const t = useT();
  const [grid, setGrid] = useState<TileGrid>({ cols: Math.max(1, count), rows: 1, gap: 0 });
  const noteId = useId();
  const cells = tileCells({ x: 0, y: 0, ...canvas }, grid);
  const noRoom = cells.length === 0;
  const overflow = noRoom ? 0 : count - cells.length;
  return (
    <>
      <GridFields count={count} grid={grid} onChange={setGrid} noteId={noteId} noRoom={noRoom} overflows={overflow > 0} />
      <div>
        <Preview cells={cells} count={count} canvas={canvas} label={t.tilePreview(grid.cols, grid.rows)} />
        <Note id={noteId} text={gridNote(t, noRoom, overflow)} />
      </div>
      <ApplyRow noRoom={noRoom} noteId={noteId} onApply={() => onApply(grid)} />
    </>
  );
};

const linesOf = (t: Messages): readonly ButtonGroupOption<Direction>[] => [
  { value: 'row', label: t.tileLineRow },
  { value: 'column', label: t.tileLineColumn },
];

type LineFormProps = { count: number; direction: Direction; canvas: Canvas; onApply: (line: LineTile) => void };

/** A group flows one way only, so it is split into a single row or column. */
const LineForm = ({ count, direction, canvas, onApply }: LineFormProps) => {
  const t = useT();
  const [line, setLine] = useState<LineTile>({ direction, gap: 0 });
  const gapId = useId();
  const noteId = useId();
  const grid = lineGrid(count, line);
  const cells = tileCells({ x: 0, y: 0, ...canvas }, grid);
  const noRoom = cells.length === 0;
  return (
    <>
      <FieldRow label={t.tileDirection} labelPlacement="side" labelElement="span">
        <div className={fitCls}>
          <ButtonGroup aria-label={t.tileDirection} selectOnFocusMove options={linesOf(t)} value={line.direction} onChange={(d) => setLine({ ...line, direction: d })} />
        </div>
      </FieldRow>
      <div className={fieldsCls}>
        <NumberField
          labelPlacement="side"
          label={t.tileGap}
          value={line.gap}
          max={MAX_SPACING}
          onCommit={(v) => setLine({ ...line, gap: Math.max(0, v) })}
          aria-describedby={describedBy(gapId, noRoom ? noteId : undefined)}
        />
      </div>
      <p id={gapId} className={rangesCls}>
        {t.fieldRange([t.tileGap], 0, MAX_SPACING)}
      </p>
      <div>
        <Preview cells={cells} count={count} canvas={canvas} label={t.tilePreview(grid.cols, grid.rows)} />
        <Note id={noteId} text={noRoom ? t.tileNoRoom : ''} />
      </div>
      <ApplyRow noRoom={noRoom} noteId={noteId} onApply={() => onApply(line)} />
    </>
  );
};

type BodyProps = { subject: TileSubject; canvas: Canvas; close: () => void };

const TileBody = ({ subject, canvas, close }: BodyProps) => {
  const t = useT();
  switch (subject.kind) {
    case 'surfaces':
      return (
        <>
          <p className={hintCls}>{t.tileHint}</p>
          <GridForm
            count={subject.count}
            canvas={canvas}
            onApply={(grid) => {
              subject.onApply(grid);
              close();
            }}
          />
        </>
      );
    case 'group':
      return (
        <>
          <p className={hintCls}>{t.tileGroupHint}</p>
          <LineForm
            count={subject.count}
            direction={subject.direction}
            canvas={canvas}
            onApply={(line) => {
              subject.onApply(line);
              close();
            }}
          />
        </>
      );
  }
};

type Props = { subject: TileSubject; canvas: Canvas; unavailable?: IconButtonProps['unavailable'] };

/** Toolbar button whose popover splits the canvas into equal cells and fits the selected surfaces or group into them. */
export const TilePopover = ({ subject, canvas, unavailable }: Props) => {
  const t = useT();
  return (
    <Popover
      title={t.tileAction}
      trigger={
        <IconButton aria-label={t.tileAction} tooltip={t.tileAction} unavailable={unavailable}>
          <TileIcon />
        </IconButton>
      }
    >
      {({ close }) => (
        <div className={bodyCls}>
          <TileBody subject={subject} canvas={canvas} close={close} />
        </div>
      )}
    </Popover>
  );
};
