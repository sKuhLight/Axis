// LEGACY: frozen; used for previous-seed recognition, degraded pages and old servers. Do not extend.
// Device-layout placement: one page of the server's device layout (rows of controls, each with optional
// placement data) → board items in cell units, so the default board looks like the device editor's page.
//
// Placement data per control (`LayoutPlacement`): `positionExact` = the control's top-left corner in the
// device editor's page, as a pixel string "x,y"; `col` = its zero-based column (one knob slot) within its
// row; `offsetX` / `offsetY` = a pixel nudge from that slot. Many pages carry none of it, many carry `col`
// only, some position (nearly) every control exactly, and some mix a few exact controls into `col` rows.
//
// How a page is laid out:
//   1. Positioned page — at least two exact controls, and at least half of the page's controls are exact.
//      Only the exact controls of the first exact control's section are positioned; everything else (the
//      page's controls without a position, the exact ones of later sections, alternates) flows below,
//      row by row (3.).
//      The page's own template (`template` = the served PageLayout grid, M4b) is authoritative where it
//      exists: its `dx` is the column pitch, `x` the grid origin (a control left of it opens a leading
//      gutter of at most two slots, F-13) and a `col` control is an anchor on its row's line (F-01). The
//      vertical pitch stays the page's measured one where it exists — the template's `dy` is the knob-row
//      pitch, while device pages pack sub-rows more finely (Cab > Align, Amp > Speaker).
//      The pixel slot is measured per axis from the distances between neighbouring exact controls: the
//      smallest distance that recurs (a cluster of ≥ 2 values within 12 %), so one odd distance can't set
//      the scale; distances under 30 px never count (overlapping alternates, decorations). Horizontally
//      knobs first — unless the knobs only sit on every k-th slot (k ≥ 2) of the other controls, then the
//      finer all-controls slot (when it is at least 60 px) — then any standard-size control; vertically
//      any standard-size control in the same column, ignoring distances under 0.6 slot (thin selectors
//      stacked tightly). Without a recurring distance: the layout-wide slot (only when ≥ 3 distances from
//      ≥ 2 pages back it), then (horizontally) the median knob distance, then a typical device-editor
//      slot; vertically the layout-wide slot scaled to the page, else the typical proportion
//      (`verticalSlot`). One slot = 2 cells (a knob is 2×2). Every control is anchored at its top-left
//      corner (that is what the data gives: section titles sit above, separators left of the controls
//      they belong to).
//      Controls whose anchors lie (nearly) on an earlier one — within half a slot and 30 px — are
//      alternates (the device shows one or the other): the first keeps the spot, the rest flow with the
//      remainder. A page wider than 24 cells wraps by slot: each band of vertically overlapping controls
//      is cut at the last slot boundary that fits and the rest continues on a line below (everything under
//      it moves down), so the reading order holds. Standard-size controls (≤ one slot) take their anchors
//      in reading order (a blocked one goes to the nearest free spot); larger views (fader, slider, EQ
//      graph, meter, waveform) follow with a running cursor per anchor line (at their anchor or right of
//      the previous one there, else on the next lines), each first giving up height, then width (down to
//      the view's minimum).
//      Titles become `hdiv` dividers on the line above the controls they head — only when they sit above
//      those controls (a row header left of its control, or a title with nothing under it, is a gap) —
//      as wide as the run of controls under them; with no free line there a line is inserted, never
//      right under another divider line (no stacked titles). Text longer than 24 characters is a note,
//      not a title. Separators become a `vdiv` in a free column between the controls on both sides, all
//      of a device line or none.
//      Safety net — the page is laid out by rows instead (2.) when it has no standard-size control to
//      measure, when more than 15 % of its standard-size controls cannot take their anchor, or when the
//      reading order of any device line is broken (a later control of the line placed before an
//      earlier one).
//   2. Otherwise the rows flow top to bottom: controls left to right, a control with `col` starts at
//      column `col × 2`, a gap (spacer, separator, unknown parameter, duplicate) advances one knob slot,
//      a row wider than 24 cells wraps onto another line of the same row, an `offsetX` / `offsetY` nudge
//      (at most one slot) moves a control by half-knob steps when the nudged spot is free. Exact controls
//      without a column on such a page go at the end of their own row (wrapping under it). A title in a
//      row takes a line of its own above that row's controls, starting at the control it precedes.
//   3. Rows that flow (2., and the remainder of a positioned page): a change of `row.section` (e.g.
//      parameters → mixer) starts with a horizontal divider labelled with the section name, as wide as
//      the page's controls. On a positioned page gaps before the first flowing control of a row don't
//      count (the positioned controls of that row left them).
//   4. Controls that are not on the page (the header's, and those the fixed area holds — `skip`) leave no
//      slot: no gap for them, nor for a gap left of the first control of their row. A title keeps heading what
//      is left of its group (nothing left: no title).
//   5. Page-level controls (`pageControls`: placed on the page itself, outside its rows) are one more row
//      after the parameter rows, before the mixer: positioned with the page when it is positioned, else in
//      row flow there. Entries without a param are not used.
// Options let a page drop height (`fitLayoutPage`, the height budget of the default board): titles only
// on a line that is free anyway (no inserted title lines), a section divider only in a free row (else
// just the new line), positions off (rows).
//
// Deterministic: same input → same items (stable sorts, ids from the page index and key), and the
// result is already normal (no overlaps, sizes within limits), so `normalizeBoard` leaves it unchanged.
// Pure (layoutPlacement.test.ts).

import { isForeignControl, resolveControl, type LayoutOwner } from '../deviceLayoutBoard';
import type { LayoutControl, LayoutPage, LayoutPageGrid, LayoutRow } from '../types';
import {
  bbox,
  isBlockLevelKey,
  findNear,
  fits,
  isBeView,
  isControl,
  isDivider,
  MAX_ROWS,
  MAXC,
  type BeControl,
  type BeDivider,
  type BeItem,
  type BeRect,
  type BeView
} from './boardModel';
import { SLOT } from './boardMetrics';
import { legacySpec } from './legacyMinimums';
import type { BeCtl } from './catalog';
import { namedAfterOther } from './headerControls';

export interface PxPoint {
  x: number;
  y: number;
}
export interface PitchPx {
  x: number;
  y: number;
}

export { SLOT } from './boardMetrics';
/** A typical device-editor knob slot in pixels (a knob line is about 1.2 slots tall); used only where a
 *  layout has nothing to measure. */
export const DEFAULT_PITCH_PX: PitchPx = { x: 88, y: 106 };
/** Neighbour distances under this many pixels never count (overlapping alternates, decorations). */
export const MIN_DIST_PX = 30;
/** A positioned page is laid out by rows instead when more than this share of its standard-size
 *  controls cannot take their anchor. */
export const MAX_DISPLACED = 0.15;
/** Two exact controls are on one line when their tops differ by at most this many pixels (pitch). */
const LINE_TOL_PX = 24;
/** Two exact controls are on one device line when their tops differ by at most this many pixels
 *  (reading order, row headers, title lines). */
const DEVICE_LINE_PX = 12;
/** Distances within this fraction of a cluster's smallest value belong to the cluster. */
const CLUSTER_TOL = 0.12;
/** Two exact controls are in one column when their left edges differ by at most this share of a slot. */
const COLUMN_TOL = 0.4;
/** Vertical distances under this share of the horizontal slot don't count (tightly stacked thin controls). */
const MIN_Y_SHARE = 0.6;
/** A sane upper bound for `col` (wide rows wrap anyway). */
const MAX_COL = 63;

/** Cells a gap in a layout row advances: one knob slot. */
export const GAP_CELLS = SLOT;

// ── parsing ──────────────────────────────────────────────────────────────────────────────────────

const POS_RE = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/;

/** Parse an exact position `"x,y"` (pixels, whitespace allowed). Anything else — a boolean, a number, a
 *  third value, text — is no position. */
export function parsePositionExact(v: unknown): PxPoint | null {
  if (typeof v !== 'string') return null;
  const m = POS_RE.exec(v);
  if (!m) return null;
  const x = Number(m[1]);
  const y = Number(m[2]);
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

const finite = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export interface ParsedPlacement {
  exact: PxPoint | null;
  col: number | null;
  /** Pixel nudges (0 when absent). */
  dx: number;
  dy: number;
}

/** A control's placement data, read defensively (the server passes it through unchanged). */
export function readPlacement(ctl: Pick<LayoutControl, 'placement'>): ParsedPlacement {
  const p: unknown = ctl.placement;
  const o = p && typeof p === 'object' ? (p as Record<string, unknown>) : {};
  const col = finite(o.col);
  return {
    exact: parsePositionExact(o.positionExact),
    col: col != null && col >= 0 ? Math.min(MAX_COL, Math.floor(col)) : null,
    dx: finite(o.offsetX) ?? 0,
    dy: finite(o.offsetY) ?? 0
  };
}

// ── entries ──────────────────────────────────────────────────────────────────────────────────────

/** `gone`: a control that is shown elsewhere (the header, the fixed area): it leaves no slot. */
export type EntryKind = 'tile' | 'label' | 'sep' | 'gap' | 'gone';

/** One layout control, resolved against the catalog. */
export interface LayoutEntry extends ParsedPlacement {
  kind: EntryKind;
  /** Source row index on the page. */
  row: number;
  /** The row's section ('' when the layout gives none). */
  section: string;
  /** Layout order on the page (tie-breaker everywhere). */
  index: number;
  /** tile: catalog key and view. */
  key?: string;
  view?: BeView;
  /** label: the title text. */
  text?: string;
  /** The control sits on the page itself (`pageControls`), outside its rows. */
  pageLevel?: boolean;
  /** tile: the control is named after another block (headerControls `namedAfterOther`). */
  other?: boolean;
  /** tile: the control's declared size in CELLS (from the layout's slot `size`, clamped by the view); absent =
   *  the view's own default size. */
  size?: { w: number; h: number };
  /** The position is the page template's column, not a device `positionExact` (M4b): it anchors, but it is not
   *  evidence of a positioned page on its own (Controllers > Tempo/Pitch). */
  fromCol?: true;
}

/**
 * A control's DECLARED size in cells (M4a `size`, in device slots): slots × `SLOT`, clamped to the view's
 * own min/max, and never under 2 cells tall for a graph / meter (a served `h: 1` on a visual would make a
 * one-line plot). Undefined when the control declares nothing — the caller then uses the view default.
 */
export function declaredCells(ctl: Pick<LayoutControl, 'size'>, view: BeView, minH = 0): { w: number; h: number } | undefined {
  const s = ctl.size;
  if (!s || !(s.w >= 1) || !(s.h >= 1)) return undefined;
  const spec = legacySpec(view); // FROZEN pre-WP10 minimums: a legacy board must keep its stored shape
  const w = clamp(Math.round(s.w) * SLOT, spec.minW, Math.min(spec.maxW, MAXC));
  const tallVisual = view === 'graph' || view === 'meter';
  const h = clamp(Math.round(s.h) * SLOT, spec.minH, spec.maxH);
  return { w, h: Math.max(tallVisual ? 2 : 0, minH, h) };
}

/** A control's size in cells: its declared size when it has one, else the view's default. */
export function controlCells(ctl: Pick<LayoutControl, 'size'>, view: BeView, minH = 0): { w: number; h: number } {
  const spec = legacySpec(view);
  return declaredCells(ctl, view, minH) ?? { w: Math.min(spec.w, MAXC), h: Math.max(spec.h, minH) };
}

/** An entry's size in cells: its declared size when it has one, else the view's default. */
export const entryCells = (e: LayoutEntry): { w: number; h: number } =>
  e.size ?? { w: Math.min(legacySpec(e.view!).w, MAXC), h: legacySpec(e.view!).h };

/**
 * Entries with the page template's columns turned into device positions (M4b, F-01): a `col` tile becomes
 * its column on the page grid, on the device line of its layout row (the row's exact controls, else one
 * pitch below the row above). Only such synthesized anchors are marked `fromCol`.
 */
export function templateEntries(entries: readonly LayoutEntry[], tpl: LayoutPageGrid): LayoutEntry[] {
  const rows = new Map<number, LayoutEntry[]>();
  for (const e of entries) rows.set(e.row, [...(rows.get(e.row) ?? []), e]);
  const line = new Map<number, number>();
  let next = tpl.y;
  for (const row of [...rows.keys()].sort((a, b) => a - b)) {
    const exact = rows.get(row)!.filter((e) => e.exact);
    const y = exact.length ? Math.min(...exact.map((e) => e.exact!.y)) : next;
    line.set(row, y + 1); // a pixel below a title line: the controls of the row, not the title itself
    next = y + tpl.dy;
  }
  return entries.map((e) =>
    e.kind === 'tile' && !e.exact && e.col != null
      ? { ...e, exact: { x: tpl.x + e.col * tpl.dx, y: line.get(e.row) ?? tpl.y }, fromCol: true as const }
      : e
  );
}

/** One row of a page as it is laid out: a layout row, or the page-level controls as a row of their own. */
export interface PlacedRow extends LayoutRow {
  pageLevel?: boolean;
}

/** A page's rows, with its page-level controls (those with a param; titles and separators are not used) as a
 *  row of their own after the last row that is not the mixer's, in that row's section. */
export function pageRows(pg: LayoutPage | null | undefined): PlacedRow[] {
  const rows: PlacedRow[] = Array.isArray(pg?.rows) ? pg.rows : [];
  const extra = (Array.isArray(pg?.pageControls) ? pg.pageControls : []).filter(
    (c) => !!c && typeof c === 'object' && (typeof c.paramId === 'number' || c.widget === 'graph' || c.widget === 'meter') && !/^label(sep|bold)|^sectionlabel/i.test(c.rawWidget ?? '')
  );
  if (!extra.length) return rows;
  const mixer = (r: PlacedRow): boolean => /^mixer$/i.test((r?.section ?? '').trim());
  let at = rows.length;
  while (at > 0 && mixer(rows[at - 1]!)) at--;
  const section = rows[at - 1]?.section ?? 'parameters';
  return [...rows.slice(0, at), { section, controls: extra, pageLevel: true }, ...rows.slice(at)];
}

/** A label widget bound to a live parameter of the block (it then stays a control). A control of another
 *  block (`isForeignControl`) is never bound to the open block's param with the same id. */
const boundToParam = (c: LayoutControl, byKey: ReadonlyMap<string, BeCtl>, owner: LayoutOwner): boolean =>
  typeof c.paramId === 'number' && !isForeignControl(c, owner) && (byKey.has(`k${c.paramId}`) || byKey.has(`e${c.paramId}`));
/** Title labels: the section titles, and the bold headings ("CAB 1", "LAYOUT") unless they show a live
 *  parameter of the block. Other label widgets (slider ticks, cab names, menu arrows…) are gaps. Whether
 *  a positioned title really heads controls is decided where it is placed. */
const isTitleLabel = (c: LayoutControl, byKey: ReadonlyMap<string, BeCtl>, owner: LayoutOwner): boolean => {
  const raw = c.rawWidget ?? '';
  return /^sectionlabel/i.test(raw) || (/^labelbold$/i.test(raw) && !boundToParam(c, byKey, owner));
};
const isSeparator = (c: LayoutControl): boolean => /^labelsep[ae]rator/i.test(c.rawWidget ?? '');
const titleText = (s: string): string => s.replace(/\s+/g, ' ').trim();
/** Longer label text is a note, not a title (a divider label is one short line). */
export const MAX_TITLE_CHARS = 24;

/** Keys a page's own rows place (a page-level control of such a key is left out: the row's comes first). Empty
 *  on a page without page-level controls. */
export function rowKeys(rows: readonly PlacedRow[], byKey: ReadonlyMap<string, BeCtl>, owner: LayoutOwner): Set<string> {
  const out = new Set<string>();
  if (!rows.some((r) => r?.pageLevel)) return out;
  for (const row of rows) {
    if (!row || row.pageLevel) continue;
    for (const ctl of Array.isArray(row.controls) ? row.controls : []) {
      const r = ctl && typeof ctl === 'object' ? resolveControl(ctl, byKey, owner) : 'gap';
      if (r !== 'gap') out.add(r.key);
    }
  }
  return out;
}

const NONE: ReadonlySet<string> = new Set();

/** Resolve one page's rows: tiles (a catalog key + view; a key appears once per page, a repeat is a
 *  gap), titles, separators and gaps. `owner` = the open block, for the cross-block guard (a control
 *  of another block is a gap). A control whose key is in `skip` is `gone`; a page-level control that
 *  resolves to nothing (or to a control the page already has) is left out. */
export function pageEntries(
  rows: readonly PlacedRow[] | undefined,
  byKey: ReadonlyMap<string, BeCtl>,
  owner: LayoutOwner = {},
  skip: ReadonlySet<string> = NONE,
  /** A control the open block's current values hide (F-03): it leaves no slot, like `skip`. */
  drop?: (ctl: LayoutControl) => boolean
): LayoutEntry[] {
  const out: LayoutEntry[] = [];
  const seen = new Set<string>();
  const list = Array.isArray(rows) ? rows : [];
  const own = rowKeys(list, byKey, owner);
  list.forEach((row, rowIndex) => {
    const section = typeof row?.section === 'string' ? row.section.trim() : '';
    for (const ctl of Array.isArray(row?.controls) ? row.controls : []) {
      if (!ctl || typeof ctl !== 'object') continue;
      const base: Omit<LayoutEntry, 'kind'> = { ...readPlacement(ctl), row: rowIndex, section, index: out.length, ...(row.pageLevel ? { pageLevel: true } : {}) };
      if (isTitleLabel(ctl, byKey, owner)) {
        const text = titleText(typeof ctl.label === 'string' ? ctl.label : '');
        out.push(text && text.length <= MAX_TITLE_CHARS ? { ...base, kind: 'label', text } : { ...base, kind: 'gap' });
        continue;
      }
      if (isSeparator(ctl)) {
        out.push({ ...base, kind: 'sep' });
        continue;
      }
      if (drop?.(ctl)) {
        // A condition-hidden control is GONE, not a gap: its neighbours close up around it.
        out.push({ ...base, kind: 'gone' });
        continue;
      }
      const r = resolveControl(ctl, byKey, owner);
      const cat = r === 'gap' ? undefined : byKey.get(r.key);
      if (r !== 'gap' && skip.has(r.key)) {
        out.push({ ...base, kind: 'gone' });
        continue;
      }
      if (r === 'gap' || !cat || seen.has(r.key) || (row.pageLevel && own.has(r.key))) {
        if (!row.pageLevel) out.push({ ...base, kind: 'gap' });
        continue;
      }
      seen.add(r.key);
      const view: BeView = isBeView(r.view) && cat.views.includes(r.view) ? r.view : cat.view;
      out.push({ ...base, kind: 'tile', key: r.key, view, size: declaredCells(ctl, view, cat.minH), ...(namedAfterOther(ctl.paramName, owner.family) ? { other: true } : {}) });
    }
  });
  return out;
}

// ── pitch ────────────────────────────────────────────────────────────────────────────────────────

/** Views the size of one knob slot or smaller; they set the grid (larger views are placed after them). */
export const isStandardView = (v: BeView): boolean => legacySpec(v).w <= SLOT && legacySpec(v).h <= SLOT;

/** The horizontal run a device slot has: from its exact x to the next exact control on the same line (to the
 *  page's right edge when there is none), in cells. Never under one knob slot. */
export function slotSpanCells(exactX: number, lineXs: readonly number[], pitchX: number, maxC = MAXC): number {
  const next = lineXs.reduce((m, x) => (x > exactX + 1 && x < m ? x : m), Infinity);
  if (!Number.isFinite(next) || !(pitchX > 0)) return maxC;
  return Math.max(SLOT, Math.min(maxC, Math.floor((next - exactX) / pitchX) * SLOT));
}

/** A large view's SEED width: its default width, narrowed to the run its device slot has
 *  (`slotSpanCells`) and to the room left on the page from `x`, never under the view's own minimum —
 *  a slot narrower than that cannot hold it, and the placer puts it elsewhere instead. Arrange may grow
 *  it afterwards; a stored board keeps whatever size it has. */
export function seedLargeWidth(x: number, w: number, minW: number, slotCells: number, maxC = MAXC): number {
  const page = Math.max(minW, maxC - Math.min(Math.max(0, x), Math.max(0, maxC - minW)));
  return Math.max(minW, Math.min(w, slotCells, page, maxC));
}

/** One device line beside a large view's slot: its left edge (px), its width (cells) and its top (px). */
export interface SlotLine {
  x: number;
  w: number;
  y: number;
}

/** Cells → pixels on the page's horizontal grid. */
const spanPx = (cells: number, pitchX: number): number => (cells / SLOT) * pitchX;

/** The vertical run a device slot has: from its exact y down to the next device line below it, in cells.
 *  Only lines whose x range overlaps the slot's own (`slotX`, `slotW` cells) cap it (WP9): a knob far off to
 *  the right no longer flattens a wide graph. Never under `minH`. */
export function slotSpanHeight(exactY: number, lines: readonly SlotLine[], pitchX: number, pitchY: number, minH: number, slotX: number, slotW: number): number {
  const slotRight = slotX + spanPx(slotW, pitchX);
  const next = lines.reduce((m, line) => {
    const overlaps = line.x < slotRight && line.x + spanPx(line.w, pitchX) > slotX;
    return overlaps && line.y > exactY + 1 && line.y < m ? line.y : m;
  }, Infinity);
  if (!Number.isFinite(next) || !(pitchY > 0)) return Infinity;
  return Math.max(minH, Math.round(((next - exactY) / pitchY) * SLOT));
}

/** The vertical run as versions before WP9 measured it: ANY device line below caps the height, whether or
 *  not it overlaps the slot. Only to recognise an untouched stored Default board (`legacyPreWp9`). */
export function slotSpanHeightAnyLine(exactY: number, lineYs: readonly number[], pitchY: number, minH: number): number {
  const next = lineYs.reduce((m, y) => (y > exactY + 1 && y < m ? y : m), Infinity);
  if (!Number.isFinite(next) || !(pitchY > 0)) return Infinity;
  return Math.max(minH, Math.round(((next - exactY) / pitchY) * SLOT));
}

/** A large view's SEED height (the vertical counterpart of `seedLargeWidth`): its declared/default height,
 *  narrowed to the rows its device slot actually has, so a graph no longer blocks the rows under it (F-12). */
export function seedLargeHeight(h: number, minH: number, slotCells: number): number {
  return Math.max(minH, Math.min(h, slotCells));
}

/** For every point: the distance to its nearest neighbour further along `axis` within `tol` pixels on the
 *  other axis (same line / same column). Distances under `MIN_DIST_PX` don't count. */
export function neighbourDistances(points: readonly PxPoint[], axis: 'x' | 'y', tol: number): number[] {
  const other: 'x' | 'y' = axis === 'x' ? 'y' : 'x';
  const out: number[] = [];
  for (const p of points) {
    let best = Infinity;
    for (const q of points) {
      const d = q[axis] - p[axis];
      if (d >= MIN_DIST_PX && d < best && Math.abs(q[other] - p[other]) <= tol) best = d;
    }
    if (best < Infinity) out.push(best);
  }
  return out;
}

const median = (v: readonly number[]): number => {
  const s = v.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

interface Sample {
  d: number;
  /** Source page (layout-wide measuring). */
  page: number;
}

/** Sorted distances form clusters (each value within 12 % of its cluster's smallest); the first cluster
 *  with at least `minCount` members from at least `minPages` pages wins (its median). */
function recurringCluster(samples: readonly Sample[], minCount: number, minPages: number): number | null {
  const v = samples.filter((s) => Number.isFinite(s.d) && s.d > 0).sort((a, b) => a.d - b.d || a.page - b.page);
  let i = 0;
  while (i < v.length) {
    const start = v[i]!.d;
    let j = i;
    while (j + 1 < v.length && v[j + 1]!.d <= start * (1 + CLUSTER_TOL)) j++;
    const members = v.slice(i, j + 1);
    if (members.length >= minCount && new Set(members.map((s) => s.page)).size >= minPages) return median(members.map((s) => s.d));
    i = j + 1;
  }
  return null;
}

/** The smallest distance that recurs (a cluster of at least two within 12 %, its median), or null. */
export function recurringDistance(distances: readonly number[]): number | null {
  return recurringCluster(
    distances.map((d) => ({ d, page: 0 })),
    2,
    1
  );
}

/** The smallest plausible slot when the knobs give a coarser one: narrower spacing comes from small
 *  square buttons or half-width toggles, never from a knob slot. */
export const MIN_SLOT_PX = 60;

/** The knob slot, unless the knobs only sit on every k-th slot (k ≥ 2) of the other controls: then the
 *  finer all-controls slot (if it is a plausible slot at all). */
export function preferFinerSlot(knob: number | null, std: number | null): number | null {
  if (knob == null) return std;
  if (std == null || std >= knob || std < MIN_SLOT_PX) return knob;
  const k = Math.round(knob / std);
  return k >= 2 && Math.abs(knob / (k * std) - 1) <= CLUSTER_TOL ? std : knob;
}

export interface PitchSample {
  p: PxPoint;
  view: BeView;
}
interface PitchDistances {
  knobX: number[];
  stdX: number[];
}

function horizontalDistances(samples: readonly PitchSample[]): PitchDistances {
  const std = samples.filter((s) => isStandardView(s.view));
  return {
    knobX: neighbourDistances(std.filter((s) => s.view === 'knob').map((s) => s.p), 'x', LINE_TOL_PX),
    stdX: neighbourDistances(std.map((s) => s.p), 'x', LINE_TOL_PX)
  };
}
function verticalDistances(samples: readonly PitchSample[], pitchX: number): number[] {
  const std = samples.filter((s) => isStandardView(s.view)).map((s) => s.p);
  return neighbourDistances(std, 'y', pitchX * COLUMN_TOL).filter((d) => d >= pitchX * MIN_Y_SHARE);
}

export interface MeasuredPitch {
  /** Recurring horizontal slot, or null. */
  x: number | null;
  /** Recurring vertical slot (needs `x`), or null. */
  y: number | null;
  /** Median horizontal neighbour distance between knobs, else between any standard-size controls (a
   *  weaker fallback when nothing recurs), or null. */
  xLoose: number | null;
}

/** Measure one page's pixel slot from its exact controls. */
export function measurePitch(samples: readonly PitchSample[]): MeasuredPitch {
  const d = horizontalDistances(samples);
  const knob = recurringDistance(d.knobX);
  let x = preferFinerSlot(knob, recurringDistance(d.stdX));
  // F-11: a slot under MIN_SLOT_PX is only credible when a knob-backed distance backs it (small square
  // buttons sit that close); otherwise it is no slot at all and the layout pitch is used.
  if (x != null && x < MIN_SLOT_PX && knob == null) x = null;
  const xLoose = plausible(d.knobX.length ? median(d.knobX) : d.stdX.length ? median(d.stdX) : null);
  const y = x != null ? recurringDistance(verticalDistances(samples, x)) : null;
  return { x, y, xLoose };
}

/** The measured fallback: a slot below `MIN_SLOT_PX` is not a plausible device slot (F-11). */
const plausible = (px: number | null | undefined): number | null => (px != null && px >= MIN_SLOT_PX ? px : null);

/** The layout-wide slot: every page's neighbour distances pooled. It only counts when at least three
 *  distances from at least two pages back it (one page's odd spacing — two cab sections side by side —
 *  must not set the slot of every page). Used where a page has nothing to measure itself, and for nudges
 *  on pages laid out by rows. */
export function measureLayoutPitch(pages: readonly (readonly PitchSample[])[]): { x: number | null; y: number | null } {
  const knobX: Sample[] = [];
  const stdX: Sample[] = [];
  pages.forEach((s, page) => {
    const d = horizontalDistances(s);
    for (const v of d.knobX) knobX.push({ d: v, page });
    for (const v of d.stdX) stdX.push({ d: v, page });
  });
  const x = preferFinerSlot(recurringCluster(knobX, 3, 2), recurringCluster(stdX, 3, 2));
  if (x == null) return { x: null, y: null };
  const ys: Sample[] = [];
  pages.forEach((s, page) => {
    for (const v of verticalDistances(s, x)) ys.push({ d: v, page });
  });
  return { x, y: recurringCluster(ys, 3, 2) };
}

/** The vertical slot of a page whose own lines give no recurring distance: the layout-wide vertical slot
 *  scaled to the page's horizontal slot (a page of smaller controls is smaller both ways), else the
 *  typical device-editor proportion. Never the horizontal slot itself — a knob line is taller than wide. */
export function verticalSlot(px: number, lp: { x: number | null; y: number | null } | null | undefined): number {
  if (lp?.x && lp.y) return lp.y * (px / lp.x);
  return px * (DEFAULT_PITCH_PX.y / DEFAULT_PITCH_PX.x);
}

/** Exact tiles of a page as pitch samples. */
export const pitchSamples = (entries: readonly LayoutEntry[]): PitchSample[] =>
  entries.filter((e) => e.kind === 'tile' && e.exact).map((e) => ({ p: e.exact!, view: e.view! }));

// ── page placement ───────────────────────────────────────────────────────────────────────────────

/** Titles: 'insert' — a line of their own where needed; 'free' — only on a line that is free anyway. */
export type TitleMode = 'insert' | 'free';
/** Section changes: 'line' — a divider line; 'gap' — a divider only in a row that is free anyway, else
 *  just the new line. */
export type SectionMode = 'line' | 'gap';

export interface PlacePageOptions {
  /** Index of the page on the board (part of every id). */
  pageIndex: number;
  /** The layout-wide pixel slot, where one could be measured. */
  layoutPitch?: { x: number | null; y: number | null } | null;
  /** The page's OWN template grid (the served `PageLayout`, M4a): its pitch WINS over the measurement, and a
   *  `col` becomes an anchor (`slot = row`-based x). */
  template?: LayoutPageGrid | null;
  titles?: TitleMode;
  sections?: SectionMode;
  /** false: lay the page out by rows even when it has exact positions. */
  positions?: boolean;
  /** Measure a large view's height as versions before WP9 did (any device line below, not only overlapping
   *  ones) — recognition of an untouched stored Default (`legacyPreWp9`). */
  legacySlotSpanHeight?: boolean;
}

export interface PagePlacement {
  items: BeItem[];
  /** The page took the device positions (it passed the safety net). */
  positioned: boolean;
}

/** Deterministic, page-qualified item id (a key may sit on several pages). */
export const itemId = (pageIndex: number, key: string): string => `w${pageIndex}.${key}`;
const dividerId = (pageIndex: number, n: number): string => `w${pageIndex}.div${n}`;

const sizeOf = (view: BeView): { w: number; h: number } => ({ w: Math.min(legacySpec(view).w, MAXC), h: legacySpec(view).h });
const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));

/** "parameters" → "Parameters". */
export const sectionTitle = (s: string): string => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** A page is positioned when at least two of its controls are exact and they are at least half of them.
 *  With the page's template (`PageLayout`) a `col` is a device position too: it counts as an anchor, so a
 *  mixed exact + col page (Delay > EQ) takes the positioned path. The two exact anchors stay required —
 *  a page of columns only has no device line to anchor against (Controllers > Tempo/Pitch). */
export function isPositionedPage(entries: readonly LayoutEntry[], template?: LayoutPageGrid | null): boolean {
  const tiles = entries.filter((e) => e.kind === 'tile');
  const exact = tiles.filter((e) => e.exact && !e.fromCol).length;
  const anchored = template ? tiles.filter((e) => e.exact || e.col != null).length : tiles.filter((e) => e.exact).length;
  return exact >= 2 && anchored >= 2 && anchored * 2 >= tiles.length;
}

/** Lay out one page (positions when the page has them and they pass the safety net, else rows). */
export function layoutPage(entries: readonly LayoutEntry[], opts: PlacePageOptions): PagePlacement {
  if (opts.positions !== false && isPositionedPage(entries, opts.template)) {
    const items = new PagePlacer(entries, opts).positioned();
    if (items) return { items, positioned: true };
  }
  return { items: new PagePlacer(entries, opts).rows(), positioned: false };
}

/** Lay out one page; the items only. */
export function placeLayoutPage(entries: readonly LayoutEntry[], opts: PlacePageOptions): BeItem[] {
  return layoutPage(entries, opts).items;
}

export type PageMode = 'positioned' | 'positioned-compact' | 'positioned-plain' | 'rows' | 'rows-compact' | 'rows-plain' | 'rows-only' | 'compact' | 'recipe';

/** Lay out one page within a height budget (in cells): the first of these that fits — with positions
 *  (titles may insert lines, section dividers on lines of their own), then without inserted title lines,
 *  then also without section-divider lines (a divider only in a free row), then plain rows the same way,
 *  and last `rowsOnly` (the previous rows-only page, which sets the budget and so always fits). */
export function fitLayoutPage(
  entries: readonly LayoutEntry[],
  opts: PlacePageOptions,
  budget: number,
  rowsOnly: () => BeItem[]
): { items: BeItem[]; mode: PageMode } {
  const height = (items: readonly BeItem[]): number => (items.length ? bbox(items).R : 0);
  if (opts.positions !== false && isPositionedPage(entries, opts.template)) {
    const steps: [PageMode, Partial<PlacePageOptions>][] = [
      ['positioned', { titles: 'insert', sections: 'line' }],
      ['positioned-compact', { titles: 'free', sections: 'line' }],
      ['positioned-plain', { titles: 'free', sections: 'gap' }]
    ];
    for (const [mode, o] of steps) {
      const items = new PagePlacer(entries, { ...opts, ...o }).positioned();
      if (!items) break; // the safety net turned the page down: rows
      if (height(items) <= budget) return { items, mode };
    }
  }
  const rowSteps: [PageMode, Partial<PlacePageOptions>][] = [
    ['rows', { titles: 'insert', sections: 'line' }],
    ['rows-compact', { titles: 'free', sections: 'line' }],
    ['rows-plain', { titles: 'free', sections: 'gap' }]
  ];
  for (const [mode, o] of rowSteps) {
    const items = new PagePlacer(entries, { ...opts, ...o }).rows();
    if (height(items) <= budget) return { items, mode };
  }
  return { items: rowsOnly(), mode: 'rows-only' };
}

/** Try placing the mixer beside the parameters and letting tall controls span two source rows.
 *  The caller compares controls and titles before accepting a compact arrangement. */
export function compactLayoutPage(
  entries: readonly LayoutEntry[],
  opts: PlacePageOptions,
  budget: number,
  original: readonly BeItem[]
): BeItem[][] {
  const candidates: BeItem[][] = [];
  const headings = new Set(original.filter((it) => isDivider(it) && it.kind === 'hdiv' && it.label !== 'Mixer').map((it) => it.y));
  const limit = budget + headings.size;
  const within = (items: readonly BeItem[]) => bbox(items).R <= limit;
  const compact = (list: readonly LayoutEntry[]) => {
    const compactOptions: PlacePageOptions = { ...opts, titles: headings.size ? 'insert' : 'free', sections: 'gap' };
    const result = layoutPage(list, compactOptions).items;
    if (within(result) && result.length) return result;

    const spanning = list.filter((e) => e.kind === 'tile' && entryCells(e).h > SLOT);
    if (!spanning.length) return null;
    const spanSet = new Set(spanning);
    const base = layoutPage(list.filter((e) => !spanSet.has(e)), compactOptions).items;
    if (!within(base)) return null;

    for (const e of spanning.sort((a, b) => entryCells(b).w - entryCells(a).w)) {
      const { w, h } = entryCells(e);
      const old = original.find((it): it is BeControl => isControl(it) && it.key === e.key);
      // Keep the source column where possible. Place wider visuals first so a narrow meter can
      // take one of the remaining gaps rather than blocking a full-width visual.
      const preferredX = old?.x ?? bbox(base).C;
      let spot: { x: number; y: number } | undefined;
      let cost = Infinity;
      for (let y = 0; y <= limit - h; y++) {
        for (let x = 0; x <= MAXC - w; x++) {
          const distance = Math.abs(x - preferredX) + Math.abs(y - (old?.y ?? 0)) * MAXC;
          if (distance < cost && fits(base, x, y, w, h)) {
            spot = { x, y };
            cost = distance;
          }
        }
      }
      if (!spot) return null;
      base.push({ id: itemId(opts.pageIndex, e.key!), key: e.key!, view: e.view!, ...spot, w, h, row: old?.row ?? e.row });
    }
    return base;
  };

  const mixerSection = (e: LayoutEntry) => e.section.toLowerCase() === 'mixer';
  if (entries.some((e) => e.kind === 'tile' && mixerSection(e)) && entries.some((e) => e.kind === 'tile' && !mixerSection(e))) {
    const main = compact(entries.filter((e) => !mixerSection(e)));
    const mixer = compact(entries.filter(mixerSection));
    if (main && mixer) {
      const x = bbox(main).C;
      if (x + 1 + bbox(mixer).C <= MAXC) {
        candidates.push([
          ...main,
          { id: dividerId(opts.pageIndex, 1000), kind: 'vdiv', label: 'Mixer', x, y: 0, w: 1, h: Math.max(bbox(main).R, bbox(mixer).R) },
          ...mixer.map((it) => ({ ...it, id: isDivider(it) ? `${it.id}.mixer` : it.id, x: it.x + x + 1 }))
        ]);
      }
    }
  }
  const all = compact(entries);
  if (all) candidates.push(all);

  // Explicit separators can define independent control groups with a different vertical scale.
  // Pack each group into two rows when the measured pixel projection would add visual rows.
  const split = entries.findIndex((e) => e.kind === 'sep');
  if (split > 0 && headings.size === 0) {
    for (let leftWidth = SLOT; leftWidth < MAXC - SLOT; leftWidth += SLOT) {
      const left = compactGroup(entries.slice(0, split), leftWidth, opts.pageIndex);
      if (!left) continue;
      const right = compactGroup(entries.slice(split + 1), MAXC - leftWidth - 1, opts.pageIndex);
      if (!right) continue;
      candidates.push([
        ...left,
        { id: dividerId(opts.pageIndex, 1000), kind: 'vdiv', x: leftWidth, y: 0, w: 1, h: budget },
        ...right.map((it) => ({ ...it, x: it.x + leftWidth + 1 }))
      ]);
      break;
    }
  }
  return candidates;
}

function compactGroup(entries: readonly LayoutEntry[], width: number, pageIndex: number): BeControl[] | null {
  const tiles = entries.filter((e) => e.kind === 'tile');
  if (!tiles.length || entries.some((e) => e.kind === 'label')) return null;
  const items: BeControl[] = [];
  let shortWidth = width;
  for (const e of tiles.filter((e) => entryCells(e).h > SLOT)) {
    const { w, h } = entryCells(e);
    shortWidth -= w;
    if (shortWidth < 0 || h > 2 * SLOT) return null;
    items.push({ id: itemId(pageIndex, e.key!), key: e.key!, view: e.view!, x: shortWidth, y: 0, w, h, row: 0 });
  }
  let x = 0;
  let row = 0;
  for (const e of tiles.filter((e) => entryCells(e).h <= SLOT)) {
    const { w, h } = entryCells(e);
    if (w > shortWidth) return null;
    if (x + w > shortWidth) {
      x = 0;
      if (++row > 1) return null;
    }
    items.push({ id: itemId(pageIndex, e.key!), key: e.key!, view: e.view!, x, y: row * SLOT, w, h, row });
    x += w;
  }
  return items;
}

/** One exact control of a positioned page in cells (before collisions). */
interface Anchor {
  e: LayoutEntry;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Reading order: line, then column, then layout order. */
const readingOrder = <T extends { x: number; y: number; e: LayoutEntry }>(a: T, b: T): number => a.y - b.y || a.x - b.x || a.e.index - b.e.index;

/** Wrap anchors wider than the page by slot: bands of vertically overlapping anchors (top to bottom) are
 *  cut at the last slot boundary no anchor straddles (a hard cut when there is none — the straddlers
 *  move on), each further part continuing one band height lower; everything below moves down. */
export function wrapAnchors<T extends { x: number; y: number; w: number; h: number }>(list: T[], order: (a: T, b: T) => number): void {
  if (!list.length || Math.max(...list.map((a) => a.x + a.w)) <= MAXC) return;
  const bands: { top: number; bottom: number; items: T[] }[] = [];
  for (const a of list.slice().sort(order)) {
    const last = bands[bands.length - 1];
    if (last && a.y < last.bottom) {
      last.items.push(a);
      last.bottom = Math.max(last.bottom, a.y + a.h);
    } else bands.push({ top: a.y, bottom: a.y + a.h, items: [a] });
  }
  let shift = 0;
  for (const band of bands) {
    const H = band.bottom - band.top;
    let rest = band.items;
    let start = Math.min(...rest.map((a) => a.x));
    let part = 0;
    for (;;) {
      const right = Math.max(...rest.map((a) => a.x + a.w));
      const free = (c: number) => rest.every((a) => a.x >= c || a.x + a.w <= c);
      let cut = -1;
      if (right - start > MAXC) {
        for (let c = start + MAXC; c > start && cut < 0; c--) if ((c - start) % SLOT === 0 && free(c)) cut = c;
        for (let c = start + MAXC; c > start && cut < 0; c--) if (free(c)) cut = c;
        if (cut < 0) cut = start + MAXC;
      }
      const head = cut < 0 ? rest : rest.filter((a) => a.x + a.w <= cut);
      for (const a of head) {
        a.x -= start;
        a.y += shift + part * H;
      }
      if (cut < 0 || head.length === rest.length) break;
      rest = rest.filter((a) => a.x + a.w > cut);
      start = Math.min(...rest.map((a) => a.x));
      part++;
    }
    shift += part * H;
  }
}

/**
 * Dividers take no grid space (device layouts and user layouts alike): a divider sits ON the line it heads,
 * so it never pushes a control down or adds a row. Rows that hold dividers only are dropped, every control
 * moves up by the number of dropped rows above it, and each divider moves to the top edge of the next control
 * row (or the page's bottom edge) with zero thickness (`hdiv` h = 0, `vdiv` w = 0). A divider that shared a
 * row with controls stays on that row's top edge. The item order is kept: the phone layout re-wraps in that
 * order, so a title must stay ahead of the controls it heads. Pure.
 */
export function compactDividers(items: readonly BeItem[]): BeItem[] {
  const divs = items.filter(isDivider);
  if (!divs.length) return items as BeItem[];
  const controls = items.filter(isControl);
  const controlRows = new Set(controls.map((c) => c.y));
  const dividerRows = [...new Set(divs.map((d) => d.y))].filter((y) => !controlRows.has(y)).sort((a, b) => a - b);
  const droppedAbove = (y: number): number => dividerRows.filter((r) => r < y).length;
  const bottom = controls.reduce((n, c) => Math.max(n, c.y + c.h), 0);
  const moved = new Map<string, BeItem>();
  for (const it of controls) moved.set(it.id, { ...it, y: it.y - droppedAbove(it.y) });
  for (const d of divs) {
    if (d.kind === 'vdiv') {
      moved.set(d.id, { ...d, y: 0, h: Math.max(1, bottom), w: 0 });
      continue;
    }
    const next = [...controlRows].filter((y) => y >= d.y).sort((a, b) => a - b)[0];
    const y = next != null ? next - droppedAbove(next) : Math.max(0, bottom);
    moved.set(d.id, { ...d, y, h: 0 });
  }
  return items.map((it) => moved.get(it.id) ?? it);
}

/** Places one page. `positioned()` returns null when the safety net turns the page down. */
class PagePlacer {
  private readonly placed: BeItem[] = [];
  private readonly sectionDividers: BeDivider[] = [];
  private divCount = 0;
  private tag = 0;
  private line = 0;
  private readonly flowPitch: PitchPx;
  private readonly titles: TitleMode;
  private readonly sections: SectionMode;

  constructor(
    private readonly entries: readonly LayoutEntry[],
    private readonly opts: PlacePageOptions
  ) {
    const tpl = opts.template ?? null;
    const lp = opts.layoutPitch ?? null;
    // The page's own template pitch wins over the layout-wide measurement (F-01): rows are nudged on the
    // page's grid, not on an inferred one.
    this.flowPitch = tpl
      ? { x: tpl.dx, y: tpl.dy }
      : { x: lp?.x ?? DEFAULT_PITCH_PX.x, y: lp?.y ?? verticalSlot(lp?.x ?? DEFAULT_PITCH_PX.x, lp) };
    this.titles = opts.titles ?? 'insert';
    this.sections = opts.sections ?? 'line';
  }

  // ── shared ──

  private newDivider(kind: BeDivider['kind'], r: BeRect, label?: string): BeDivider {
    const d: BeDivider = { id: dividerId(this.opts.pageIndex, this.divCount++), kind, ...r };
    if (label) d.label = label;
    return d;
  }
  private put(e: LayoutEntry, x: number, y: number, w: number, h: number, row: number): BeControl {
    const c: BeControl = { id: itemId(this.opts.pageIndex, e.key!), key: e.key!, view: e.view!, x, y, w, h, row };
    this.placed.push(c);
    return c;
  }
  /** At (x,y) when free, else at the nearest free spot. */
  private putNear(e: LayoutEntry, x: number, y: number, row: number): BeControl {
    const { w, h } = entryCells(e);
    const sx = clamp(x, 0, MAXC - w);
    const sy = clamp(y, 0, MAX_ROWS - h);
    const at = fits(this.placed, sx, sy, w, h) ? { x: sx, y: sy } : findNear(this.placed, w, h, sx, sy);
    return this.put(e, at.x, at.y, w, h, row);
  }
  private get firstTileSection(): string {
    return this.entries.find((e) => e.kind === 'tile')?.section ?? '';
  }
  /** A page that lost its left-most controls (`gone`) starts at the left edge again. */
  private closeIndent(): void {
    if (!this.entries.some((e) => e.kind === 'gone')) return;
    const moving = this.placed.filter((it) => !(isDivider(it) && this.sectionDividers.includes(it)));
    const dx = Math.min(...moving.map((it) => it.x));
    if (!moving.length || dx <= 0) return;
    for (const it of moving) it.x -= dx;
  }
  /** Section dividers span the controls' width (as far as their line is free). */
  private finish(): BeItem[] {
    this.closeIndent();
    if (this.sectionDividers.length) {
      const C = clamp(bbox(this.placed.filter(isControl)).C, legacySpec('hdiv').minW, MAXC);
      for (const d of this.sectionDividers) {
        const others = this.placed.filter((it) => it !== d);
        let w = C;
        while (w > legacySpec('hdiv').minW && !fits(others, d.x, d.y, w, 1)) w--;
        d.w = w;
      }
    }
    return compactDividers(this.placed);
  }

  // ── rows ──

  /** The whole page by rows. */
  rows(): BeItem[] {
    this.flowRows(new Set(), false, this.firstTileSection);
    return this.finish();
  }

  /** Rows top to bottom, without the entries in `skip`. `positioned`: the remainder of a positioned page. */
  private flowRows(skip: ReadonlySet<LayoutEntry>, positioned: boolean, startSection: string): void {
    let lastSection = startSection;
    const byRow = new Map<number, LayoutEntry[]>();
    for (const e of this.entries) {
      if (skip.has(e)) continue;
      const list = byRow.get(e.row);
      if (list) list.push(e);
      else byRow.set(e.row, [e]);
    }
    for (const rowIndex of [...byRow.keys()].sort((a, b) => a - b)) {
      const row = byRow.get(rowIndex)!;
      if (!row.some((e) => e.kind === 'tile')) continue;
      // the section change first: a row of spilled controls still starts its section
      const section = row[0]!.section;
      if (section !== lastSection) {
        if (section && lastSection && this.placed.some(isControl)) this.sectionBreak(section);
        lastSection = section;
      }
      this.placeRow(row, positioned);
    }
  }

  /** A labelled divider before a new section: on a line of its own ('line'), or in a free row just above
   *  ('gap'; without one the new section only starts a new line). */
  private sectionBreak(section: string): void {
    const label = sectionTitle(section);
    if (this.sections === 'gap') {
      const C = clamp(bbox(this.placed.filter(isControl)).C, legacySpec('hdiv').minW, MAXC);
      if (this.line > 0 && fits(this.placed, 0, this.line - 1, C, 1)) {
        const d = this.newDivider('hdiv', { x: 0, y: this.line - 1, w: C, h: 1 }, label);
        this.placed.push(d);
        this.sectionDividers.push(d);
      }
      return;
    }
    const d = this.newDivider('hdiv', { x: 0, y: this.line, w: MAXC, h: 1 }, label);
    this.placed.push(d);
    this.sectionDividers.push(d);
    this.line += 1;
  }

  /** One row: controls left → right (col / cursor / nudge), wrapping at 24 cells; exact controls without
   *  a column at the end of the row (rows pages); titles on a line of their own above. */
  private placeRow(row: readonly LayoutEntry[], positioned: boolean): void {
    const rowTag = this.tag++;
    // a title starts at the next control placed in the row's flow (else the next control at all)
    const titles: { text: string; colX: number | null; next: LayoutEntry | null; nextAny: LayoutEntry | null }[] = [];
    const plan: { e: LayoutEntry; x: number; dx: number; dy: number }[] = [];
    const spill: LayoutEntry[] = [];
    let cursor = 0;
    const nudge = (px: number, slot: number): number => clamp(Math.round((px / slot) * SLOT), -SLOT, SLOT);
    const someGone = row.some((e) => e.kind === 'gone');
    /** The last title's group lost a control (and has shown none yet). */
    let groupGone = false;
    for (const e of row) {
      if (e.kind === 'gone') {
        groupGone = true;
        continue;
      }
      if (e.kind === 'gap' || e.kind === 'sep') {
        // a positioned page's remainder: the gaps before its first flowing control belonged to the
        // positioned controls of the row; beside controls that are gone, they belonged to those
        if ((positioned || someGone) && !plan.length) continue;
        cursor = (e.col != null ? e.col * SLOT : cursor) + GAP_CELLS;
        continue;
      }
      if (e.kind === 'label') {
        // a title whose whole group is gone heads nothing
        if (groupGone && titles.length && !titles[titles.length - 1]!.nextAny) titles.pop();
        groupGone = false;
        titles.push({ text: e.text!, colX: e.col != null ? e.col * SLOT : null, next: null, nextAny: null });
        continue;
      }
      for (const t of titles) t.nextAny ??= e;
      if (!positioned && e.exact && e.col == null) {
        spill.push(e);
        continue;
      }
      for (const t of titles) t.next ??= e;
      const { w } = entryCells(e);
      const x = e.col != null ? e.col * SLOT : cursor;
      const dx = nudge(e.dx, this.flowPitch.x);
      const dy = nudge(e.dy, this.flowPitch.y);
      plan.push({ e, x, dx, dy });
      cursor = x + dx + w;
    }
    if (groupGone && titles.length && !titles[titles.length - 1]!.nextAny) titles.pop();
    const titleLine = titles.some((t) => t.next ?? t.nextAny) && this.titles === 'insert';
    const top = this.line + (titleLine ? 1 : 0);
    // target spots: wrap at 24 cells (a wrapped line keeps the row's later columns in step)
    let sub = top;
    let shift = 0;
    let subH = 1;
    const targets = plan.map((p) => {
      const { w, h } = entryCells(p.e);
      let x = p.x - shift;
      if (x + p.dx + w > MAXC && x > 0) {
        sub += subH;
        subH = 1;
        shift = p.x;
        x = 0;
      }
      subH = Math.max(subH, h);
      return { p, w, h, x: clamp(x, 0, MAXC - w), y: sub, nx: clamp(x + p.dx, 0, MAXC - w), ny: Math.max(top, sub + p.dy) };
    });
    // every control at its spot first (a nudge only where the nudged spot is free), then the blocked
    // ones at the nearest free spot — so one collision never pushes the rest of the row along
    const got: (BeControl | null)[] = targets.map((t) => {
      if ((t.p.dx || t.p.dy) && fits(this.placed, t.nx, t.ny, t.w, t.h)) return this.put(t.p.e, t.nx, t.ny, t.w, t.h, rowTag);
      return fits(this.placed, t.x, t.y, t.w, t.h) ? this.put(t.p.e, t.x, t.y, t.w, t.h, rowTag) : null;
    });
    targets.forEach((t, i) => {
      if (!got[i]) got[i] = this.putNear(t.p.e, t.x, t.y, rowTag);
    });
    const at = new Map<LayoutEntry, BeControl>();
    got.forEach((c, i) => at.set(targets[i]!.p.e, c!));
    // exact controls without a column: at the end of the row, wrapping under it
    if (spill.length) {
      const last = targets.length ? targets[targets.length - 1]! : null;
      const lineY = last ? last.y : top;
      const onLine = got.filter((c): c is BeControl => !!c && c.y === lineY);
      const startX = Math.max(0, ...onLine.map((c) => c.x + c.w));
      const lineH = Math.max(1, ...onLine.map((c) => c.h));
      this.flowLine(spill, startX, lineY, lineH, rowTag, at);
    }
    if (titles.length) {
      const firstLine = [...at.values()].filter((c) => c.y === top);
      if (titleLine) this.placeRowTitles(titles, at, firstLine, this.line);
      else if (this.line > 0) this.placeRowTitles(titles, at, firstLine, this.line - 1); // only if that line is free
    }
    this.line = Math.max(this.line + 1, bbox(this.placed).R);
  }

  /** Section titles of one row on the line `y`: each starts at the control it precedes (or its col) and
   *  reaches over the run of controls under it, up to the next title. */
  private placeRowTitles(
    titles: { text: string; colX: number | null; next: LayoutEntry | null; nextAny: LayoutEntry | null }[],
    cells: ReadonlyMap<LayoutEntry, BeControl>,
    under: BeControl[],
    y: number
  ): void {
    const at = titles
      .map((t) => {
        const n = t.next ?? t.nextAny;
        return { text: t.text, x: t.colX ?? (n ? cells.get(n)?.x : undefined) ?? null };
      })
      .filter((t): t is { text: string; x: number } => t.x != null)
      .sort((a, b) => a.x - b.x);
    at.forEach((t, i) => {
      const cap = at[i + 1]?.x ?? MAXC;
      const w = titleWidth(t.x, under, cap);
      if (w < legacySpec('hdiv').minW) return;
      const r = { x: clamp(t.x, 0, MAXC - w), y, w, h: 1 };
      if (fits(this.placed, r.x, r.y, r.w, r.h)) this.placed.push(this.newDivider('hdiv', r, t.text));
    });
  }

  /** Flow controls from (x, y) on a line `h0` high (wrapping at 24 cells onto the following lines). */
  private flowLine(list: readonly LayoutEntry[], x0: number, y: number, h0: number, rowTag: number, at: Map<LayoutEntry, BeControl>): void {
    let x = x0;
    let sub = y;
    let subH = h0;
    for (const e of list) {
      const { w } = entryCells(e);
      if (x + w > MAXC) {
        sub += subH;
        subH = 1;
        x = 0;
      }
      const c = this.putNear(e, x, sub, rowTag);
      at.set(e, c);
      if (c.y === sub) {
        x = c.x + c.w;
        subH = Math.max(subH, c.h);
      }
    }
  }

  // ── positions ──

  /** The page with its device positions (see the header), or null when the safety net turns it down. */
  positioned(): BeItem[] | null {
    const lp = this.opts.layoutPitch ?? null;
    const tpl = this.opts.template ?? null;
    const exactTiles = this.entries.filter((e) => e.kind === 'tile' && e.exact);
    if (exactTiles.length < 2) return null;
    const section = exactTiles[0]!.section;
    const cands = exactTiles.filter((e) => e.section === section);
    // The page template names the grid (origin + pitch) and wins over the measurement (F-01); without one
    // the exact controls set it, as before.
    const samples = cands.filter((e) => !e.fromCol);
    const own = measurePitch(pitchSamples(samples));
    // F-01: the page template's horizontal pitch and origin are authoritative (the editor's column grid);
    // vertically the page's own recurring line distance is used first — the template's `dy` is the KNOB
    // row pitch, and pages that pack sub-rows at a finer distance (Cab > Align, Speaker) collide on it.
    const px = tpl?.dx ?? own.x ?? lp?.x ?? own.xLoose ?? DEFAULT_PITCH_PX.x;
    const py = own.y ?? tpl?.dy ?? verticalSlot(px, lp);
    const ox = tpl?.x ?? Math.min(...samples.map((e) => e.exact!.x));

    // alternates: an anchor (nearly) on an earlier one — within half a slot, but never as far as two
    // controls the device shows side by side (square buttons, mini sliders sit 36–40 px apart)
    const near = Math.min(px / 2, MIN_DIST_PX);
    const kept: LayoutEntry[] = [];
    for (const e of cands) {
      if (!kept.some((k) => Math.abs(k.exact!.x - e.exact!.x) < near && Math.abs(k.exact!.y - e.exact!.y) < Math.min(py / 2, MIN_DIST_PX))) kept.push(e);
    }
    const stdCount = kept.filter((e) => isStandardView(e.view!)).length;
    if (kept.length < 2 || !stdCount) return null;

    // The template names the vertical origin too; without one the page's first exact line is it (as before).
    const oy = tpl?.y ?? Math.min(...kept.map((e) => e.exact!.y));

    // anchors in cells on the page's grid, wrapped by slot when wider than the page
    const raw: Anchor[] = kept.map((e) => {
      const view = e.view!;
      const base = entryCells(e);
      const x = Math.round(((e.exact!.x - ox) / px) * SLOT);
      const y = clamp(Math.round(((e.exact!.y - oy) / py) * SLOT), 0, MAX_ROWS - base.h);
      let { w, h } = base;
      if (!isStandardView(view)) {
        // A graph / EQ / meter / waveform is seeded within its stamped slot's own run and the page's width,
        // so a wide visual never has to be pushed left, grow over the controls beside it, or block the rows
        // under it.
        const lineXs = kept.filter((k) => Math.abs(k.exact!.y - e.exact!.y) <= LINE_TOL_PX).map((k) => k.exact!.x);
        const others = kept.filter((k) => k !== e);
        w = seedLargeWidth(Math.max(0, x), w, legacySpec(view).minW, slotSpanCells(e.exact!.x, lineXs, px));
        const lines: SlotLine[] = others.map((k) => ({ x: k.exact!.x, w: entryCells(k).w, y: k.exact!.y }));
        const capped = this.opts.legacySlotSpanHeight
          ? slotSpanHeightAnyLine(e.exact!.y, others.map((k) => k.exact!.y), py, legacySpec(view).minH)
          : slotSpanHeight(e.exact!.y, lines, px, py, legacySpec(view).minH, e.exact!.x, w);
        h = seedLargeHeight(h, legacySpec(view).minH, capped);
      }
      return { e, w, h, x, y: clamp(y, 0, MAX_ROWS - h) };
    });
    // F-13: a page-level control left of the grid origin opens a leading gutter (at most two slots); every
    // anchor moves right by it instead of the control wrapping to a line below.
    const gutter = clamp(-Math.min(0, ...raw.map((a) => a.x)), 0, 2 * SLOT);
    if (gutter) for (const a of raw) a.x += gutter;
    wrapAnchors(raw, readingOrder);
    for (const a of raw) {
      a.x = clamp(a.x, 0, MAXC - a.w);
      a.y = clamp(a.y, 0, MAX_ROWS - a.h);
    }
    const anchors = raw;
    const at = new Map<LayoutEntry, BeControl>();

    // standard-size controls at their anchors (reading order); too many blocked → rows
    const std = anchors.filter((a) => isStandardView(a.e.view!)).sort(readingOrder);
    const blocked = std.filter((a) => {
      if (!fits(this.placed, a.x, a.y, a.w, a.h)) return true;
      at.set(a.e, this.put(a.e, a.x, a.y, a.w, a.h, 0));
      return false;
    });
    if (blocked.length > MAX_DISPLACED * std.length) return null;
    for (const a of blocked) at.set(a.e, this.putNear(a.e, a.x, a.y, 0));

    // larger views: a running cursor per anchor line, height given up before width
    const lineRight = new Map<number, number>();
    for (const a of anchors.filter((a) => !isStandardView(a.e.view!)).sort(readingOrder)) {
      const c = this.putLarge(a, Math.max(a.x, lineRight.get(a.y) ?? 0));
      at.set(a.e, c);
      lineRight.set(a.y, c.x + c.w);
    }

    if (!this.readingOrderKept(kept, at)) return null;

    // titles, then separators (both relative to the placed controls)
    const handled = new Set<LayoutEntry>(cands);
    for (const e of this.entries) if ((e.kind === 'label' || e.kind === 'sep') && e.exact && e.section === section) handled.add(e);
    this.placeTitles(kept, at, section, px, py);
    this.placeSeparators(kept, at, section, py);

    // reading-order line tags (a narrow reflow keeps the device's lines)
    const lineTags = new Map<number, number>();
    for (const y of [...new Set(this.placed.filter(isControl).map((c) => c.y))].sort((a, b) => a - b)) lineTags.set(y, lineTags.size);
    for (const c of this.placed) if (isControl(c)) c.row = lineTags.get(c.y)!;
    this.tag = lineTags.size;
    this.line = bbox(this.placed).R;

    // the remainder: alternates, controls without a position, later sections — by rows below
    const skip = new Set<LayoutEntry>([...handled].filter((e) => e.kind !== 'tile' || kept.includes(e)));
    this.flowRows(skip, true, section);
    return this.finish();
  }

  /** A larger view from (x0, anchor line): rightwards on its line, then the following lines (from its
   *  anchor column, then from the left); at every spot height is given up first, then width. */
  private putLarge(a: Anchor, x0: number): BeControl {
    const spec = legacySpec(a.e.view!);
    const last = Math.max(bbox(this.placed).R, a.y) + 1;
    for (let y = a.y; y <= last; y++) {
      const xs: number[] = [];
      if (y === a.y) for (let x = x0; x + spec.minW <= MAXC; x++) xs.push(x);
      else {
        for (let x = a.x; x + spec.minW <= MAXC; x++) xs.push(x);
        for (let x = 0; x < a.x && x + spec.minW <= MAXC; x++) xs.push(x);
      }
      for (const x of xs) {
        for (let w = Math.min(a.w, MAXC - x); w >= spec.minW; w--) {
          for (let h = a.h; h >= spec.minH; h--) {
            if (fits(this.placed, x, y, w, h)) return this.put(a.e, x, y, w, h, 0);
          }
        }
      }
    }
    return this.putNear(a.e, a.x, last, 0);
  }

  /** Device lines (exact tops within a few pixels) keep their left-to-right order on the board: every
   *  control after the one left of it (a later line, or the same line further right). Block-level
   *  controls (EQ graph, graph displays, meter, waveform, bypass) don't count. */
  private readingOrderKept(kept: readonly LayoutEntry[], at: ReadonlyMap<LayoutEntry, BeControl>): boolean {
    const lines: { y: number; m: LayoutEntry[] }[] = [];
    for (const e of kept.filter((e) => !isBlockLevelKey(e.key!)).sort((a, b) => a.exact!.y - b.exact!.y || a.index - b.index)) {
      const l = lines.find((l) => Math.abs(l.y - e.exact!.y) <= DEVICE_LINE_PX);
      if (l) l.m.push(e);
      else lines.push({ y: e.exact!.y, m: [e] });
    }
    for (const l of lines) {
      const cs = l.m.sort((a, b) => a.exact!.x - b.exact!.x || a.index - b.index).map((e) => at.get(e)!);
      for (let i = 1; i < cs.length; i++) {
        const a = cs[i - 1]!;
        const b = cs[i]!;
        if (b.y < a.y || (b.y === a.y && b.x < a.x)) return false;
      }
    }
    return true;
  }

  /** Titles of the positioned section: a title heads the controls of the nearest device line below it
   *  (within one vertical slot) from its own column up to the next title of its line, and only when the
   *  first of them starts within one slot of it; a label with a control on its own line to its right is
   *  a row header. A title goes on the line above its controls: there when that is free, else (titles
   *  'insert') on a line inserted above them — never right under another divider line. */
  private placeTitles(kept: readonly LayoutEntry[], at: ReadonlyMap<LayoutEntry, BeControl>, section: string, px: number, py: number): void {
    const titles = this.entries.filter((e) => e.kind === 'label' && e.exact && e.section === section).sort((a, b) => a.exact!.y - b.exact!.y || a.exact!.x - b.exact!.x || a.index - b.index);
    for (const t of titles) {
      const tp = t.exact!;
      // a row header: a control on the label's own line, to its right
      if (kept.some((e) => Math.abs(e.exact!.y - tp.y) <= DEVICE_LINE_PX && e.exact!.x > tp.x && e.exact!.x - tp.x <= px * 2)) continue;
      const below = kept.filter((e) => e.exact!.y > tp.y && e.exact!.y - tp.y <= py);
      if (!below.length) continue;
      const lineY = Math.min(...below.map((e) => e.exact!.y));
      const nextX = Math.min(...titles.filter((o) => o !== t && Math.abs(o.exact!.y - tp.y) <= DEVICE_LINE_PX && o.exact!.x > tp.x).map((o) => o.exact!.x));
      // (a control up to half a slot left of a title belongs to that title)
      const headed = below.filter((e) => e.exact!.y - lineY <= DEVICE_LINE_PX && e.exact!.x >= tp.x - px / 2 && e.exact!.x < nextX - px / 2).sort((a, b) => a.exact!.x - b.exact!.x);
      if (!headed.length || headed[0]!.exact!.x - tp.x > px) continue;
      const cells = headed.map((e) => at.get(e)!);
      const top = Math.min(...cells.map((c) => c.y));
      const onTop = cells.filter((c) => c.y === top);
      const x = Math.min(...onTop.map((c) => c.x));
      const w = titleWidth(x, onTop, MAXC);
      if (w < legacySpec('hdiv').minW) continue;
      if (top > 0 && fits(this.placed, x, top - 1, w, 1)) {
        this.placed.push(this.newDivider('hdiv', { x, y: top - 1, w, h: 1 }, t.text));
        continue;
      }
      if (this.titles !== 'insert') continue;
      // no stacked titles: never a title line right under another divider line
      if (top > 0 && this.placed.some((it) => isDivider(it) && it.kind === 'hdiv' && it.y === top - 1)) continue;
      for (const it of this.placed) if (it.y >= top) it.y += 1;
      this.placed.push(this.newDivider('hdiv', { x, y: top, w, h: 1 }, t.text));
    }
  }

  /** Separators of the positioned section: a vertical line in a free column between the controls left
   *  and right of it on its device line (both on one board line), as tall as the controls under them;
   *  heights down to the minimum are tried; all separators of a device line or none. */
  private placeSeparators(kept: readonly LayoutEntry[], at: ReadonlyMap<LayoutEntry, BeControl>, section: string, py: number): void {
    const seps = this.entries.filter((e) => e.kind === 'sep' && e.exact && e.section === section).sort((a, b) => a.exact!.y - b.exact!.y || a.exact!.x - b.exact!.x || a.index - b.index);
    const lines: { y: number; m: LayoutEntry[] }[] = [];
    for (const s of seps) {
      const l = lines.find((l) => Math.abs(l.y - s.exact!.y) <= DEVICE_LINE_PX);
      if (l) l.m.push(s);
      else lines.push({ y: s.exact!.y, m: [s] });
    }
    for (const l of lines) {
      const planned: BeRect[] = [];
      let ok = true;
      for (const s of l.m) {
        const sp = s.exact!;
        const near = kept.filter((e) => Math.abs(e.exact!.y - sp.y) <= py / 2);
        const left = near.filter((e) => e.exact!.x < sp.x).sort((a, b) => b.exact!.x - a.exact!.x)[0];
        const right = near.filter((e) => e.exact!.x > sp.x).sort((a, b) => a.exact!.x - b.exact!.x)[0];
        const L = left && at.get(left);
        const R = right && at.get(right);
        if (!L || !R || L.y !== R.y || R.x <= L.x + L.w) {
          ok = false;
          break;
        }
        const x = L.x + L.w;
        const strip = this.placed.filter((c): c is BeControl => isControl(c) && c.y >= L.y && c.x < R.x + R.w && c.x + c.w > L.x);
        const bottom = Math.max(L.y + Math.max(L.h, R.h), ...strip.map((c) => c.y + c.h));
        const spec = legacySpec('vdiv');
        let r: BeRect | null = null;
        for (let h = clamp(bottom - L.y, spec.minH, spec.maxH); h >= spec.minH && !r; h--) {
          if (fits([...this.placed, ...planned.map((p, i) => ({ ...p, id: `p${i}` }))], x, L.y, 1, h)) r = { x, y: L.y, w: 1, h };
        }
        if (!r) {
          ok = false;
          break;
        }
        planned.push(r);
      }
      if (ok) for (const r of planned) this.placed.push(this.newDivider('vdiv', r));
    }
  }
}

/** Width of a title at x: over the contiguous run of controls starting at x, capped by `cap`. */
function titleWidth(x: number, under: readonly BeRect[], cap: number): number {
  let end = x;
  for (const c of under.slice().sort((a, b) => a.x - b.x)) {
    if (c.x + c.w <= x) continue;
    if (c.x > end) break;
    end = Math.max(end, c.x + c.w);
  }
  if (end === x) end = x + legacySpec('hdiv').w;
  return clamp(Math.min(end, cap) - x, 0, MAXC - Math.min(x, MAXC - legacySpec('hdiv').minW));
}
