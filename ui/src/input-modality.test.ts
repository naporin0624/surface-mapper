// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { trackInputModality } from './input-modality';

describe('trackInputModality', () => {
  const root = document.documentElement;
  let stop = (): void => undefined;
  afterEach(() => {
    stop();
    root.removeAttribute('data-input-modality');
  });

  it('marks html with the way it was last used', () => {
    stop = trackInputModality(document);
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(root.getAttribute('data-input-modality')).toBe('pointer');
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(root.getAttribute('data-input-modality')).toBe('keyboard');
  });

  it('sees events that a component stops', () => {
    stop = trackInputModality(document);
    const button = document.body.appendChild(document.createElement('button'));
    button.addEventListener('pointerdown', (e) => e.stopPropagation());
    button.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(root.getAttribute('data-input-modality')).toBe('pointer');
    button.remove();
  });
});
