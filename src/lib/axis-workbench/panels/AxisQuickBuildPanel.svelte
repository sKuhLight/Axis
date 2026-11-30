<script lang="ts">
  import { editor } from '../../editor.svelte';
  import { quickBuild } from '../../quickBuild.svelte';
  import QuickBuildGrid from '../../QuickBuildGrid.svelte';
  import QuickBuildSearchRow from '../../QuickBuildSearchRow.svelte';
  import { QUICK_BUILD_FILTERS, filterQuickBuildCards } from '../../axis-workbench/quickBuild/filter';
  import { paletteKeyAction } from '../../paletteGrid';

  /**
   * Quick Build, docked. The same chips, search field (the palette's own metrics) and filter chips as the
   * sidecar flyout (shared `QuickBuildGrid` + filter rule), inside the workbench's own panel chrome — no
   * sidecar, no retract, no outside-close. A click arms the existing placement session; a card drag places on
   * the visible grid (the dock never overlays it). A drop over the dock itself is no grid cell, so it shows
   * the danger toast and places nothing.
   */
  let query = $state('');
  let filter = $state('all');
  let hi = $state(0);

  // Order-only load of the catalog (the flyout loads it too; `ensure` is a no-op once cached). A panel whose
  // tab is closed is unmounted and re-runs this on return; while it stays visible, a failed /blocks read is
  // recovered by the Retry below (the flyout retries on every open).
  $effect(() => {
    void quickBuild.ensure();
  });

  const cards = $derived(filterQuickBuildCards(quickBuild.cards, query, filter));
  // The flyout's columns rule at a PHONE width (two per row); a docked desktop panel is width-aware instead:
  // `auto` keeps the cards at the flyout's ~117 px and a wide dock simply shows more columns.
  const columns = $derived(editor.isMobile ? 2 : ('auto' as const));
  /** The columns the grid actually drew (auto mode measures them) — the key rule follows the visible rows. */
  let drawn = $state(0);
  const keyColumns = $derived(drawn > 0 ? drawn : editor.isMobile ? 2 : 3);

  function pick(index: number): void {
    const card = cards[index];
    if (card) quickBuild.pick(card);
  }

  /** The palette's key rule (↑↓←→ / Enter); Esc has nothing to close on a docked panel. */
  function onSearchKey(e: KeyboardEvent): void {
    const action = paletteKeyAction(e.key, hi, cards.length, keyColumns, query);
    if (!action || action.type === 'close') return;
    e.preventDefault();
    if (action.type === 'move') hi = action.hi;
    else pick(action.hi);
  }
</script>

<div class="qb-panel" data-quick-build-panel>
  <QuickBuildSearchRow
    bind:query
    filters={QUICK_BUILD_FILTERS}
    {filter}
    onFilter={(id) => {
      filter = id;
      hi = 0;
    }}
    count={`${cards.length} blocks`}
    placeholder="Search blocks…"
    onKey={onSearchKey}
    onInput={() => (hi = 0)}
  />
  <div class="qb-scroll">
    <QuickBuildGrid {cards} {columns} bind:hi bind:resolvedColumns={drawn} />
    {#if quickBuild.loading}<p class="qb-note">Loading…</p>{/if}
    {#if quickBuild.error}
      <p class="qb-note err">
        {quickBuild.error}
        <button class="qb-retry" type="button" onclick={() => void quickBuild.refresh()}>Retry</button>
      </p>
    {/if}
  </div>
</div>

<style>
  .qb-panel {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    min-height: 0;
    overflow: hidden;
    background: var(--surface);
  }
  .qb-scroll {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 8px;
  }
  .qb-note {
    margin: 8px 2px 0;
    color: var(--textdim);
    font: 600 11px/1.2 var(--font-ui);
  }
  .qb-note.err {
    color: var(--danger);
  }
  .qb-retry {
    margin-left: 6px;
    padding: 2px 8px;
    border: 1px solid var(--surface-3);
    border-radius: 6px;
    background: var(--panel-2);
    color: var(--textdim);
    font: inherit;
    cursor: pointer;
  }
  .qb-retry:hover,
  .qb-retry:focus-visible {
    border-color: var(--accent);
    color: var(--text);
  }
</style>
