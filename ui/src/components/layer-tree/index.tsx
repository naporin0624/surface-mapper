import type { Dispatch } from 'react';
import { useAtomValue, useSetAtom } from 'jotai';
import { IconButton } from '@naporin0624/ui/icon-button';
import { EyeIcon, EyeOffIcon } from '@naporin0624/ui/icons';
import { Tree, type TreeNode, type TreeReorder } from '@naporin0624/ui/tree';
import { collapsedGroupsAtom, toggleCollapsedAtom } from '../../atoms/layers';
import type { Action, UiAction } from '../../editor/reducer';
import type { Selection } from '../../editor/state';
import { isGroupNode } from '../../model/layers';
import type { Group, LayerNode, Mapping, Surface } from '../../model/mapping';
import type { Messages } from '../../i18n/messages';
import { useT } from '../../i18n/use-t';
import { hiddenByAncestor } from '../../model/visibility';
import { treeCls } from './styles.css';
import { dropUnshown, selectionOfKeys, shownIds } from './selection';
import { dropActionFor, dropOperationFor } from './tree-dnd';

type Props = { mapping: Mapping; selection: Selection; dispatch: Dispatch<UiAction> };

type Entry = { name: string; visible: boolean; meta: string; toggle: Action };

const surfaceEntry = (t: Messages, s: Surface): Entry => ({
  name: s.name,
  visible: s.visible,
  meta: s.source === '' ? t.unassigned : s.source,
  toggle: { type: 'patchSurface', surfaceId: s.id, patch: { visible: !s.visible } },
});

const groupEntry = (t: Messages, g: Group, count: number): Entry => ({
  name: g.name,
  visible: g.visible,
  meta: t.layerGroupCount(count),
  toggle: { type: 'patchGroup', groupId: g.id, patch: { visible: !g.visible } },
});

const VisibilityToggle = ({ entry, dispatch }: { entry: Entry; dispatch: Dispatch<UiAction> }) => {
  const t = useT();
  return (
    <IconButton variant="ghost" aria-pressed={entry.visible} aria-label={entry.visible ? t.layerHide(entry.name) : t.layerShow(entry.name)} onPress={() => dispatch(entry.toggle)}>
      {entry.visible ? <EyeIcon /> : <EyeOffIcon />}
    </IconButton>
  );
};

type View = { t: Messages; mapping: Mapping; hidden: ReadonlySet<string>; dispatch: Dispatch<UiAction> };

const entryOf = (t: Messages, node: LayerNode, mapping: Mapping): { id: string; entry: Entry } | null => {
  if (isGroupNode(node)) {
    const g = mapping.groups.find((x) => x.id === node.group);
    return g === undefined ? null : { id: g.id, entry: groupEntry(t, g, node.children.length) };
  }
  const s = mapping.surfaces.find((x) => x.id === node.surface);
  return s === undefined ? null : { id: s.id, entry: surfaceEntry(t, s) };
};

const treeNodesOf = (nodes: readonly LayerNode[], view: View): readonly TreeNode[] =>
  nodes.flatMap((node) => {
    const found = entryOf(view.t, node, view.mapping);
    if (found === null) return [];
    const { id, entry } = found;
    const dimmed = view.hidden.has(id);
    return [
      {
        id,
        label: entry.name,
        meta: dimmed ? view.t.layerHiddenByGroup : entry.meta,
        isDimmed: dimmed,
        leading: <VisibilityToggle entry={entry} dispatch={view.dispatch} />,
        children: isGroupNode(node) ? treeNodesOf(node.children, view) : undefined,
      },
    ];
  });

const reorderOf = ({ t, mapping, dispatch }: View): TreeReorder => ({
  handleLabel: t.layerReorder,
  getDropOperation: (dragged, target) => dropOperationFor(mapping, dragged, target),
  onMove: (keys, target) => {
    const action = dropActionFor(mapping, keys, target);
    if (action !== null) dispatch(action);
  },
});

const expandedOf = (mapping: Mapping, collapsed: ReadonlySet<string>): ReadonlySet<string> => new Set(mapping.groups.map((g) => g.id).filter((id) => !collapsed.has(id)));

const selectedOf = (selection: Selection): ReadonlySet<string> => new Set([...selection.surfaceIds, ...selection.groupIds]);

/** Surfaces and groups as a nested tree: select, collapse, toggle visibility, drag to move. */
export const LayerTree = ({ mapping, selection, dispatch }: Props) => {
  const t = useT();
  const collapsed = useAtomValue(collapsedGroupsAtom);
  const toggleCollapsed = useSetAtom(toggleCollapsedAtom);
  const view: View = { t, mapping, hidden: hiddenByAncestor(mapping), dispatch };
  const expanded = expandedOf(mapping, collapsed);

  return (
    <div className={treeCls}>
      <Tree
        aria-label={t.layersHeading}
        nodes={treeNodesOf(mapping.layers, view)}
        selectedKeys={selectedOf(selection)}
        onSelectionChange={(keys) => {
          dropUnshown(keys, shownIds(mapping.layers, collapsed));
          dispatch({ type: 'select', selection: selectionOfKeys(mapping, keys) });
        }}
        expandedKeys={expanded}
        onExpandedChange={(next) => mapping.groups.filter((g) => next.has(g.id) !== expanded.has(g.id)).forEach((g) => toggleCollapsed(g.id))}
        reorder={reorderOf(view)}
      />
    </div>
  );
};
