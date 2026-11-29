<script lang="ts">
  // The cell grid of one page (BeBoard) or of the fixed area (BeFixed): its tiles, the dots and outline of
  // Arrange, and the drop preview of an arrange drag. The grid carries its geometry as data attributes
  // (`data-be-grid`, `data-page`, `data-c`, …): Arrange hit-tests it under the pointer.
  import BeControl from './BeControl.svelte';
  import SurfaceGrid from './SurfaceGrid.svelte';
  import type { BeGhost } from './beHost';
  import type { PageLayout } from './boardGeometry';
  import { isDivider, type BeItem, type BeRect } from './boardModel';
  import type { BeCtl } from './catalog';
  import type { SourcePlaceholder } from './source/sourceBoard';

  let {
    page,
    items,
    layout,
    editMode,
    catalog,
    placeholders = new Map(),
    ghost = null,
    target = false
  }: {
    /** Page name, or the fixed area's id. */
    page: string;
    items: readonly BeItem[];
    layout: Pick<PageLayout, 'c' | 'g' | 'cols' | 'rows' | 'W' | 'H'> & { pos?: Record<string, BeRect> };
    editMode: boolean;
    catalog: ReadonlyMap<string, BeCtl>;
    /** WP10 P5: the generated board's disabled placeholder tiles on this page. */
    placeholders?: ReadonlyMap<string, readonly SourcePlaceholder[]>;
    ghost?: BeGhost | null;
    /** Arrange: the bar's tools and the library act here. */
    target?: boolean;
  } = $props();

  /** The tooltip's reason for a placeholder (why the control cannot be a tile). */
  const REASON: Record<SourcePlaceholder['reason'], string> = {
    'editor-action': 'editor action',
    unbound: 'unbound control',
    'no-param-id': 'no parameter',
    unresolved: 'unresolved geometry'
  };
</script>

<div
  class="be-grid"
  class:arrange={editMode}
  class:target={editMode && target}
  data-be-grid
  data-page={page}
  data-c={layout.c}
  data-g={layout.g}
  data-cols={layout.cols}
  data-rows={layout.rows}
  style:grid-template-columns="repeat({layout.cols}, {layout.c}px)"
  style:grid-template-rows="repeat({layout.rows}, {layout.c}px)"
  style:gap="{layout.g}px"
  style:width="{layout.W}px"
  style:height="{layout.H}px"
  style:--st="{layout.c + layout.g}px"
  style:--ctr="{(layout.c + layout.g / 2).toFixed(1)}px"
>
  {#if editMode}<SurfaceGrid c={layout.c} g={layout.g} {target} />{/if}
  {#each items as it (it.id)}
    {@const pos = layout.pos ? layout.pos[it.id] : it}
    {#if pos}
      <BeControl item={it} ctl={isDivider(it) ? undefined : catalog.get(it.key)} {pos} c={layout.c} g={layout.g} {page} />
    {/if}
  {/each}
  <!-- WP10 P5: an active control with no binding is shown as a disabled tile at its source cell -->
  {#each placeholders.get(page) ?? [] as ph (ph.rect.x + ',' + ph.rect.y + ':' + ph.label)}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="be-ph"
      data-be-placeholder={ph.label}
      aria-disabled="true"
      title={`${ph.label} — ${REASON[ph.reason]}, not available`}
      style:grid-column="{ph.rect.x + 1} / span {ph.rect.w}"
      style:grid-row="{ph.rect.y + 1} / span {ph.rect.h}"
      onpointerdown={(e) => e.stopPropagation()}
    >
      <span class="be-ph-lbl">{ph.label}</span>
    </div>
  {/each}
  {#if ghost && ghost.page === page}
    {#if ghost.h === 0 || ghost.w === 0}
      <!-- a divider drops onto a grid LINE: the line, not a cell, is what it will occupy -->
      {@const st = layout.c + layout.g}
      {#if ghost.h === 0}
        <div
          class="be-ghost line"
          class:bad={!ghost.valid}
          style:left="{ghost.x * st}px"
          style:top="{ghost.y * st - layout.g / 2 - 1.5}px"
          style:width="{Math.max(8, ghost.w * st - layout.g)}px"
        ></div>
      {:else}
        <div
          class="be-ghost line vert"
          class:bad={!ghost.valid}
          style:left="{ghost.x * st - layout.g / 2 - 1.5}px"
          style:top="{ghost.y * st}px"
          style:height="{Math.max(8, ghost.h * st - layout.g)}px"
        ></div>
      {/if}
    {:else}
      <div class="be-ghost" class:bad={!ghost.valid} style:grid-column="{ghost.x + 1} / span {ghost.w}" style:grid-row="{ghost.y + 1} / span {ghost.h}"></div>
    {/if}
  {/if}
</div>

<style>
  .be-grid {
    position: relative;
    display: grid;
    flex: none;
  }
  /* WP10 P5: a disabled placeholder (an editor action the board cannot bind) — at its source cell,
     non-interactive, with the reason in the tooltip */
  .be-ph {
    display: flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    min-width: 0;
    padding: 2px 5px;
    border-radius: 8px;
    border: 1px dashed var(--border2);
    background: color-mix(in srgb, var(--surface) 45%, transparent);
    color: var(--textfaint);
    font: 600 11px/1.15 var(--font-ui);
    text-align: center;
    cursor: help;
  }
  .be-ph-lbl {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .be-ghost {
    z-index: 9;
    pointer-events: none;
    border-radius: 8px;
    border: 2px dashed var(--accent);
    background: color-mix(in srgb, var(--accent) 12%, transparent);
  }  .be-ghost.bad {
    border-color: var(--danger);
    background: color-mix(in srgb, var(--danger) 12%, transparent);
  }
  /* A divider's drop preview is the line it will become. */
  .be-ghost.line {
    position: absolute;
    height: 3px;
    border: 0;
    border-radius: 2px;
    background: var(--accent);
  }
  .be-ghost.line.vert {
    width: 3px;
    height: auto;
  }
  .be-ghost.line.bad {
    background: var(--danger);
  }
</style>
