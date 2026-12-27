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

type ApplyRowProps = { noRoom: boolean; onApply: () => void };

const ApplyRow = ({ noRoom, onApply }: ApplyRowProps) => {
  const t = useT();
  return (
    <>
      {noRoom && <p className={noteCls}>{t.tileNoRoom}</p>}
      <div className={actionsCls}>
        <Button variant="primary" isDisabled={noRoom} onPress={onApply}>
          {t.tileApply}
        </Button>
      </div>
    </>
  );
};

const columnsRange = (t: Messages, max: number): string => (max === 1 ? t.tileColumnsOnlyOne : t.tileCountRange(t.tileColumns, max));

const rowsRange = (t: Messages, max: number): string => (max === 1 ? t.tileRowsOnlyOne : t.tileCountRange(t.tileRows, max));

type GridFormProps = { count: number; canvas: Canvas; onApply: (grid: TileGrid) => void };

const GridForm = ({ count, canvas, onApply }: GridFormProps) => {
  const t = useT();
  const [grid, setGrid] = useState<TileGrid>({ cols: Math.max(1, count), rows: 1, gap: 0 });
  const colsId = useId();
  const rowsId = useId();
  const gapId = useId();
  const maxCols = maxTracks(count, grid.rows);
  const maxRows = maxTracks(count, grid.cols);
  const cells = tileCells({ x: 0, y: 0, ...canvas }, grid);
  const overflow = cells.length === 0 ? 0 : count - cells.length;
  return (
    <>
      <div className={fieldsCls}>
        <NumberField labelPlacement="side" label={t.tileColumns} value={grid.cols} max={maxCols} onCommit={(v) => setGrid({ ...grid, cols: wholeCount(v) })} aria-describedby={colsId} />
        <NumberField labelPlacement="side" label={t.tileRows} value={grid.rows} max={maxRows} onCommit={(v) => setGrid({ ...grid, rows: wholeCount(v) })} aria-describedby={rowsId} />
        <NumberField labelPlacement="side" label={t.tileGap} value={grid.gap} onCommit={(v) => setGrid({ ...grid, gap: Math.max(0, v) })} aria-describedby={gapId} />
      </div>
      <p className={rangesCls}>
        <span id={colsId}>{columnsRange(t, maxCols)}</span>
        <span id={rowsId}>{rowsRange(t, maxRows)}</span>
        <span id={gapId}>{t.fieldRangeFrom([t.tileGap], 0)}</span>
      </p>
      <Preview cells={cells} count={count} canvas={canvas} label={t.tilePreview(grid.cols, grid.rows)} />
      {overflow > 0 && <p className={noteCls}>{t.tileOverflow(overflow)}</p>}
      <ApplyRow noRoom={cells.length === 0} onApply={() => onApply(grid)} />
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
  const grid = lineGrid(count, line);
  const cells = tileCells({ x: 0, y: 0, ...canvas }, grid);
  return (
    <>
      <FieldRow label={t.tileDirection} labelPlacement="side" labelElement="span">
        <div className={fitCls}>
          <ButtonGroup aria-label={t.tileDirection} selectOnFocusMove options={linesOf(t)} value={line.direction} onChange={(d) => setLine({ ...line, direction: d })} />
        </div>
      </FieldRow>
      <div className={fieldsCls}>
        <NumberField labelPlacement="side" label={t.tileGap} value={line.gap} max={MAX_SPACING} onCommit={(v) => setLine({ ...line, gap: Math.max(0, v) })} aria-describedby={gapId} />
      </div>
      <p id={gapId} className={rangesCls}>
        {t.fieldRange([t.tileGap], 0, MAX_SPACING)}
      </p>
      <Preview cells={cells} count={count} canvas={canvas} label={t.tilePreview(grid.cols, grid.rows)} />
      <ApplyRow noRoom={cells.length === 0} onApply={() => onApply(line)} />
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
