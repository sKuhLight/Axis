<script lang="ts">
  import DockNodeView from './DockNode.svelte';
  import CollapsedStrip from './CollapsedStrip.svelte';
  import { getWorkbenchContext } from './context';
  import { collapsedNodeExtent, isDockNodeCollapsed, stackCollapsedIn } from './dockLayout';
  import { regionStripLabel } from './regionChrome';
  import type { DockRegionId } from '../core';

  let {
    region,
    mobileInlineHidden = false,
    overlay = false
  }: {
    region: DockRegionId;
    mobileInlineHidden?: boolean;
    overlay?: boolean;
  } = $props();
  const { controller, registry } = getWorkbenchContext();
  // Pages: the dock rendered here is the ACTIVE page's — switching pages swaps
  // the whole region tree. During a panel drag it is the LIFTED page (the
  // dragged panel taken out), so its slot collapses and the rest fills in.
  const page = $derived($controller.renderedPage);
  const node = $derived(page?.dock.root[region] ?? null);
  const state = $derived(page?.dock.regions[region]);
  const empty = $derived(!node);
  const hidden = $derived(empty && !$controller.editMode && region !== 'main');
  const horizontalRegion = $derived(region === 'top' || region === 'bottom');
  const sideRegion = $derived(region === 'left' || region === 'right');
  // Edit mode: an empty side region is a slim labelled strip (a drop target),
  // not a full-size block; main keeps its placeholder.
  const emptyStrip = $derived(empty && region !== 'main' && !overlay);
  // Every stack in the region is a collapsed strip: a side region shrinks to
  // the strips (its neighbours take the space); main pins them to its top edge.
  const collapsedExtent = $derived.by(() => {
    if (!node || overlay) return null;
    const isCollapsed = stackCollapsedIn($controller.activeLayout?.panels ?? {});
    if (!isDockNodeCollapsed(node, isCollapsed)) return null;
    return collapsedNodeExtent(node, sideRegion ? 'horizontal' : 'vertical', isCollapsed);
  });

  const regionStyle = $derived.by(() => {
    if (overlay) return '';
    if (region === 'main') return '';
    if (emptyStrip) return '';
    if (collapsedExtent != null && !state?.collapsed) return horizontalRegion ? `height:${collapsedExtent}px;` : `width:${collapsedExtent}px;`;
    const px = state?.sizePx;
    if (!px || state?.collapsed) return '';
    return horizontalRegion ? `height:${px}px;` : `width:${px}px;`;
  });
  const bodyStyle = $derived(region === 'main' && collapsedExtent != null ? `bottom:auto; height:${collapsedExtent}px;` : '');

  // Edit mode with a host Add palette: an empty region offers "+ Panel" — the
  // palette on Panels with this region as its fixed target.
  const canAdd = $derived($controller.editMode && !overlay && !!registry.addPalette);
  const regionName = $derived(region === 'main' ? 'main region' : `${region} region`);
  function openAdd() {
    controller.openAddPalette({
      filter: 'panels',
      target: { kind: 'panel', to: { kind: 'region', region }, label: `Into the ${regionName}` }
    });
  }

  // A collapsed region is a full-length strip labelled like a collapsed stack:
  // `+ <titles of the panels it hides>` (falling back to the region's name).
  const stripLabel = $derived(
    regionStripLabel({ region, node, panels: $controller.activeLayout?.panels ?? {} })
  );

  function toggleCollapse() {
    controller.dispatch({ type: 'region.collapse', region, collapsed: !state?.collapsed });
  }

  function resizeDown(e: PointerEvent) {
    if (region === 'main') return;
    e.preventDefault();
    const start = horizontalRegion ? e.clientY : e.clientX;
    const current = state?.sizePx ?? (horizontalRegion ? 260 : 320);
    const sign = region === 'right' || region === 'bottom' ? -1 : 1;
    const onMove = (ev: PointerEvent) => {
      const delta = (horizontalRegion ? ev.clientY : ev.clientX) - start;
      controller.dispatch({ type: 'region.resize', region, sizePx: Math.max(120, current + delta * sign) });
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      document.body.style.cursor = '';
    };
    document.body.style.cursor = horizontalRegion ? 'ns-resize' : 'ew-resize';
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    // pointercancel fires no pointerup — without it the resize stays "live" and the cursor stuck.
    // Nothing is committed on release (every move already resized), so cancelling is the same teardown.
    window.addEventListener('pointercancel', onUp);
  }
</script>

{#if !hidden}
  <section
    class="aw-region aw-region-{region}"
    class:collapsed={state?.collapsed}
    class:empty
    class:empty-strip={emptyStrip}
    class:all-collapsed={collapsedExtent != null}
    class:mobile-inline-hidden={mobileInlineHidden}
    class:overlay
    data-region={region}
    style={regionStyle}
  >
    {#if state?.collapsed}
      <!-- User-collapsed region: the same full-length strip a collapsed stack
           renders (`CollapsedStrip`), vertical in a side region. -->
      <CollapsedStrip variant="region" vertical={sideRegion} {region} label={stripLabel} onclick={toggleCollapse} />
    {:else if node}
      <div class="aw-region-body" style={bodyStyle}>
        <DockNodeView {node} {region} stripVertical={sideRegion} {overlay} />
      </div>
      {#if region !== 'main' && !overlay && collapsedExtent == null}
        <button class="aw-region-collapse" type="button" title="Collapse {region}" onclick={toggleCollapse}>−</button>
        <div class="aw-region-resize" role="separator" onpointerdown={resizeDown}></div>
      {/if}
    {:else if emptyStrip}
      <div class="aw-region-empty-strip" class:vertical={sideRegion} data-empty-region={region}>
        {#if canAdd && !$controller.drag}
          <button class="aw-region-add" type="button" data-region-add={region} title={`Add a panel to the ${regionName}`} aria-label={`Add a panel to the ${regionName}`} onclick={openAdd}>
            <span>+ Panel · {region}</span>
          </button>
        {:else}
          <span>{region}</span>
        {/if}
      </div>
    {:else}
      <div class="aw-region-empty" data-empty-region={region}>
        <span>Drop panels in {region}</span>
        {#if canAdd && !$controller.drag}
          <button class="aw-region-add main" type="button" data-region-add={region} title={`Add a panel to the ${regionName}`} aria-label={`Add a panel to the ${regionName}`} onclick={openAdd}>+ Panel</button>
        {/if}
      </div>
    {/if}
  </section>
{/if}

<style>
  .aw-region {
    position: relative;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
    background: var(--aw-bg);
  }
  .aw-region.overlay {
    width: 100%;
    height: 100%;
    flex: 1;
    background: var(--aw-bg-2);
  }
  .aw-region-main {
    flex: 1;
  }
  .aw-region-left,
  .aw-region-right {
    width: 320px;
    flex: none;
    border-color: var(--aw-border);
    background: var(--aw-bg-2);
  }
  .aw-region-left {
    border-right: 1px solid color-mix(in srgb, var(--aw-border) 64%, transparent);
  }
  .aw-region-right {
    border-left: 1px solid color-mix(in srgb, var(--aw-border) 64%, transparent);
  }
  .aw-region-top,
  .aw-region-bottom {
    height: 240px;
    flex: none;
    border-color: var(--aw-border);
    background: var(--aw-bg-2);
  }
  .aw-region-top {
    border-bottom: 1px solid color-mix(in srgb, var(--aw-border) 64%, transparent);
  }
  .aw-region-bottom {
    border-top: 1px solid color-mix(in srgb, var(--aw-border) 64%, transparent);
  }
  .aw-region.collapsed {
    flex: none;
  }
  /* A user-collapsed region is a FULL-LENGTH strip, not a 32px button: a side
     region is a full-height vertical strip as wide as a collapsed stack strip;
     a top/bottom region a full-width bar of the same height. */
  .aw-region.collapsed.aw-region-left,
  .aw-region.collapsed.aw-region-right {
    width: 36px;
    height: auto;
    align-self: stretch;
  }
  .aw-region.collapsed.aw-region-top,
  .aw-region.collapsed.aw-region-bottom {
    width: auto;
    height: 36px;
    align-self: stretch;
  }
  .aw-region-collapse {
    border: 1px solid var(--aw-border);
    background: var(--aw-surface);
    color: var(--aw-text-muted);
    cursor: pointer;
  }
  .aw-region-collapse {
    position: absolute;
    bottom: 6px;
    right: 6px;
    z-index: 5;
    width: 22px;
    height: 22px;
    border-radius: 6px;
    opacity: 0;
    transition: opacity 0.12s ease;
  }
  .aw-region:hover .aw-region-collapse,
  .aw-root.aw-editing .aw-region-collapse {
    opacity: 1;
  }
  .aw-region-resize {
    position: absolute;
    z-index: 4;
  }
  .aw-region-left .aw-region-resize,
  .aw-region-right .aw-region-resize {
    top: 0;
    bottom: 0;
    width: 10px;
    cursor: ew-resize;
  }
  .aw-region-left .aw-region-resize {
    right: -4px;
  }
  .aw-region-right .aw-region-resize {
    left: -4px;
  }
  .aw-region-top .aw-region-resize,
  .aw-region-bottom .aw-region-resize {
    left: 0;
    right: 0;
    height: 10px;
    cursor: ns-resize;
  }
  .aw-region-top .aw-region-resize {
    bottom: -4px;
  }
  .aw-region-bottom .aw-region-resize {
    top: -4px;
  }
  /* Region body: fills the region (the dock tree lays out inside it). A fully
     collapsed main pins it to the top edge at the strips' height. */
  .aw-region-body {
    position: absolute;
    inset: 0;
    min-width: 0;
    min-height: 0;
  }
  /* Edit mode: an empty side region is a slim labelled strip, not a 320/240px
     block — still a drop target (dock to that edge). */
  .aw-region.empty-strip.aw-region-left,
  .aw-region.empty-strip.aw-region-right {
    width: 44px;
  }
  .aw-region.empty-strip.aw-region-top,
  .aw-region.empty-strip.aw-region-bottom {
    height: 48px;
  }
  .aw-region-empty-strip {
    position: absolute;
    inset: 6px;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    border: 1px dashed color-mix(in srgb, var(--aw-accent) 32%, var(--aw-border-2));
    border-radius: 9px;
    color: var(--aw-text-faint);
    font: 600 10px/1 var(--aw-font-mono);
    letter-spacing: 0.14em;
    text-transform: uppercase;
    white-space: nowrap;
  }
  .aw-region-empty-strip.vertical span {
    writing-mode: vertical-rl;
    transform: rotate(180deg);
  }
  .aw-region-empty {
    position: absolute;
    inset: 8px;
    display: grid;
    place-items: center;
    align-content: center;
    gap: 12px;
    border: 1px dashed var(--aw-border-2);
    border-radius: 10px;
    color: var(--aw-text-faint);
    background: color-mix(in srgb, var(--aw-surface) 34%, transparent);
    font: 700 9px/1 var(--aw-font-mono);
    letter-spacing: 0.12em;
    text-transform: uppercase;
  }
  /* "+ Panel" in an empty region (edit mode): fills a strip, a button in main. */
  .aw-region-add {
    border: 0;
    background: transparent;
    color: var(--aw-accent);
    cursor: pointer;
    font: 700 10px/1 var(--aw-font-mono);
    letter-spacing: 0.1em;
    text-transform: uppercase;
    white-space: nowrap;
  }
  .aw-region-empty-strip .aw-region-add {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 9px;
  }
  .aw-region-empty-strip.vertical .aw-region-add span {
    writing-mode: vertical-rl;
    transform: rotate(180deg);
  }
  .aw-region-add:hover,
  .aw-region-add:focus-visible {
    background: color-mix(in srgb, var(--aw-accent) 10%, transparent);
    outline: none;
  }
  .aw-region-add.main {
    height: 32px;
    padding: 0 16px;
    border: 1px dashed color-mix(in srgb, var(--aw-accent) 60%, transparent);
    border-radius: 9px;
    font: 700 12px/1 var(--aw-font-ui);
    letter-spacing: 0.02em;
    text-transform: none;
  }
  /* Panel drags: the dock-drop overlay (zones, edge bars, landing shape) is the
     only target chrome; empty placeholders just brighten so they read as targets. */
  :global(.aw-root.aw-dragging-panel) .aw-region-empty-strip,
  :global(.aw-root.aw-dragging-panel) .aw-region-empty {
    border-color: color-mix(in srgb, var(--aw-accent) 55%, transparent);
    color: color-mix(in srgb, var(--aw-accent) 70%, var(--aw-text-muted));
  }
  @media (max-width: 760px) {
    .aw-region.mobile-inline-hidden {
      display: none;
    }
    .aw-region-bottom {
      max-height: 90%;
    }
    .aw-region-main {
      min-height: 90px;
    }
  }
</style>
