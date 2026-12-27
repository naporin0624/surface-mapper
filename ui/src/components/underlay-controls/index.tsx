import { useEffect, useId, useRef, type ChangeEvent } from 'react';
import { flushSync } from 'react-dom';
import { useAtomValue, useSetAtom } from 'jotai';
import { Button } from '@naporin0624/ui/button';
import { IconButton } from '@naporin0624/ui/icon-button';
import { EyeIcon, ImageIcon, TrashIcon } from '@naporin0624/ui/icons';
import { RangeField } from '@naporin0624/ui/range-field';
import { ToggleIconButton } from '@naporin0624/ui/toggle-icon-button';
import { useT } from '../../i18n/use-t';
import {
  chooseUnderlayAtom,
  currentUnderlayAtom,
  loadUnderlayAtom,
  commitUnderlayOpacityAtom,
  removeUnderlayAtom,
  setUnderlayOpacityAtom,
  toggleUnderlayAtom,
  underlayKeyAtom,
} from '../../atoms/underlay';
import type { UnderlayKey } from '../../underlay/store';
import { groupCls, hiddenInputCls, opacityCls, tagCls } from './styles.css';

export type UnderlayView = { visible: boolean; opacity: number };

type ViewProps = {
  /** null until an image is chosen; the toggle, slider and remove button appear with it. */
  underlay: UnderlayView | null;
  onFile: (file: File) => void;
  onToggle: () => void;
  onOpacity: (opacity: number) => void;
  onOpacityEnd: (opacity: number) => void;
  onRemove: () => void;
};

const percent = (value: number): string => `${String(Math.round(value * 100))}%`;

type ImageControlsProps = Omit<ViewProps, 'underlay' | 'onFile'> & {
  underlay: UnderlayView;
  /** The remove button went away with the image and took the focus with it. */
  onRemoved: () => void;
};

const ImageControls = ({ underlay, onToggle, onOpacity, onOpacityEnd, onRemove, onRemoved }: ImageControlsProps) => {
  const t = useT();
  const removeImage = (button: Element): void => {
    flushSync(onRemove);
    if (!button.isConnected) onRemoved();
  };
  return (
    <>
      <ToggleIconButton aria-label={t.underlayShowLabel} tooltip={t.underlayShowLabel} isSelected={underlay.visible} onPress={onToggle}>
        <EyeIcon />
      </ToggleIconButton>
      <div className={opacityCls}>
        <RangeField label={t.underlayOpacity} labelPlacement="side" value={underlay.opacity} min={0} max={1} step={0.01} formatValue={percent} onChange={onOpacity} onChangeEnd={onOpacityEnd} />
      </div>
      <IconButton aria-label={t.underlayRemove} tooltip={t.underlayRemove} onPress={(e) => removeImage(e.target)}>
        <TrashIcon />
      </IconButton>
    </>
  );
};

/** The picker is a file input because keyboard paste and the Clipboard API fail in OBS docks. */
export const UnderlayControlsView = ({ underlay, onFile, ...handlers }: ViewProps) => {
  const t = useT();
  const labelId = useId();
  const pickId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const onChange = (e: ChangeEvent<HTMLInputElement>): void => {
    const input = e.currentTarget;
    const file = input.files?.[0];
    input.value = '';
    if (file !== undefined) onFile(file);
  };
  return (
    <div className={groupCls} role="group" aria-labelledby={labelId}>
      <span id={labelId} className={tagCls}>
        {t.underlayTag}
      </span>
      <Button id={pickId} aria-haspopup="dialog" onPress={() => inputRef.current?.click()}>
        <ImageIcon />
        {t.underlayPick}
      </Button>
      <input ref={inputRef} className={hiddenInputCls} type="file" accept="image/*" aria-label={t.underlayFileLabel} onChange={onChange} />
      {underlay === null ? null : <ImageControls underlay={underlay} {...handlers} onRemoved={() => document.getElementById(pickId)?.focus()} />}
    </div>
  );
};

const useLoadOnKeyChange = (key: UnderlayKey | null): void => {
  const load = useSetAtom(loadUnderlayAtom);
  useEffect(() => {
    // USEEFFECT_JUSTIFICATION: reading IndexedDB is a command, so it must not run in a getter.
    void load(key);
  }, [key, load]);
};

/** Toolbar group for the editor-only underlay image of the selected source. */
export const UnderlayControls = () => {
  const key = useAtomValue(underlayKeyAtom);
  const current = useAtomValue(currentUnderlayAtom);
  const choose = useSetAtom(chooseUnderlayAtom);
  const toggle = useSetAtom(toggleUnderlayAtom);
  const setOpacity = useSetAtom(setUnderlayOpacityAtom);
  const commit = useSetAtom(commitUnderlayOpacityAtom);
  const remove = useSetAtom(removeUnderlayAtom);
  useLoadOnKeyChange(key);

  return (
    <UnderlayControlsView
      underlay={current?.kind === 'image' ? current : null}
      onFile={(file) => key !== null && void choose(key, file)}
      onToggle={() => void toggle()}
      onOpacity={setOpacity}
      onOpacityEnd={(opacity) => void commit(opacity)}
      onRemove={() => void remove()}
    />
  );
};
