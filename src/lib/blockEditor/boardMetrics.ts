// Shared board metrics: the Block Editor's cell grid and the Quick Controls panel must agree on the
// numbers, so a control pinned into a panel sits like the same control on a page, and a divider label can
// never overlap the row below it. Pure constants and two helpers — no imports.
//
// The Block Editor's rendering does not change: its divider band is `dividerBand(gap)` = `max(10, gap)`,
// its divider label is `.be-divlbl` = `700 calc(var(--lf) - 1.5px) / 1`, i.e. `labelFontPx(cell)`. The
// panel derives its own band from both (a label taller than the plain gap needs the extra room).

/** Cells per device slot (one knob slot = 2×2 cells). */
export const SLOT = 2;

/** Widest page, in cells. */
export const MAXC = 24;

/** One control's footprint in cells (Block Editor `BE_SPEC.knob`). */
export const CONTROL_CELLS = { w: 2, h: 2 } as const;

/** The fixed area's width limits, in cells. */
export const FIXED_MIN = 2;
export const FIXED_DEFAULT = 4;
export const FIXED_MAX = 8;

/** The Block Editor's divider band (px) around a grid of this gap (`max(10, gap)`). */
export const dividerBand = (gap: number): number => Math.max(10, gap);

/** The Block Editor's divider-label font (px) for a cell size: `--lf - 1.5px`, `--lf` = label font
 *  (`max(10, min(12, round(cell * 0.28)))`). */
export const labelFontPx = (cell: number): number => Math.max(10, Math.min(12, Math.round(cell * 0.28))) - 1.5;

/** A panel's divider band: the editor's band, widened so the label always clears the control below it.
 *  Inert under the panel's current gap (`max(14, settings.gap)` ≥ the label height + 2 for every allowed
 *  cell); it is the future-proofing for a panel whose gap is tighter than its label. */
export const panelDividerBand = (gap: number, cell: number): number => Math.max(dividerBand(gap), labelFontPx(cell) + 2);

/** Columns a panel of `contentW` px shows: one per (cell + gap) pitch, clamped to the panel's own limits.
 *  The +gap makes the last full cell count (no half cell of horizontal scroll). */
export function panelColumnsForWidth(contentW: number, cell: number, gap: number, min = FIXED_DEFAULT, max = FIXED_MAX): number {
  const pitch = Math.max(1, cell + gap);
  return Math.max(min, Math.min(max, Math.floor((Math.max(0, contentW) + gap) / pitch)));
}

/** Rows a panel of `contentH` px shows below its divider band: fills the height down to one row. */
export function panelRowsForHeight(contentH: number, band: number, cell: number, gap: number): number {
  const pitch = Math.max(1, cell + gap);
  return Math.max(1, Math.floor((Math.max(0, contentH) - Math.max(0, band)) / pitch));
}
