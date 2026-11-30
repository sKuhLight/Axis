<script lang="ts">
  import PaletteShell from './PaletteShell.svelte';
  import QuickBuildGrid from './QuickBuildGrid.svelte';
  import { editor } from './editor.svelte';
  import { quickBuild } from './quickBuild.svelte';
  import { QUICK_BUILD_FILTERS, filterQuickBuildCards } from './axis-workbench/quickBuild/filter';

  let query = $state('');
  let hi = $state(0);
  let filter = $state('all');

  const FILTERS = QUICK_BUILD_FILTERS;

  const cards = $derived(filterQuickBuildCards(quickBuild.cards, query, filter));
  const columns = $derived(editor.isMobile ? 2 : 3);

  /** A pointer drag is in flight: the sidecar slides out of the way (the ghost still follows the pointer). */
  let retracted = $state(false);

  function pick(index: number): void {
    const card = cards[index];
    if (card) quickBuild.pick(card);
  }

  // A close (✕ / Esc / an outside click) mid-drag must not leave a stuck ghost/preview behind.
  $effect(() => {
    if (quickBuild.open) return;
    retracted = false;
  });

  // Outside click closes the sidecar (M16, replacing "✕ / Esc only"): a pointerdown on anything that is not
  // the sidecar card and not the drag ghost closes it. A press that starts a card drag is inside the card,
  // and a press in flight never closes, so a drag that drops on the grid keeps the sidecar open.
  $effect(() => {
    if (!quickBuild.open) return;
    const onDown = (e: PointerEvent): void => {
      if (retracted) return;
      const el = e.target as HTMLElement | null;
      if (el?.closest?.('[data-quick-build-card], [data-quick-build-ghost]')) return;
      quickBuild.close();
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  });

  // Escape closes the sidecar from anywhere (it is non-modal, so it must not steal Escape from a dialog
  // the app's own chain handles first: those mark the event defaultPrevented).
  $effect(() => {
    if (!quickBuild.open) return;
    let off = (): void => {};
    const t = setTimeout(() => {
      const onKey = (e: KeyboardEvent): void => {
        if (e.key !== 'Escape' || e.defaultPrevented) return;
        e.preventDefault();
        quickBuild.close();
      };
      window.addEventListener('keydown', onKey);
      off = () => window.removeEventListener('keydown', onKey);
    }, 0);
    return () => {
      clearTimeout(t);
      off();
    };
  });
</script>

<PaletteShell
  open={quickBuild.open}
  sidecar
  mobile={editor.isMobile}
  {retracted}
  label="Quick Build"
  bind:query
  placeholder="Search blocks…"
  count={`${cards.length} blocks`}
  filters={FILTERS}
  {filter}
  onFilter={(id) => (filter = id)}
  bind:hi
  itemCount={cards.length}
  {columns}
  onPick={pick}
  onClose={() => quickBuild.close()}
  escapeAnywhere
  hints={['↑↓←→ move', 'Enter place', 'Drag a tile to the grid', 'Esc close']}
>
  <QuickBuildGrid {cards} {columns} bind:hi onDragState={(dragging) => (retracted = dragging)} />
  {#if quickBuild.loading}<p class="qb-note">Loading…</p>{/if}
  {#if quickBuild.error}<p class="qb-note err">{quickBuild.error}</p>{/if}
</PaletteShell>

<style>
  .qb-note {
    margin: 8px 2px 0;
    color: var(--textdim);
    font: 600 11px/1.2 var(--font-ui);
  }
  .qb-note.err {
    color: var(--danger);
  }
</style>
