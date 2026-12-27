import { useRef, useState } from 'react';
import { IconButton, type IconButtonProps } from '@naporin0624/ui/icon-button';
import { ExportIcon, ImportIcon } from '@naporin0624/ui/icons';
import type { ImportTarget } from '../../atoms/mapping';
import { useT } from '../../i18n/use-t';
import { downloadMapping } from '../../io/export';
import { parseImport, scaleMapping, type ImportResult } from '../../io/import';
import type { Mapping } from '../../model/mapping';
import { ImportDialog } from '../import-dialog';

type Mismatch = Extract<ImportResult, { kind: 'mismatch' }> & { target: ImportTarget };

type Props = {
  mapping: Mapping;
  /** The Mapping on screen: a picked file belongs to it, however long reading takes. */
  target: ImportTarget;
  /** Set while an import cannot be sent. */
  importUnavailable?: IconButtonProps['unavailable'];
  /** False when the import has to stop because the target is no longer open. */
  onConfirmTarget: (target: ImportTarget) => boolean;
  onApply: (target: ImportTarget, m: Mapping) => Promise<boolean>;
  onError: (text: string) => void;
  onExported: () => void;
};

/** Null when the file cannot be read, e.g. it was moved or deleted after it was picked. */
const readText = async (file: File): Promise<string | null> => {
  try {
    return await file.text();
  } catch {
    return null;
  }
};

/** Reads a picked file, then applies it or keeps it until the resolution mismatch is decided. */
const useImport = ({ mapping, target, onConfirmTarget, onApply, onError }: Omit<Props, 'importUnavailable' | 'onExported'>) => {
  const t = useT();
  const [mismatch, setMismatch] = useState<Mismatch | null>(null);

  const onFile = async (file: File | undefined): Promise<void> => {
    if (file === undefined) return;
    const text = await readText(file);
    if (text === null) {
      onError(t.importReadFailed);
      return;
    }
    if (!onConfirmTarget(target)) return;
    const r = parseImport(text, mapping.canvas);
    if (r.kind === 'error') onError(r.message);
    else if (r.kind === 'ok') await onApply(target, r.mapping);
    else setMismatch({ ...r, target });
  };
  const decide = (build: (m: Mismatch) => Mapping): void => {
    const m = mismatch;
    setMismatch(null);
    if (m !== null) void onApply(m.target, build(m));
  };
  return { mismatch, onFile, decide, cancel: (): void => setMismatch(null) };
};

/** Import (file input) and Export (download) buttons for the toolbar. */
export const ImportExport = ({ importUnavailable, onExported, ...rest }: Props) => {
  const t = useT();
  const fileRef = useRef<HTMLInputElement>(null);
  const { mismatch, onFile, decide, cancel } = useImport(rest);

  return (
    <>
      <IconButton aria-label={t.importButton} tooltip={t.importButton} unavailable={importUnavailable} onPress={() => fileRef.current?.click()}>
        <ImportIcon />
      </IconButton>
      <input
        ref={fileRef}
        type="file"
        accept=".json"
        hidden
        aria-label={t.importFileLabel}
        onChange={(e) => {
          const input = e.currentTarget;
          const file = input.files?.[0];
          input.value = ''; // selecting the same file again must fire onChange
          void onFile(file);
        }}
      />
      <IconButton
        aria-label={t.exportButton}
        tooltip={t.exportButton}
        onPress={() => {
          downloadMapping(rest.mapping);
          onExported();
        }}
      >
        <ExportIcon />
      </IconButton>
      {mismatch === null ? null : (
        <ImportDialog
          json={mismatch.mapping.canvas}
          current={mismatch.current}
          onCancel={cancel}
          onOverwrite={() => decide((m) => m.mapping)}
          onScale={() => decide((m) => scaleMapping(m.mapping, m.current.width, m.current.height))}
        />
      )}
    </>
  );
};
