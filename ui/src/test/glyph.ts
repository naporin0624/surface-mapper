import { createElement, type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

/** The drawing inside an element's svg, to tell which icon it shows. */
export const glyphOf = (element: Element | null): string | undefined => element?.querySelector('svg')?.innerHTML;

export const glyph = (Icon: ComponentType): string | undefined => {
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(createElement(Icon));
  return glyphOf(host);
};
