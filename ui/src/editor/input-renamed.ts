import type { Mapping } from '../model/mapping';
import type { EditorState } from './state';

/** The mapping with every surface that showed the input `from` showing `to`; the same object when none did. */
export const withInputRenamed = (m: Mapping, from: string, to: string): Mapping =>
  m.surfaces.some((s) => s.source === from) ? { ...m, surfaces: m.surfaces.map((s) => (s.source === from ? { ...s, source: to } : s)) } : m;

/** One object in several places of the state stays one object, as drags and held keys are compared by reference. */
const createRenamer = (from: string, to: string) => {
  const done = new Map<Mapping, Mapping>();
  return (m: Mapping): Mapping => {
    const next = done.get(m) ?? withInputRenamed(m, from, to);
    done.set(m, next);
    return next;
  };
};

const mappingsOf = (s: EditorState): Mapping[] => [s.mapping, ...s.past, ...s.future, ...(s.pendingRemote === null ? [] : [s.pendingRemote])];

/** An input goes by another name now, also in what undo and redo bring back. */
export const inputRenamed = (s: EditorState, from: string, to: string): EditorState => {
  const rename = createRenamer(from, to);
  if (mappingsOf(s).every((m) => rename(m) === m)) return s;
  return {
    ...s,
    mapping: rename(s.mapping),
    past: s.past.map(rename),
    future: s.future.map(rename),
    pendingRemote: s.pendingRemote === null ? null : rename(s.pendingRemote),
    nudgeRun: s.nudgeRun === null ? null : { ...s.nudgeRun, mapping: rename(s.nudgeRun.mapping) },
  };
};
