<script lang="ts">
  import BlockGlyph from './BlockGlyph.svelte';
  import BlockDragGhost from './BlockDragGhost.svelte';
  import { editor } from './editor.svelte';
  import { quickBuild } from './quickBuild.svelte';
  import type { QuickBuildCardView } from './axis-workbench/quickBuild/cards';
  import { baseName, packFor } from './blocks';
  import { catFor } from './catalog';
  import { theme } from './theme.svelte';
  import { gridTileBackground, gridTileInk, gridTileInkDim } from './gridTiles';

  /**
   * The Quick Build card grid — the ONE chip renderer behind both surfaces: the sidecar flyout
   * (`QuickBuildFlyout`) and the docked workbench panel (`AxisQuickBuildPanel`).
   *
   * A card is the Signal Grid's chip: the block family's accent gradient + `BlockGlyph` + the 2-line label,
   * at the same 1×1 size and columns rule. A `present` card is dimmed with a ✓ and is not draggable; a click
   * arms the existing placement session (`quickBuild.pick`), a pointer drag (capture + ghost +
   * `elementFromPoint` on `[data-idx]`) places on an empty cell / replaces a shunt (`quickBuild.pointerDrop`).
   */
  let {
    cards,
    columns,
    resolvedColumns = $bindable(0),
    hi = $bindable(0),
    onDragState
  }: {
    cards: readonly QuickBuildCardView[];
    /**
     * Fixed items per row, or `'auto'`: the card stays at the flyout's size and a wider container simply
     * shows MORE columns (the docked panel can be very wide; the flyout is a ~380 px sidecar).
     */
    columns: number | 'auto';
    /** The columns actually drawn (auto mode measures the used tracks) — keyboard row moves follow the render. */
    resolvedColumns?: number;
    /** Highlighted (hover / keyboard) card index. */
    hi?: number;
    /** A card drag starts / ends — the flyout retracts its sidecar, the panel stays docked. */
    onDragState?: (dragging: boolean) => void;
  } = $props();

  // ── card metrics (M12): the flyout's chip is a 380 px sidecar at 3 columns ⇒ ≈117 px. `auto` lays out
  //    tracks at that size (`auto-fill`), so a wide dock wraps into more columns instead of inflating three
  //    cards to ~450 px; the cap keeps a NARROW panel (two tracks) from stretching a card past the flyout
  //    class as well. ──
  const CARD_MIN = 108;
  const CARD_MAX = 128;

  const auto = $derived(columns === 'auto');
  const fixed = $derived(typeof columns === 'number' ? columns : 1);
  const gridStyle = $derived(
    auto
      ? `grid-template-columns: repeat(auto-fill, minmax(${CARD_MIN}px, 1fr)); --qb-card-max: ${CARD_MAX}px`
      : `grid-template-columns: repeat(${fixed}, minmax(0, 1fr))`
  );

  let gridEl = $state<HTMLDivElement | null>(null);

  /** The used track count of the drawn grid — the browser resolves `auto-fill`, so this is the truth. */
  function drawnColumns(el: HTMLElement): number {
    if (typeof getComputedStyle === 'undefined') return 1;
    return Math.max(1, getComputedStyle(el).gridTemplateColumns.split(' ').filter(Boolean).length);
  }

  // Report what is drawn so the keyboard rule (↑↓ by a row, ←→ by one) matches the visible rows.
  $effect(() => {
    if (!auto) {
      resolvedColumns = fixed;
      return;
    }
    const el = gridEl;
    if (!el) return;
    const measure = (): void => {
      resolvedColumns = drawnColumns(el);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  });

  const light = $derived(theme.cfg.base === 'light');

  // The tile is the Signal Grid's chip: the block family's accent gradient + glyph + short label.
  const cat = (card: QuickBuildCardView) => catFor(packFor(card.name), baseName(card.name));
  const tileStyle = (card: QuickBuildCardView): string => {
    const c = cat(card);
    return `background:${gridTileBackground(c.accent, light)};color:${gridTileInk(c.accent, light)};--tile-ink:${gridTileInk(c.accent, light)};--tile-ink-dim:${gridTileInkDim(c.accent, light)}`;
  };

  // ── pointer drag (M12): pointerdown + capture, a ghost follows the pointer, `elementFromPoint` finds the
  //    grid cell under it, the store's preview draws the live ＋/✕ and the release places on empty/shunt. ──
  interface Press {
    card: QuickBuildCardView;
    el: HTMLElement;
    id: number;
    x: number;
    y: number;
    moved: boolean;
  }
  let ghost = $state<{ x: number; y: number; card: QuickBuildCardView } | null>(null);
  let press: Press | null = null;
  let suppressClick = false;

  function cellAt(x: number, y: number): { row: number; col: number } | null {
    if (typeof document === 'undefined') return null;
    const el = document.elementFromPoint(x, y)?.closest?.('[data-idx]') as HTMLElement | null;
    const [row = '', col = ''] = (el?.dataset.idx ?? '').split(',');
    const r = Number(row);
    const c = Number(col);
    return el && Number.isInteger(r) && Number.isInteger(c) ? { row: r, col: c } : null;
  }

  function onPointerDown(event: PointerEvent, card: QuickBuildCardView): void {
    if (card.state !== 'available' || event.button !== 0) return;
    const el = event.currentTarget as HTMLElement;
    try {
      el.setPointerCapture(event.pointerId);
    } catch {
      /* capture is an optimisation; the click path still works */
    }
    press = { card, el, id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
  }

  function onPointerMove(event: PointerEvent): void {
    const p = press;
    if (!p || p.id !== event.pointerId) return;
    if (!p.moved && Math.hypot(event.clientX - p.x, event.clientY - p.y) < 6) return;
    if (!p.moved) onDragState?.(true);
    p.moved = true;
    ghost = { x: event.clientX, y: event.clientY, card: p.card };
    const cell = cellAt(event.clientX, event.clientY);
    quickBuild.pointerHover(cell?.row ?? null, cell?.col ?? null);
  }

  function endPress(event: PointerEvent, commit: boolean): void {
    const p = press;
    if (!p || p.id !== event.pointerId) return;
    press = null;
    onDragState?.(false);
    try {
      p.el.releasePointerCapture(event.pointerId);
    } catch {
      /* the pointer may already be released */
    }
    ghost = null;
    quickBuild.pointerHover(null, null);
    if (!p.moved) return; // a plain click: the click handler arms the card (the existing session)
    // The browser may still echo a click after the drag: swallow exactly that one.
    suppressClick = true;
    setTimeout(() => (suppressClick = false), 350);
    if (!commit) return;
    const cell = cellAt(event.clientX, event.clientY);
    if (!cell) {
      editor.showToast('Drop the block on a grid cell', 'var(--danger)');
      return;
    }
    quickBuild.pointerDrop(p.card, cell.row, cell.col);
  }

  function pick(index: number): void {
    const card = cards[index];
    if (card) quickBuild.pick(card);
  }

  function onClick(event: MouseEvent, card: QuickBuildCardView): void {
    if (suppressClick) {
      suppressClick = false;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    quickBuild.pick(card, { x: event.clientX, y: event.clientY });
  }

  // A press whose own element never delivers the release (capture failed, the card was removed mid-drag)
  // must not leave `press` set. A window release of the same pointer, a pointer cancel, or the window losing
  // focus ends the press; unmount clears it and the store's grid preview.
  $effect(() => {
    if (typeof window === 'undefined') return;
    const release = (e: PointerEvent): void => {
      if (press && e.pointerId === press.id) endPress(e, false);
    };
    const blur = (): void => {
      if (!press) return;
      press = null;
      onDragState?.(false);
      ghost = null;
      quickBuild.pointerHover(null, null);
    };
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
      window.removeEventListener('blur', blur);
      press = null;
      ghost = null;
      quickBuild.preview = null;
    };
  });
</script>

<div
  class="qb-grid"
  class:auto
  data-quick-build-grid
  data-columns={auto ? 'auto' : fixed}
  bind:this={gridEl}
  style={gridStyle}
>
  {#each cards as card, index (card.slug + ':' + card.instance)}
    <button
      class="qb-card"
      class:present={card.state === 'present'}
      class:dragging={!!ghost && ghost.card === card}
      class:on={index === hi}
      style={tileStyle(card)}
      type="button"
      data-quick-build={`${card.slug}.${card.instance}`}
      data-state={card.state}
      title={card.state === 'present' ? `${card.name} is already on the grid` : `Drag ${card.name} to the grid`}
      onpointerdown={(event) => onPointerDown(event, card)}
      onpointermove={onPointerMove}
      onpointerup={(event) => endPress(event, true)}
      onpointercancel={(event) => endPress(event, false)}
      onlostpointercapture={(event) => endPress(event, false)}
      onclick={(event) => onClick(event, card)}
      onmouseenter={() => (hi = index)}
    >
      <span class="qb-glyph"><BlockGlyph glyph={cat(card).glyph} /></span>
      <span class="qb-name">{card.name}</span>
      {#if card.state === 'present'}<span class="qb-done" title="already on the grid">✓</span>{/if}
    </button>
  {/each}
</div>

{#if ghost}
  {@const gc = cat(ghost.card)}
  <BlockDragGhost
    x={ghost.x}
    y={ghost.y}
    accent={gc.accent}
    glyph={gc.glyph}
    label={ghost.card.name}
    {light}
    attrs={{ 'data-quick-build-ghost': '' }}
  />
{/if}

<style>
  .qb-grid {
    display: grid;
    gap: 6px;
  }
  /* Auto mode (the docked panel): tracks are flyout-sized, so extra width is extra columns. The cap is the
     narrow case — two 1fr tracks in a small panel must not stretch a card past the flyout's size class. */
  .qb-grid.auto .qb-card {
    max-width: var(--qb-card-max);
  }
  /* 1×1 block tiles: the grid's family gradient + glyph, the label inside (like a placed cell). */
  .qb-card {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 3px;
    aspect-ratio: 1;
    min-width: 0;
    padding: 5px;
    border: 1px solid color-mix(in srgb, var(--border) 70%, transparent);
    border-radius: 8px;
    font: 600 11px/1.15 var(--font-ui);
    text-align: center;
    cursor: grab;
    overflow: hidden;
    touch-action: none;
    user-select: none;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 2px 6px rgba(0, 0, 0, 0.3);
  }
  .qb-card.on,
  .qb-card:hover {
    border-color: var(--accent);
    box-shadow: 0 0 0 1px var(--accent);
  }
  .qb-card:active {
    cursor: grabbing;
  }
  .qb-glyph {
    font-size: 19px;
    line-height: 1;
    color: var(--tile-ink-dim);
  }
  .qb-card.present {
    opacity: 0.55;
    filter: saturate(0.4);
    cursor: default;
    touch-action: auto;
  }
  /* the card that is being dragged: dimmed while its ghost follows the pointer */
  .qb-card.dragging {
    opacity: 0.3;
  }
  .qb-done {
    position: absolute;
    top: 3px;
    right: 5px;
    font-size: 11px;
    font-weight: 700;
    color: var(--tile-ink);
  }
  .qb-name {
    overflow: hidden;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    max-width: 100%;
    color: var(--tile-ink);
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.4);
  }
</style>
