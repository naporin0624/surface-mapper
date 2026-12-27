import type { Key } from 'react-aria-components';
import type { Selection } from '../../editor/state';
import { isGroupNode, nodeId } from '../../model/layers';
import type { LayerNode, Mapping } from '../../model/mapping';
import { toIdSet } from './tree-dnd';

export const selectionOfKeys = (m: Mapping, keys: 'all' | ReadonlySet<Key>): Selection => {
  const ids = keys === 'all' ? new Set([...m.surfaces.map((s) => s.id), ...m.groups.map((g) => g.id)]) : toIdSet(keys);
  return { surfaceIds: m.surfaces.map((s) => s.id).filter((id) => ids.has(id)), groupIds: m.groups.map((g) => g.id).filter((id) => ids.has(id)), corner: null };
};

/** The rows on screen: every node except those inside a collapsed group. */
export const shownIds = (layers: readonly LayerNode[], collapsed: ReadonlySet<string>): ReadonlySet<string> =>
  new Set(layers.flatMap((n) => [nodeId(n), ...(isGroupNode(n) && !collapsed.has(n.group) ? shownIds(n.children, collapsed) : [])]));

/** Removes from `keys` itself: the tree keeps that set, and its range anchor with it, only while the selection equals it. */
export const dropUnshown = (keys: 'all' | Set<Key>, shown: ReadonlySet<string>): void => {
  if (keys === 'all') return;
  [...keys].filter((key) => !shown.has(String(key))).forEach((key) => keys.delete(key));
};
