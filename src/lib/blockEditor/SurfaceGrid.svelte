<script lang="ts">
  // The Block Editor's arrange surface (dots at the cell centres + the dashed page outline). Rendered by
  // BeGrid in Arrange and by the Quick Controls panel in Customize, so both look the same at equal cell
  // sizes. Display-only.
  import { surfaceGridMetrics } from './surfaceGrid';

  let { c, g, target = false }: { c: number; g: number; target?: boolean } = $props();
  const metrics = $derived(surfaceGridMetrics(c, g, 1, 1));
</script>

<div
  class="be-surface-grid"
  class:target
  aria-hidden="true"
  style:--st="{metrics.st}px"
  style:--ctr="{metrics.ctr.toFixed(1)}px"
></div>

<style>
  .be-surface-grid {
    position: absolute;
    inset: 0;
    pointer-events: none;
    background-image: radial-gradient(circle at var(--ctr) var(--ctr), color-mix(in srgb, var(--accent) 30%, transparent) 1.2px, transparent 1.7px);
    background-size: var(--st) var(--st);
    outline: 1px dashed color-mix(in srgb, var(--accent) 22%, transparent);
    outline-offset: 5px;
    border-radius: 2px;
  }
  .be-surface-grid.target {
    outline-color: color-mix(in srgb, var(--accent) 75%, transparent);
  }
</style>
