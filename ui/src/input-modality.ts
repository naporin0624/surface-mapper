/** Keeps `data-input-modality` on html, which the design system reads to hide focus rings after a pointer press. */
export const trackInputModality = (doc: Document): (() => void) => {
  const mark = (modality: 'pointer' | 'keyboard') => (): void => doc.documentElement.setAttribute('data-input-modality', modality);
  const pointer = mark('pointer');
  const keyboard = mark('keyboard');
  doc.addEventListener('pointerdown', pointer, true);
  doc.addEventListener('keydown', keyboard, true);
  return (): void => {
    doc.removeEventListener('pointerdown', pointer, true);
    doc.removeEventListener('keydown', keyboard, true);
  };
};
