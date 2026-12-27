import { describe, expect, it } from 'vitest';
import { renderNotices } from './render.ts';

describe('renderNotices', () => {
  const text = renderNotices([
    { name: 'zeta', version: '2.0.0', license: 'MIT', text: 'shared text' },
    { name: 'alpha', version: '1.0.0', license: 'MIT', text: 'shared text', note: 'first line\nsecond line' },
    { name: 'beta', license: 'ISC', text: 'other text' },
  ]);

  it('prints a shared text once, under every component it covers', () => {
    expect(text.split('shared text')).toHaveLength(2);
    expect(text).toContain('alpha 1.0.0 (MIT)\n    first line\n    second line\nzeta 2.0.0 (MIT)\n');
  });

  it('orders groups by name and copes with a missing version', () => {
    expect(text.indexOf('alpha 1.0.0')).toBeLessThan(text.indexOf('beta (ISC)'));
  });
});
