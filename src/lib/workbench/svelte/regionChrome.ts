/**
 * Pure pieces of dock REGION chrome: the label of a user-collapsed region's
 * strip (`region.collapse` → DockRegion renders a full-length strip).
 *
 * A collapsed region reads exactly like a collapsed tab stack: `+ <titles>`,
 * joined by the same separator (`collapsedStripLabel`).
 */
import type { DockNode, DockRegionId, PanelInstance } from '../core';
import { collapsedStripLabel } from './panelChrome';

/**
 * Every panel id of a dock subtree in layout order: a stack's tabs in tab
 * order, a split's children depth-first (the order they render in).
 */
export function dockSubtreePanelIds(node: DockNode | null): string[] {
  if (!node) return [];
  if (node.kind === 'tabs') return [...node.panelIds];
  return node.children.flatMap((child) => dockSubtreePanelIds(child));
}

/**
 * Label of a collapsed region's strip: the titles of every panel the region
 * holds, in order, joined like a collapsed stack's strip. An empty region (or
 * panels without a title/type) falls back to the region's own name, so the
 * strip always says what it expands.
 */
export function regionStripLabel(input: {
  region: DockRegionId;
  node: DockNode | null;
  panels: Record<string, PanelInstance | undefined>;
}): string {
  const titles = dockSubtreePanelIds(input.node).map((id) => {
    const panel = input.panels[id];
    return panel?.title ?? panel?.type ?? id;
  });
  return collapsedStripLabel(titles) || input.region;
}
