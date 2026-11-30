/**
 * Svelte action: move a node out of its component's subtree and into `target` (default `<body>`), removing
 * it again on destroy.
 *
 * A drag ghost needs this: a `position: fixed` descendant of a transformed ancestor (the retracting Quick
 * Build sidecar uses `transform: translateX(88%)`) is positioned relative to that ancestor, and an
 * `overflow: hidden` ancestor clips it. Portalling to `<body>` keeps viewport coordinates viewport-wide.
 */
export function portal(node: HTMLElement, target: HTMLElement = document.body): { destroy: () => void } {
  target.appendChild(node);
  return {
    destroy() {
      // The node may already be gone (or re-parented): only undo our own append.
      if (node.parentNode === target) target.removeChild(node);
    }
  };
}
