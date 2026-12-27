import type { Mapping } from '../../model/mapping';
import { withInputRenamed } from '../../editor/input-renamed';
import { reducer, type Action } from '../../editor/reducer';
import type { EditorState } from '../../editor/state';
import type { createImports } from './imports';
import type { createOutbox } from './outbox';
import type { SessionState } from './session-state';

export type InputRenameDeps = {
  state: SessionState;
  outbox: ReturnType<typeof createOutbox>;
  imports: ReturnType<typeof createImports>;
  dispatch: (action: Action) => void;
};

const hasMoved = ({ dragging, past, mapping }: EditorState): boolean => dragging && past.at(-1) !== mapping;

/** What the plugin was sent, or will be, and may take after it renamed the input in its own copy. */
const unsettledEdit = (state: SessionState): Mapping | null => state.unsent() ?? (hasMoved(state.editor()) ? state.editor().mapping : null);

/** The plugin renames the input in its own copy; only an edit that could bring the old name back is sent again. */
export const createInputRename =
  ({ state, outbox, imports, dispatch }: InputRenameDeps) =>
  (from: string, to: string): void => {
    const before = state.editor();
    const edit = unsettledEdit(state);
    const atDisconnect = state.mappingAtDisconnect();
    const action = { type: 'inputRenamed', from, to } as const;
    if (state.closed()) state.setEditor(reducer(before, action));
    else dispatch(action);

    const after = state.editor();
    const renamed = (m: Mapping): Mapping => (m === before.mapping ? after.mapping : withInputRenamed(m, from, to));
    imports.replaceDisplaced(renamed);
    if (atDisconnect !== null) state.setMappingAtDisconnect(renamed(atDisconnect));
    if (edit !== null && renamed(edit) !== edit) outbox.submit(renamed(edit), after.dragging);
  };
