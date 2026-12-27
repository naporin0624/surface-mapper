import { useRef } from 'react';
import { useAtomValue, useSetAtom } from 'jotai';
import { IconButton } from '@naporin0624/ui/icon-button';
import { RefreshIcon } from '@naporin0624/ui/icons';
import { SelectField } from '@naporin0624/ui/select-field';
import { reloadSourcesAtom, selectedSourceAtom, selectSourceAtom, sourcesAtom, sourcesErrorAtom, stalledAtom } from '../../atoms/session';
import { localizeError } from '../../i18n/localize-error';
import { useT } from '../../i18n/use-t';
import { barCls, rowCls } from '../styles.css';
import { StallNotice } from './stall-notice';
import { errorCls, fieldCls, reloadCls } from './styles.css';

export const SourcePicker = () => {
  const t = useT();
  const sources = useAtomValue(sourcesAtom);
  const error = useAtomValue(sourcesErrorAtom);
  const selected = useAtomValue(selectedSourceAtom);
  const select = useSetAtom(selectSourceAtom);
  const reloadSources = useSetAtom(reloadSourcesAtom);
  const stalled = useAtomValue(stalledAtom);
  const reloadSlot = useRef<HTMLSpanElement>(null);
  const reload = (): void => void reloadSources();

  return (
    <>
      <div className={`${rowCls} ${barCls}`}>
        <div className={fieldCls} data-mapping-field data-empty={sources.length === 0 ? '' : undefined}>
          <SelectField
            label={t.source}
            labelPlacement="side"
            placeholder={error === null && sources.length === 0 ? t.sourceEmpty : t.sourcePlaceholder}
            isDisabled={sources.length === 0}
            options={sources.map((s) => ({ id: s.name, label: s.name, detail: `${String(s.width)}x${String(s.height)}` }))}
            selectedKey={selected}
            onChange={select}
          />
        </div>
        <span ref={reloadSlot} className={reloadCls}>
          <IconButton aria-label={t.sourceReload} tooltip={t.sourceReload} onPress={reload}>
            <RefreshIcon />
          </IconButton>
        </span>
        {error === null ? null : (
          <span role="alert" className={errorCls}>
            {localizeError(t, error)}
          </span>
        )}
      </div>
      <StallNotice stalled={stalled} onReload={reload} focusFallback={reloadSlot} />
    </>
  );
};
