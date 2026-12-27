import { useState, type Dispatch } from 'react';
import type { UiAction } from '../../editor/reducer';
import type { Selection } from '../../editor/state';
import type { Mapping } from '../../model/mapping';
import { useT } from '../../i18n/use-t';
import { countSurfacesBySource } from '../../model/source-usage';
import { IconButton } from '@naporin0624/ui/icon-button';
import { PlusIcon, TrashIcon } from '@naporin0624/ui/icons';
import { SelectField } from '@naporin0624/ui/select-field';
import { LayerTree } from '../layer-tree';
import { addRowCls, sectionCls, headingCls, hintCls, growCls } from './styles.css';

type Props = {
  mapping: Mapping;
  selection: Selection;
  inputs: readonly string[];
  dispatch: Dispatch<UiAction>;
  onReloadInputs: () => void;
};

/** Layer tree plus add / delete controls for surfaces and groups. */
export const SurfaceList = ({ mapping, selection, inputs, dispatch, onReloadInputs }: Props) => {
  const t = useT();
  const [pick, setPick] = useState('');
  const chosen = inputs.includes(pick) ? pick : (inputs[0] ?? '');
  const counts = countSurfacesBySource(mapping);
  const nothingSelected = selection.surfaceIds.length === 0 && selection.groupIds.length === 0;

  return (
    <section className={sectionCls}>
      <div className={headingCls}>{t.layersHeading}</div>
      <LayerTree mapping={mapping} selection={selection} dispatch={dispatch} />
      {mapping.surfaces.length === 0 && mapping.groups.length === 0 ? <div className={hintCls}>{t.layersEmpty}</div> : null}
      <div className={addRowCls}>
        <div className={growCls}>
          <SelectField
            label={t.source}
            hideLabel
            placeholder={t.noInputs}
            options={inputs.map((name) => ({ id: name, label: name, detail: t.surfaceCount(counts.get(name) ?? 0) }))}
            selectedKey={chosen === '' ? null : chosen}
            isDisabled={inputs.length === 0}
            onChange={setPick}
            onOpenChange={(open) => {
              if (open) onReloadInputs();
            }}
          />
        </div>
        <IconButton aria-label={t.add} tooltip={t.add} variant="solid" unavailable={chosen === '' ? {} : undefined} onPress={() => dispatch({ type: 'addSurface', source: chosen })}>
          <PlusIcon />
        </IconButton>
        <IconButton aria-label={t.delete} tooltip={t.delete} unavailable={nothingSelected ? {} : undefined} onPress={() => dispatch({ type: 'removeSelected' })}>
          <TrashIcon />
        </IconButton>
      </div>
    </section>
  );
};
