// The board instance's scroll / hold surface that the BeArrange session (and the surface's own navigation)
// calls into: "scroll to this page", "hold the page across an edit", "auto-scroll near an edge", "reveal an
// item". ParamBoard fills the object it is given with the mounted board's functions, so a caller never holds
// the component instance itself. Before the board mounts (and in a host without one) every call is a no-op,
// exactly like the previous optional `boardRef?.` calls. Pure, no Svelte, no DOM (beBoardApi.test.ts).

export interface BeBoardApi {
  /** Bring a page to the start of the board. */
  scrollToPage(page: string, smooth: boolean): void;
  /** Bring an item of a page into view (a "Find a control…" jump). */
  scrollToItem(page: string, id: string, smooth: boolean): void;
  /** Scroll while an arrange drag nears an edge; `toward` is the side the fixed area is on. */
  autoScroll(px: number, py: number, toward: 'right' | 'bottom' | null): void;
  /** Keep a page where it is on screen across the change that follows (an arrange edit). */
  holdPage(page: string): void;
  /** Arrange: the board takes the keyboard focus (arrows / Delete reach the selection). */
  focusBoard(): void;
  /** Scroll an item into view inside the board (only as far as needed). */
  revealItem(id: string): void;
  /** The board's height right now (layout px), null before it mounts. */
  clientHeight(): number | null;
  /** Forget the edge dwell of an auto-scroll. */
  resetEdgeDwell(): void;
}

/** A board api with no board behind it: every call does nothing, `clientHeight` is null. */
export function createBeBoardApi(): BeBoardApi {
  return {
    scrollToPage: () => {},
    scrollToItem: () => {},
    autoScroll: () => {},
    holdPage: () => {},
    focusBoard: () => {},
    revealItem: () => {},
    clientHeight: () => null,
    resetEdgeDwell: () => {}
  };
}
