import { Button } from '@naporin0624/ui/button';
import { Dialog } from '@naporin0624/ui/dialog';
import { useT } from '../../i18n/use-t';
import type { Canvas } from '../../io/import';
import { bodyCls, resCls, textCls } from './styles.css';

type Props = {
  json: Canvas;
  current: Canvas;
  onScale: () => void;
  onOverwrite: () => void;
  onCancel: () => void;
};

const size = (c: Canvas): string => `${c.width}×${c.height}`;

/** Modal for a resolution mismatch. Cancel holds the first focus, since an import cannot be undone. */
export const ImportDialog = ({ json, current, onScale, onOverwrite, onCancel }: Props) => {
  const t = useT();
  return (
    <Dialog
      isOpen
      isOutsideDismissDisabled
      size="lg"
      title={t.importTitle}
      onClose={onCancel}
      actions={
        <>
          <Button variant="ghost" onPress={onCancel} autoFocus>
            {t.importCancel}
          </Button>
          <Button onPress={onOverwrite}>{t.importOverwrite}</Button>
          <Button variant="primary" onPress={onScale}>
            {t.importScale}
          </Button>
        </>
      }
    >
      <div className={bodyCls} data-modal="">
        <div className={resCls}>{t.importResolution(size(json), size(current))}</div>
        <div className={textCls}>{t.importScaleHelp}</div>
        <div className={textCls}>{t.importOverwriteHelp}</div>
        <div className={textCls}>{t.importUndoHelp}</div>
      </div>
    </Dialog>
  );
};
