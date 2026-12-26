import { describe, expect, it } from 'vitest';
import { resolveSelection } from './resolve-selection';

describe('resolveSelection', () => {
  const names = ['A', 'B'];

  it('keeps the current selection while it is listed', () => {
    expect(resolveSelection({ current: 'B', remembered: 'A', names })).toBe('B');
  });

  it('takes the remembered name when the current one is gone', () => {
    expect(resolveSelection({ current: 'Gone', remembered: 'B', names })).toBe('B');
  });

  it('takes the only source when nothing else applies', () => {
    expect(resolveSelection({ current: null, remembered: 'Gone', names: ['A'] })).toBe('A');
  });

  it.each([[names], [[]]])('selects nothing from %j without a usable name', (list) => {
    expect(resolveSelection({ current: 'Gone', remembered: null, names: list })).toBeNull();
  });
});
