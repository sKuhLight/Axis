<script lang="ts">
  import BlockGlyph from './BlockGlyph.svelte';
  import { shade } from './catalog';
  import { gridTileBackground, gridTileInk } from './gridTiles';
  import { portal } from './portal';

  /**
   * The ONE drag ghost: a Signal-Grid-like tile (family accent gradient + glyph + label) that follows the
   * pointer. Used by the grid's move gesture and by Quick Build, and portalled to `<body>` so no transformed
   * / clipped ancestor (the retracting sidecar) can trap it.
   */
  let {
    x,
    y,
    accent,
    glyph,
    label,
    light,
    attrs = {}
  }: {
    /** Pointer position in viewport px (the chip is centred on it). */
    x: number;
    y: number;
    /** Block-family accent (`catFor(...).accent`) — the tile background/ink/border source. */
    accent: string;
    glyph: string;
    label: string;
    /** Light theme (the gridTile* helpers flip the tint). */
    light: boolean;
    /** Extra attributes for the chip, e.g. `data-quick-build-ghost` (the flyout's outside-click guard). */
    attrs?: Record<string, string>;
  } = $props();

  let layerEl = $state<HTMLElement | null>(null);
  // The UI-scale setting zooms `<html>`, so px inside this layer are LAYOUT units while pointer coords and
  // getBoundingClientRect are VISUAL. The layer spans the viewport, so its visual/layout width ratio is the
  // cumulative zoom: dividing by it keeps the chip centred on the pointer at any scale.
  let zoom = $state(1);

  function measure(): void {
    if (!layerEl?.offsetWidth) return;
    const visual = layerEl.getBoundingClientRect().width;
    if (visual > 0) zoom = visual / layerEl.offsetWidth;
  }

  // Runs once the portalled layer exists, and again on a viewport resize (the ratio is width-based).
  $effect(() => {
    if (!layerEl) return;
    measure();
    const onResize = (): void => measure();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  });
</script>

<div class="bdg-layer" use:portal bind:this={layerEl}>
  <div
    {...attrs}
    class="bdg-chip"
    style="transform: translate({x / zoom}px, {y / zoom}px) translate(-50%, -50%) rotate(-3deg); background: {gridTileBackground(accent, light)}; color: {gridTileInk(accent, light)}; border-color: {shade(accent, light ? 0.2 : -0.3)};"
  >
    <span class="bdg-glyph"><BlockGlyph {glyph} /></span>
    <span class="bdg-label">{label}</span>
  </div>
</div>

<style>
  /* Inert full-viewport layer: it must never take part in the drag hit test. */
  .bdg-layer {
    position: fixed;
    inset: 0;
    z-index: 1000;
    pointer-events: none;
  }
  /* A 1×1 grid tile lifted off the board: accent gradient, glyph above the label, tilted. */
  .bdg-chip {
    position: absolute;
    top: 0;
    left: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 3px;
    box-sizing: border-box;
    width: 82px;
    min-height: 82px;
    padding: 6px;
    border: 1px solid;
    border-radius: 9px;
    font: 700 11px/1.15 var(--font-ui);
    text-align: center;
    pointer-events: none;
    box-shadow: 0 16px 34px rgba(0, 0, 0, 0.5);
    will-change: transform;
  }
  .bdg-glyph {
    font-size: 20px;
    line-height: 1;
    opacity: 0.85;
  }
  .bdg-label {
    max-width: 100%;
    overflow: hidden;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
  }
</style>
