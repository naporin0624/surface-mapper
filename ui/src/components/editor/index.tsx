import { useEffect } from 'react';
import { useAtomValue, useSetAtom } from 'jotai';
import {
  activateMappingAtom,
  confirmImportTargetAtom,
  dispatchAtom,
  groupSelectionAtom,
  hasLiveEditorAtom,
  importAtom,
  mappingViewAtom,
  overlayEnabledAtom,
  setOverlayAtom,
} from '../../atoms/mapping';
import { clientAtom, inputsAtom, loadGenerationAtom, onlineAtom, pausedAtom, reloadInputsAtom } from '../../atoms/session';
import { reportErrorAtom, reportExportedAtom } from '../../atoms/toast';
import { useT } from '../../i18n/use-t';
import { movableItems } from '../../editor/items';
import type { EditorState } from '../../editor/state';
import { tileTarget } from '../../editor/tile-group';
import { useHistoryKeys } from '../../editor/use-history-keys';
import type { Mapping } from '../../model/mapping';
import { ImportExport } from '../import-export';
import { Inspector } from '../inspector';
import { Stage } from '../stage';
import { SurfaceList } from '../surface-list';
import { Toolbar } from '../toolbar';
import { UnderlayControls } from '../underlay-controls';
import { LoadBoundary } from './load-boundary';
import { bodyCls, stageColCls, sideCls, noteCls } from './styles.css';

const useEditorCommands = () => ({
  dispatch: useSetAtom(dispatchAtom),
  setOverlay: useSetAtom(setOverlayAtom),
  group: useSetAtom(groupSelectionAtom),
  reloadInputs: useSetAtom(reloadInputsAtom),
});

const selectionCounts = ({ mapping, selection }: EditorState) => ({
  movable: movableItems(mapping, selection).length,
  selected: selection.surfaceIds.length + selection.groupIds.length,
});

type SendBlock = { reason: string } | undefined;

/** Why the plugin cannot be sent to now. */
const useSendBlock = (): SendBlock => {
  const t = useT();
  const online = useAtomValue(onlineAtom);
  const paused = useAtomValue(pausedAtom);
  if (!online) return { reason: t.connectIdle };
  return paused ? { reason: t.reasonCheckingCollection } : undefined;
};

/** Opening the loaded source is a command, so it must not run in a getter. */
const useActivate = (source: string | undefined): void => {
  const activate = useSetAtom(activateMappingAtom);
  useEffect(() => {
    // USEEFFECT_JUSTIFICATION: the command follows the source that finished loading.
    void activate();
  }, [activate, source]);
};

const FileActions = ({ source, mapping, sendBlock }: { source: string; mapping: Mapping; sendBlock: SendBlock }) => {
  const generation = useAtomValue(loadGenerationAtom);
  const confirmTarget = useSetAtom(confirmImportTargetAtom);
  const applyImport = useSetAtom(importAtom);
  const reportError = useSetAtom(reportErrorAtom);
  const reportExported = useSetAtom(reportExportedAtom);
  return (
    <ImportExport
      mapping={mapping}
      target={{ source, generation }}
      importUnavailable={sendBlock}
      onConfirmTarget={confirmTarget}
      onApply={applyImport}
      onError={reportError}
      onExported={reportExported}
    />
  );
};

const EditorBody = () => {
  const t = useT();
  const view = useAtomValue(mappingViewAtom);
  const online = useAtomValue(onlineAtom);
  const overlayEnabled = useAtomValue(overlayEnabledAtom);
  const inputs = useAtomValue(inputsAtom);
  const client = useAtomValue(clientAtom);
  const { dispatch, group, setOverlay, reloadInputs } = useEditorCommands();
  const source = view?.source;
  const sendBlock = useSendBlock();
  useHistoryKeys(dispatch);
  useActivate(source);

  if (view === null) return null;
  const { editor } = view;
  const { movable: movableCount, selected: selectedCount } = selectionCounts(editor);
  return (
    <>
      <Toolbar
        dispatch={dispatch}
        canUndo={editor.past.length > 0 && !editor.dragging}
        canRedo={editor.future.length > 0 && !editor.dragging}
        selectedCount={movableCount}
        immovableReason={movableCount === 0 && selectedCount > 0 ? t.editorImmovable : null}
        tile={tileTarget(editor.mapping, editor.selection)}
        canvas={editor.mapping.canvas}
        canGroup={selectedCount > 0}
        canUngroup={editor.selection.groupIds.length > 0}
        onGroup={group}
        gridSize={editor.mapping.grid.size}
        overlayEnabled={overlayEnabled}
        onToggleOverlay={() => setOverlay(!overlayEnabled)}
        overlayUnavailable={sendBlock}
        fileActions={<FileActions source={view.source} mapping={editor.mapping} sendBlock={sendBlock} />}
      >
        <UnderlayControls />
      </Toolbar>
      <div className={bodyCls}>
        <div className={stageColCls}>
          <Stage state={editor} dispatch={dispatch} client={client} online={online} />
        </div>
        <aside className={sideCls}>
          <SurfaceList mapping={editor.mapping} selection={editor.selection} inputs={inputs} dispatch={dispatch} onReloadInputs={() => void reloadInputs()} />
          <Inspector mapping={editor.mapping} selection={editor.selection} shapeEdit={editor.shapeEdit} inputs={inputs} dispatch={dispatch} />
        </aside>
      </div>
    </>
  );
};

/** The editing screen for the selected Mapping source. */
export const Editor = () => {
  const t = useT();
  const online = useAtomValue(onlineAtom);
  const live = useAtomValue(hasLiveEditorAtom);
  if (!online && !live) return <div className={noteCls}>{t.editorOffline}</div>;
  return (
    <LoadBoundary>
      <EditorBody />
    </LoadBoundary>
  );
};
