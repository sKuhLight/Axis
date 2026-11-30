<script lang="ts">
  // The parameter board core (M11 slice A): the pages board (BeBoard -> BeGrid -> BeControl) and the board
  // instance bridge the BeArrange session and the surface's page navigation drive. The host is provided here
  // (when one is passed) and the board functions are written into the caller's `api`, so no caller holds the
  // BeBoard component instance. BeSurface keeps the header, the page navigation, the fixed rail, the arrange
  // bar, find, pin and the library; this is the seam a custom panel can mount next.
  import BeBoard from './BeBoard.svelte';
  import { setBeHost, type BeHost } from './beHost';
  import { createBeBoardApi, type BeBoardApi } from './beBoardApi';
  import type { PageLayout } from './boardGeometry';
  import type { BoardPage } from './boardView';
  import type { BeCtl } from './catalog';
  import type { BeGhost } from './beHost';
  import type { BeState } from './beState.svelte';
  import type { BeNav } from './boardGeometry';
  import type { SourcePlaceholder } from './source/sourceBoard';

  let {
    state: boardState,
    pages,
    layouts,
    nav,
    phone,
    highlight,
    active,
    flashPage = null,
    endPad,
    anchorWidth,
    preserveStripOffset = false,
    catalog,
    placeholders = new Map(),
    ghost = null,
    dragging = false,
    canArrange = true,
    api,
    host = null,
    onMeasure,
    onVisible,
    onScroll,
    onBackgroundDown,
    onArrange
  }: {
    /** The board state store (`page`, `editMode`); the surface owns it, the board reads it. */
    state: BeState;
    /** Items drawn per page (the pages whose controls the catalog lists right now). */
    pages: BoardPage[];
    /** The measured layout of every page (one cell size for pages and fixed area). */
    layouts: Record<string, PageLayout>;
    nav: BeNav;
    /** Phone layout: stacked pages of their own height, no snapping. */
    phone: boolean;
    /** Pages highlighted as visible (tab tint). */
    highlight: Set<string>;
    /** Current page (brought into view when the board first mounts). */
    active: string;
    flashPage?: string | null;
    /** Room after the last phone page. */
    endPad: number;
    /** Use the host width while Arrange resizes the column alongside the strip. */
    anchorWidth?: number;
    /** If an expanding band changes the cell size, keep the strip's place within its active page. */
    preserveStripOffset?: boolean;
    catalog: ReadonlyMap<string, BeCtl>;
    /** WP10 P5: the disabled placeholder tiles of the generated board, by page name. */
    placeholders?: ReadonlyMap<string, readonly SourcePlaceholder[]>;
    ghost?: BeGhost | null;
    /** An arrange drag is running (no snapping meanwhile). */
    dragging?: boolean;
    /** The empty-page hint offers "Arrange" (not on the phone layout). */
    canArrange?: boolean;
    /** The board-instance bridge the caller's BeArrange session calls (filled in below). */
    api: BeBoardApi;
    /** The tiles' host; provided to this subtree. Without one the host above (the surface) still applies. */
    host?: BeHost | null;
    onMeasure: (w: number, h: number) => void;
    onVisible: (pages: string[]) => void;
    onScroll: () => void;
    onBackgroundDown: () => void;
    onArrange: () => void;
  } = $props();

  // The host is provided once for this subtree (the surface keeps its own provider for the fixed rail).
  // svelte-ignore state_referenced_locally
  if (host) setBeHost(host);

  const editMode = $derived(boardState.editMode);

  let boardRef = $state<ReturnType<typeof BeBoard> | null>(null);
  // Hand the mounted board's functions to the caller's bridge. The board's own effects and the arrange
  // session already tolerate calls before it mounts (every method was an optional `boardRef?.` call). The
  // cleanup puts the bridge back to inert, so after an unmount no closure keeps the destroyed board alive and
  // `clientHeight()` reads null instead of a stale instance.
  $effect(() => {
    const b = boardRef;
    if (!b) return;
    api.scrollToPage = (page, smooth) => b.scrollToPage(page, smooth);
    api.scrollToItem = (page, id, smooth) => b.scrollToItem(page, id, smooth);
    api.autoScroll = (px, py, toward) => b.autoScroll(px, py, toward);
    api.holdPage = (page) => b.holdPage(page);
    api.focusBoard = () => b.focusBoard();
    api.revealItem = (id) => b.revealItem(id);
    api.clientHeight = () => b.clientHeight();
    api.resetEdgeDwell = () => b.resetEdgeDwell();
    return () => Object.assign(api, createBeBoardApi());
  });
</script>

<BeBoard
  bind:this={boardRef}
  {pages}
  {layouts}
  {nav}
  {phone}
  {endPad}
  {anchorWidth}
  {preserveStripOffset}
  {editMode}
  {highlight}
  {active}
  {flashPage}
  {catalog}
  {placeholders}
  {ghost}
  {dragging}
  {canArrange}
  {onMeasure}
  {onVisible}
  {onScroll}
  {onBackgroundDown}
  {onArrange}
/>
