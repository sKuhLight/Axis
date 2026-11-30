// The Block Editor's board geometry, shared (M11 B1): the drawn pages (dividers, and controls whose key the
// catalog lists right now), the fixed area, the one-cell-size layout for every page and for the area, the
// fixed area's column maximum, a change signature and the cell the board would have in a non-arranging look.
// Extracted verbatim from BeSurface so the Quick Controls panel can build the very same geometry instead of
// a second `$derived.by`; pure (boardLayout.test.ts).
import { FIXED_MAX_COLS, isDivider, pageItems, type BeBoard, type BeItem } from './boardModel';
import type { BoardPage } from './boardView';
import { sharedCell } from './boardView';
import { fixedColumnMax, layoutEditor, type FixedLayout } from './fixedLayout';
import type { BeCtl } from './catalog';
import type { PageLayout } from './boardGeometry';
import type { BeDensity, BeNav } from './boardGeometry';

export interface EditorBoardLayoutInput {
  /** The board being shown, or null before the first load. */
  board: BeBoard | null;
  /** The catalog entries drawn right now; a control whose key is not here is kept but not drawn. */
  catalog: ReadonlyMap<string, BeCtl>;
  /** Measured board sizes (the editor's body and the pages + fixed area region). */
  metrics: { bodyW: number; bodyH: number; mainW: number };
  nav: BeNav;
  density: BeDensity;
  /** The phone layout (pages re-wrapped, no snapping). */
  phone: boolean;
  /** A workbench dock corner needs its clearance (a band on a narrow editor). */
  clearCorner: boolean;
  /** The workbench gutter beside a column. */
  dockGutter: boolean;
  editMode: boolean;
  /** Arrange froze the cell at this size (null/absent: the fitted one). */
  frozenCell?: number | null;
  /** Arrange keeps the fixed area in the form it had at the start (its place). */
  arrangePlace?: FixedLayout['place'];
  /** Rows / columns of the reference scale (default: a standard page's 4 rows and MAXC columns). The
   *  source board passes its tallest page's rows so every page shares one cell size. */
  referenceRows?: number;
  referenceCols?: number;
}

export interface EditorBoardLayout {
  /** Pages and the items drawn on each (dividers always; controls the catalog lists). */
  pages: BoardPage[];
  /** The fixed area's drawn items. */
  fixedItems: BeItem[];
  /** The area to lay out (an emptied area shows only while arranging), or null without one. */
  fixedArea: { cols: number; items: BeItem[] } | null;
  layouts: Record<string, PageLayout>;
  /** The fixed area's layout, or null without one. */
  fixed: FixedLayout | null;
  /** Widest allowed width of a column-placed area at this editor width. */
  fixedMaxCols: number;
  /** Change signature: navigation, density, every page's cell and size, the area's form. */
  sig: string;
  /** The cell size a non-arranging look would have right now (the cell Arrange freezes). */
  liveCell(): number | null;
}

/** Build the board geometry from the board, the catalog and the measured sizes. Pure and cheap enough to
 *  call from a `$derived`; `liveCell` is a function because it is only read on the arrange transitions. */
export function buildEditorBoardLayout(input: EditorBoardLayoutInput): EditorBoardLayout {
  const { board, catalog, metrics } = input;
  const drawn = (it: BeItem): boolean => isDivider(it) || catalog.has(it.key);
  const pages: BoardPage[] = board
    ? board.pageOrder.map((page) => ({ page, items: pageItems(board, page).filter(drawn) }))
    : [];
  const fixedItems = (board?.fixed?.items ?? []).filter(drawn);
  const fixedArea = board?.fixed && (input.editMode || fixedItems.length) ? { cols: board.fixed.cols, items: fixedItems } : null;
  const base = {
    bodyW: metrics.bodyW,
    bodyH: metrics.bodyH,
    mainW: metrics.mainW,
    nav: input.nav,
    density: input.density,
    phone: input.phone,
    clearCorner: input.clearCorner,
    dockGutter: input.dockGutter,
    ...(input.referenceRows != null ? { referenceRows: input.referenceRows } : {}),
    ...(input.referenceCols != null ? { referenceCols: input.referenceCols } : {})
  };
  const laidOut = layoutEditor(pages, fixedArea, {
    ...base,
    ...(input.arrangePlace ? { arrangePlace: input.arrangePlace } : {}),
    editMode: input.editMode,
    ...(input.frozenCell != null ? { frozenCell: input.frozenCell } : {})
  });
  const fixedMaxCols = laidOut.fixed?.place === 'column'
    ? fixedColumnMax(metrics.mainW, laidOut.fixed.c, laidOut.fixed.g, input.nav, input.dockGutter)
    : FIXED_MAX_COLS;
  const liveCell = (): number | null => sharedCell(layoutEditor(pages, fixedItems.length ? fixedArea : null, { ...base, editMode: false }).layouts);
  const sig =
    input.nav +
    '|' +
    input.density +
    '|' +
    pages.map((p) => (laidOut.layouts[p.page] ? `${laidOut.layouts[p.page]!.c}:${laidOut.layouts[p.page]!.W}:${laidOut.layouts[p.page]!.H}` : '')).join(',') +
    (laidOut.fixed ? `|${laidOut.fixed.place}:${laidOut.fixed.c}:${laidOut.fixed.W}:${laidOut.fixed.H}` : '');
  return { pages, fixedItems, fixedArea, layouts: laidOut.layouts, fixed: laidOut.fixed, fixedMaxCols, sig, liveCell };
}

/**
 * The Quick Controls panel's single page (M11 B2): a fixed cell size (the panel's own row height), the columns the
 * measured dock allows, and rows from the content (one spare row while arranging, so a control can be dropped
 * below the last one). No reflow, no phone wrap: the panel is its own board.
 */
export function buildPanelPageLayout(input: {
  cell: number;
  gap: number;
  cols: number;
  items: readonly BeItem[];
  editMode: boolean;
  /** While arranging: at least this many rows, so the panel is a full drop surface (a drag below the
   *  content still lands on the grid, exactly like the block editor's board). */
  minRows?: number;
}): PageLayout {
  const c = Math.max(1, Math.round(input.cell));
  const g = Math.max(0, Math.round(input.gap));
  const cols = Math.max(2, Math.min(24, Math.round(input.cols) || 2));
  const content = input.items.reduce((n, it) => Math.max(n, it.y + Math.max(1, it.h)), 0);
  const rows = Math.max(1, input.editMode ? Math.max(content + 2, input.minRows ?? 0) : content);
  const W = cols * (c + g) - g;
  const H = rows * (c + g) - g;
  return { c, g, cols, rows, W, H, reflow: false, overflowX: false, overflowY: false };
}
