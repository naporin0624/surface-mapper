import { describe, expect, it } from 'vitest';
import { mapOf, surf } from '../geometry/fixtures';
import type { Mapping } from '../model/mapping';
import { withInputRenamed } from './input-renamed';
import { reducer, type Action } from './reducer';
import { initialEditorState, type EditorState } from './state';

const rename = { type: 'inputRenamed', from: 'src', to: 'cam' } as const;
const run = (s: EditorState, ...as: Action[]): EditorState => as.reduce(reducer, s);
const base = () => initialEditorState(mapOf(surf('a', 0, 0), { ...surf('b', 100, 0), source: 'other' }));
const inputs = (m: Mapping | null | undefined): string[] => (m?.surfaces ?? []).map((s) => s.source);

describe('withInputRenamed', () => {
  it('renames only the surfaces that show the input', () => {
    expect(inputs(withInputRenamed(base().mapping, 'src', 'cam'))).toEqual(['cam', 'other']);
  });
  it('returns the same mapping when no surface shows it', () => {
    const { mapping } = base();
    expect(withInputRenamed(mapping, 'gone', 'cam')).toBe(mapping);
  });
});

describe('inputRenamed', () => {
  it('renames in the mapping and in both histories without adding a step', () => {
    const s = run(base(), { type: 'setGrid', size: 20 }, { type: 'setGrid', size: 30 }, { type: 'undo' }, rename);
    expect([s.mapping, ...s.past, ...s.future].map(inputs)).toEqual([
      ['cam', 'other'],
      ['cam', 'other'],
      ['cam', 'other'],
    ]);
  });
  it('is the same state when nothing shows the input', () => {
    const s = run(base(), { type: 'setGrid', size: 20 });
    expect(reducer(s, { ...rename, from: 'gone' })).toBe(s);
  });
  it('reaches a remote held during a drag, and an unmoved drag stays unmoved', () => {
    const s = run(base(), { type: 'dragStart' }, { type: 'remote', mapping: mapOf(surf('z', 0, 0)), requestId: null }, rename);
    expect(inputs(s.pendingRemote)).toEqual(['cam']);
    expect(s.past.at(-1)).toBe(s.mapping);
    expect(run(s, { type: 'dragEnd' })).toMatchObject({ past: [], needsResync: false });
  });
  it('does not split the undo step of a held key', () => {
    const select: Action = { type: 'select', selection: { surfaceIds: ['a'], groupIds: [], corner: null } };
    const s = run(base(), select, { type: 'nudge', dx: 1, dy: 0 }, rename, { type: 'nudge', dx: 1, dy: 0, repeat: true });
    expect(s.past).toHaveLength(1);
  });
});
