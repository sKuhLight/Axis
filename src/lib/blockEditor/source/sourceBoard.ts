// WP10 Stage 4b: the served source geometry of a block → a Block Editor board (v2), plus the accounting the
// diagnostics and the dev report need.
//
// Every occurrence of a page is classified before anything is drawn (plan §4 `OccurrenceClass`), bound with
// the SAME resolver the legacy board uses (`deviceLayoutBoard.resolveControl`, the header set of
// `headerControls.ts`, the cross-block guard and the live `visibleIf` set), and then placed:
//
//   - a placed occurrence takes its projected cell rect (already edge-snapped / grown, Stage 4a);
//   - the header's controls, hidden ones, spacers and the cells of an unbound control reserve their cells and
//     draw nothing (P5: an unbound ACTIVE control becomes a disabled placeholder tile — Stage 5 renders it);
//   - one EQ tile per page draws the whole EQ (P8): at a stamped slot's cell, or over the union of the band
//     controls it represents. A SYNTHETIC slot names the EQ without a cell, so that tile goes to the extras
//     band and the band controls stay ordinary controls (a GEQ page keeps its faders beside the graph);
//   - synthetic visuals without a source slot and `side-overflow` occurrences go to an EXTRAS band below the
//     canvas (P6); rendered items that still collide go to an OVERFLOW band below it (P9, earlier wins);
//   - labels and separators become the dividers the projection describes.
//
// No More page (P1), no Cab recipe and no EQ-first recipe (P7/P8). The mixer controls the device editor keeps
// in view on almost every page go to the board's FIXED area (F1): a bound key is COMMON when at least half of
// the pages that show a placed mixer control place it in the mixer (count >= ceil(mixerPages / 2)); the header's
// keys never qualify (they are in the header already). Each common key takes its most frequent mixer cell,
// relative to the page's `gx0M` (ties: the first page in source order), and the area is the items' right edge
// (2..8 cells). A page-specific mixer control stays on its page at its source cell — that is the mixer "changing
// a bit" from page to page. A page whose mixer empties loses its divider and reports the width it uses. A page
// whose served geometry is absent / partial is built with the LEGACY per-page placer, for that page only, and
// marked `degraded`.
//
// F5: the block-level level meter the catalog adds (`meter`, telemetry, on no page) is a FIXED item too: a tall
// control in a column of its own at the RIGHT of the other Fixed items (the legacy `fixedSeed.tallAtRight`
// convention), or the whole Fixed area when the block has no mixer column at all (PEQ).
//
// Everything here is pure (no Svelte, no DOM): sourceBoard.test.ts / sourceSweep.test.ts.

import {
  isForeignControl,
  layoutVariantSig,
  resolveControl,
  type LayoutOwner,
} from '../../deviceLayoutBoard';
import { eqViewForKey } from '../eqStyles';
import { headerKeys, headerRole, type HeaderBlockState } from '../headerControls';
import { itemId, layoutPage, pageEntries, pageRows } from '../layoutPlacement';
import {
  BE_SPEC,
  FIXED_MAX_COLS,
  FIXED_MIN_COLS,
  FIXED_PAGE,
  clampSize,
  fixedMinCols,
  type BeBoard,
  type BeControl,
  type BeDivider,
  type BeItem,
  type BeRect,
  type BeView,
} from '../boardModel';
import { MAXC, SLOT } from '../boardMetrics';
import type { BeCtl } from '../catalog';
import type {
  BlockVisual,
  DeviceLayout,
  EditorOccurrenceGeometry,
  EditorRect,
  LayoutControl,
  LayoutPage,
  ParamScope,
} from '../../types';
import { parseOccurrenceGeometry, PROJECTION_VERSION } from './sourceGeometry';
import { projectPage, type ProjectedOccurrence, type ProjectionDiagnostic } from './sourceProjection';

// ── contracts ────────────────────────────────────────────────────────────────────────────────────

/** What an occurrence of the served layout is, in the board's terms (plan §4). */
export type OccurrenceClass =
  | 'placed'
  | 'fixed'
  | 'represented'
  | 'header'
  | 'hidden'
  | 'foreign'
  | 'unbound'
  | 'unresolved-geometry'
  | 'duplicate'
  | 'overflow'
  | 'decoration'
  | 'spacer'
  | 'extras';

/** Why an active control is not a board item but a disabled placeholder (P5). */
export type PlaceholderReason = 'editor-action' | 'unbound' | 'no-param-id' | 'unresolved';

/** A control the board cannot bind, kept as a disabled tile at its source cell (Stage 5 renders it). */
export interface SourcePlaceholder {
  /** The BOARD page's name (made unique when the layout repeats a name). */
  page: string;
  /** The served page name. */
  sourceName?: string;
  rect: BeRect;
  label: string;
  reason: PlaceholderReason;
}

/** One classified occurrence; `src` (px) / `grid` (cells) / `residual` come from the projection. */
export interface SourceOccurrence {
  oid: string;
  /** The BOARD page's name (made unique when the layout repeats a name). */
  page: string;
  /** The served page name. */
  sourceName?: string;
  /** The bound catalog key, when the occurrence resolved to one. */
  key?: string;
  cls: OccurrenceClass;
  reason?: string;
  /** The served pixel rect (`EditorRect`, px). */
  src?: EditorRect;
  /** The FINAL cell rect, after the size clamp. */
  grid?: BeRect;
  residual?: { x: number; y: number };
  /** Report data: the served caption, symbol, widget and cross-block owner. */
  label?: string;
  symbol?: string;
  paramId?: number | null;
  rawWidget?: string;
  owner?: number | null;
  how?: EditorOccurrenceGeometry['how'];
}

/** Where a catalog entry ended up (plan Stage 4b "catalog classes"). */
export type SourceCatalogClass = 'placed' | 'fixed' | 'represented' | 'header' | 'inactive' | 'extra' | 'library' | 'hidden';

export interface SourcePageInfo {
  name: string;
  pageId: string;
  mode: 'source' | 'degraded';
  canvas: { cols: number; rows: number };
  /** The served page name (the board's own name is made unique). */
  sourceName: string;
}

export type SourceDiagnosticKind =
  | ProjectionDiagnostic['kind']
  | 'size-clamp'
  | 'view-substitution'
  | 'duplicate-key'
  | 'placeholder-yielded'
  | 'min-size-blocked'
  | 'degenerate-page'
  | 'degenerate-board'
  | 'active-without-occurrence'
  | 'fixed-overflow';

/** One page / board diagnostic; the projection's own ones are carried through. */
export interface SourceDiagnostic {
  /** The BOARD page's name (made unique when the layout repeats a name). */
  page?: string;
  /** The served page name, when it differs from the board name. */
  sourceName?: string;
  kind: SourceDiagnosticKind;
  oid?: string;
  key?: string;
  label?: string;
  /** `mixer-shift`: the column before / after the clamp; `size-clamp`: the `w×h` before / after. */
  from?: number | string;
  to?: number | string;
}

export interface SourceBoardResult {
  board: BeBoard;
  status: 'source' | 'source-partial' | 'degraded';
  compileKey: string;
  pages: SourcePageInfo[];
  occurrences: SourceOccurrence[];
  catalog: { key: string; cls: SourceCatalogClass }[];
  placeholders: SourcePlaceholder[];
  diagnostics: SourceDiagnostic[];
}

export interface SourceBoardOptions {
  /** Effect id of the open block (the cross-block guard). */
  effectId?: number | null;
  /** The served block state (its params are the header's). */
  blockState?: HeaderBlockState | null;
  /** Controls the open block's live values hide (`visibility.hiddenLayoutControls`). */
  hidden?: ReadonlySet<LayoutControl>;
  /** The served `paramScope`: which ids are inactive for the type / on no page at all. */
  paramScope?: ParamScope | null;
  /** The served visuals (their keys are the synthetic slots' catalog keys). */
  visuals?: readonly BlockVisual[];
  /** Marks a board laid out under a different set of hidden controls (appended to `variantSig`). */
  variantSuffix?: string;
}

// ── compile key ──────────────────────────────────────────────────────────────────────────────────

/** cyrb53 (mirrors boardStoreV2's frozen hash): small, deterministic, pure. */
function cyrb53(str: string, seed = 0): number {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

/** Exactly 8 lowercase hex characters: cyrb53 returns up to 53 bits, so the high bits are folded in rather
 *  than left to overflow `padStart` (which never truncates). */
const hex8 = (n: number): string => (n % 0x100000000).toString(16).padStart(8, '0');
/** A 16-hex-character digest of a compile-key input (two independent cyrb53 seeds). */
const digest16 = (value: string): string => hex8(cyrb53(value)) + hex8(cyrb53(value, 0x9e3779b9));

/** The paramScope's identity: both id lists, deduplicated and sorted, so a re-order never moves the key. */
export function scopeSignature(scope: ParamScope | null | undefined): string {
  if (!scope) return '';
  const ids = (list: readonly number[] | undefined): string => [...new Set(list ?? [])].sort((a, b) => a - b).join(',');
  return `in:${ids(scope.inactive)}|ex:${ids(scope.extra)}`;
}

/** The served visuals' identity: key + kind, sorted. */
export function visualsSignature(visuals: readonly BlockVisual[] | null | undefined): string {
  return (visuals ?? []).map((v) => `${v.key}:${v.kind}`).sort().join(',');
}

/** The EQ band definitions of the served visuals: which param ids each style tile draws (the band controls
 *  the board represents leave the page, so a changed band map is a changed board). */
export function eqBandsSignature(visuals: readonly BlockVisual[] | null | undefined): string {
  return (visuals ?? [])
    .filter((v) => v.kind === 'eq')
    .map((v) => `${v.key}:${(v.bands ?? []).map((b) => `${b.key}=${b.gain ?? ''}/${b.freq ?? ''}/${b.q ?? ''}`).join(',')}`)
    .sort()
    .join(';');
}

/** The live-hidden controls' flat indexes in the served layout (the `visibleIf` signature). */
export function hiddenSignature(layout: DeviceLayout | null | undefined, hidden: ReadonlySet<LayoutControl> | undefined): string {
  if (!hidden?.size) return '';
  const ids: number[] = [];
  let index = 0;
  for (const page of layout?.pages ?? []) {
    for (const ctl of [...(page?.pageControls ?? []), ...(page?.rows ?? []).flatMap((row) => row?.controls ?? [])]) {
      const at = index++;
      if (ctl && hidden.has(ctl)) ids.push(at);
    }
  }
  return ids.join(',');
}

/** The board's compile-key INPUT (T7): source revision, projection version, effect, scope, header, hidden and
 *  the visuals' own definitions (key/kind and the EQ band map). Exported so a test can pin its parts. */
export function compileKeyInput(
  layout: DeviceLayout | null | undefined,
  catalog: readonly BeCtl[],
  opts: SourceBoardOptions = {},
): string {
  const header = [...headerKeys(catalog, { layout, blockState: opts.blockState, effectId: opts.effectId, variantSelector: true })].sort().join(',');
  // F5: the block meter's presence decides a Fixed item, so it is part of the key (the monitor list loads
  // after the first board build; without it the stored board would keep the meter in the library only).
  const meter = catalog.some((c) => c.key === 'meter') ? '1' : '0';
  return [
    layout?.revision ?? '',
    `projection:${PROJECTION_VERSION}`,
    `effect:${opts.effectId ?? ''}`,
    scopeSignature(opts.paramScope),
    header,
    `meter:${meter}`,
    hiddenSignature(layout, opts.hidden),
    visualsSignature(opts.visuals),
    `eq:${eqBandsSignature(opts.visuals)}`,
  ].join('|');
}

/** The board's compile key (T7): 16 hex characters over the compile-key input. */
export function sourceCompileKey(
  layout: DeviceLayout | null | undefined,
  catalog: readonly BeCtl[],
  opts: SourceBoardOptions = {},
): string {
  return digest16(compileKeyInput(layout, catalog, opts));
}

// ── local shapes ─────────────────────────────────────────────────────────────────────────────────

/** One occurrence of a page with its parsed geometry and the projection's record for it. */
interface Unit {
  oid: string;
  ctl: LayoutControl;
  geo: EditorOccurrenceGeometry;
  occ: ProjectedOccurrence | undefined;
}

/** One item of a below-canvas band (P6 / P9): a bound key at its own size. */
interface BandItem {
  name: string;
  key: string;
  view: BeView;
  w: number;
  h: number;
}

/** A placed control whose projected region is the page's mixer (F1): its key, view and final cell rect. */
interface MixerPlacement {
  key: string;
  view: BeView;
  rect: BeRect;
}

/** A synthetic visual of the page that names a served display but has no source cell. */
interface SyntheticSlot {
  oid: string;
  key: string;
  view: BeView;
}

const overlaps = (a: BeRect, b: BeRect): boolean =>
  a.w > 0 && a.h > 0 && b.w > 0 && b.h > 0 &&
  Math.max(a.x, b.x) < Math.min(a.x + a.w, b.x + b.w) &&
  Math.max(a.y, b.y) < Math.min(a.y + a.h, b.y + b.h);

/** True when every cell of `union` belongs to one of `cells` (a solid block, so a tile may replace them). */
function solidUnion(union: BeRect, cells: readonly BeRect[]): boolean {
  if (union.w <= 0 || union.h <= 0) return false;
  for (let y = union.y; y < union.y + union.h; y++) {
    for (let x = union.x; x < union.x + union.w; x++) {
      if (!cells.some((c) => x >= c.x && x < c.x + c.w && y >= c.y && y < c.y + c.h)) return false;
    }
  }
  return true;
}

/** The bounding cell rect of some rects, or null. */
function unionRect(rects: readonly BeRect[]): BeRect | null {
  if (!rects.length) return null;
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  const right = Math.max(...rects.map((r) => r.x + r.w));
  const bottom = Math.max(...rects.map((r) => r.y + r.h));
  return { x, y, w: right - x, h: bottom - y };
}

/** Every control of a page with parseable geometry, in the projection's own order (rows, then page level). */
function collect(page: LayoutPage, pageId: string): Omit<Unit, 'occ'>[] {
  const out: Omit<Unit, 'occ'>[] = [];
  for (const row of page.rows ?? []) {
    if (!row || typeof row !== 'object') continue;
    for (const ctl of row.controls ?? []) {
      if (!ctl || typeof ctl !== 'object') continue;
      const geo = parseOccurrenceGeometry(ctl.geo);
      if (!geo) continue;
      out.push({ ctl, oid: ctl.oid ?? `${pageId}/row.${out.length}`, geo });
    }
  }
  for (const ctl of page.pageControls ?? []) {
    if (!ctl || typeof ctl !== 'object') continue;
    const geo = parseOccurrenceGeometry(ctl.geo);
    if (!geo) continue;
    out.push({ ctl, oid: ctl.oid ?? `${pageId}/pc.${out.length}`, geo });
  }
  return out;
}

/** A caption without its line breaks (the editor wraps long captions). */
const flat = (label: unknown): string => (typeof label === 'string' ? label.replace(/\s+/g, ' ').trim() : '');

/** The pseudo ids the editor uses for its own buttons (`btnRectangle` picks, Zero All): never a param. */
const PSEUDO_ID = 65000;

/** Why an unbound active control is not a board item (P5 placeholder reason). */
function placeholderReason(ctl: LayoutControl): PlaceholderReason {
  if (ctl.unbound) return 'unbound';
  if (ctl.paramId == null) return 'no-param-id';
  if (ctl.paramId >= PSEUDO_ID || /^btn/i.test(ctl.rawWidget ?? '')) return 'editor-action';
  return 'unresolved';
}

/** The band controls one served EQ visual draws (gain / frequency / Q), with the shared-Q exception. */
function eqBandKeys(visual: BlockVisual): Set<string> {
  const qIds = (visual.bands ?? []).flatMap((b) => (b.q != null ? [b.q] : []));
  const sharedQ = new Set(qIds.filter((id, i) => qIds.indexOf(id) !== i));
  const keys = new Set<string>();
  for (const band of visual.bands ?? []) {
    if (band.gain == null && band.freq == null) continue;
    for (const id of [band.gain, band.freq, band.q]) {
      if (id == null || (id === band.q && sharedQ.has(id))) continue;
      keys.add(`k${id}`);
    }
  }
  return keys;
}

/** A cross-block ref's owner, for the report. */
const ownerOf = (ctl: LayoutControl): number | null => {
  const ref = (ctl as { crossBlock?: { effectId?: unknown } }).crossBlock;
  return ref && typeof ref.effectId === 'number' ? ref.effectId : null;
};

/** The board view of an occurrence: the projection's own when the entry offers it (the source footprint
 *  decides fader vs slider), else the resolver's (an EQ slot's style view, a toggle that is really a
 *  select), else the entry's default. Null when the footprint kind draws nothing (`unknown`, labels). */
function pickView(base: BeCtl, resolved: { key: string; view: string } | 'gap', occ: ProjectedOccurrence | undefined): BeView | null {
  if (!occ?.view) return null;
  if (base.views.includes(occ.view)) return occ.view;
  if (resolved !== 'gap' && base.views.includes(resolved.view as BeView)) return resolved.view as BeView;
  return base.views.includes(base.view) ? base.view : null;
}

/** A view's default footprint in cells (a synthetic slot declares no size). */
function defaultSize(view: BeView, minH = 0): { w: number; h: number } {
  const spec = BE_SPEC[view];
  return { w: Math.min(spec.w, MAXC), h: Math.min(spec.maxH, Math.max(spec.h, minH)) };
}

// ── the build ────────────────────────────────────────────────────────────────────────────────────

/** Build the source board of a served layout. Never null: a layout without geometry builds degraded. */
export function buildSourceBoard(
  served: DeviceLayout | null | undefined,
  catalog: readonly BeCtl[],
  opts: SourceBoardOptions = {},
): SourceBoardResult {
  const byKey: ReadonlyMap<string, BeCtl> = new Map(catalog.map((c) => [c.key, c]));
  const owner: LayoutOwner = { effectId: opts.effectId, family: served?.family };
  const header = headerKeys(catalog, { layout: served, blockState: opts.blockState, effectId: opts.effectId, variantSelector: true });
  const eqCtl = catalog.find((c) => c.key === 'eq') ?? null;

  const occurrences: SourceOccurrence[] = [];
  const placeholders: SourcePlaceholder[] = [];
  const diagnostics: SourceDiagnostic[] = [];
  const placedKeys = new Set<string>();
  const representedKeys = new Set<string>();
  const hiddenKeys = new Set<string>();

  // page names key the board, so a layout that repeats a name gets a numeric suffix
  const used = new Set<string>();
  const uniqName = (n: string): string => {
    const base = n || 'Page';
    let name = base;
    for (let i = 2; used.has(name); i++) name = `${base} ${i}`;
    used.add(name);
    return name;
  };

  const boards: Record<string, BeItem[]> = {};
  const pageOrder: string[] = [];
  const pages: SourcePageInfo[] = [];
  /** Every built page, for the board-wide Fixed-area pass after the loop (F1). */
  const builtPages: { name: string; built: PageBuild }[] = [];
  let complete = 0;
  let total = 0;
  /** Pages that draw at least one bound control; zero means nothing bound (the caller falls back). */
  let boundPages = 0;

  (served?.pages ?? []).forEach((page, pageIndex) => {
    if (!page || typeof page !== 'object') return;
    total++;
    const ctx: PageContext = {
      byKey,
      owner,
      header,
      ...(opts.hidden ? { hidden: opts.hidden } : {}),
      eqCtl,
      eqVisuals: eqCtl?.visuals ?? [],
      diagnostics,
      occurrences,
      placeholders,
      hiddenKeys,
      placedKeys,
      representedKeys,
    };
    // Everything a page build records is rewritten to the BOARD's (made-unique) page name afterwards; the
    // served name stays as `sourceName` (a layout may repeat a name, and the report groups by the board page).
    const occStart = occurrences.length;
    const phStart = placeholders.length;
    const diagStart = diagnostics.length;
    const built = buildSourcePage(page, pageIndex, ctx);
    const name = uniqName(built.name.trim() || `Page ${pageOrder.length + 1}`);
    for (let i = occStart; i < occurrences.length; i++) occurrences[i] = { ...occurrences[i]!, page: name, sourceName: built.name };
    for (let i = phStart; i < placeholders.length; i++) placeholders[i] = { ...placeholders[i]!, page: name, sourceName: built.name };
    for (let i = diagStart; i < diagnostics.length; i++) diagnostics[i] = { ...diagnostics[i]!, page: name, sourceName: built.name };
    if (built.projected) complete++;
    const bound = built.items.some((it) => 'key' in it);
    if (bound) boundPages++;
    if (!bound) {
      diagnostics.push({ page: name, sourceName: built.name, kind: 'degenerate-page' });
      return;
    }
    boards[name] = built.items;
    pageOrder.push(name);
    pages.push({ name, pageId: built.pageId, mode: built.projected ? 'source' : 'degraded', canvas: built.canvas, sourceName: built.name });
    builtPages.push({ name, built });
  });

  if (!pageOrder.length) {
    // A board must have a page; an empty one keeps every consumer happy (and normalize's identity).
    boards['Page 1'] = [];
    pageOrder.push('Page 1');
    diagnostics.push({ kind: 'degenerate-board' });
  }

  // ── F1: the common mixer controls → the Fixed area; F5: the block meter's own column at its right ──
  // A key is COMMON when at least half of the pages that show a placed mixer control place it in the mixer; each
  // common key goes to Fixed at its most frequent mixer cell. Applied after every page exists, because the count
  // is board-wide.
  // F5: the block-level meter is TELEMETRY, not a layout control (no served page places it), so it belongs to
  // the Fixed area: a tall item in a column of its own at the RIGHT of the others (the legacy `tallAtRight`
  // convention). Its column is reserved BEFORE the mixer is packed, so an over-wide group drops a mixer key
  // instead of the meter. A block with no mixer column still gets an area holding only the meter.
  const meterCtl = byKey.get('meter') ?? null;
  const blockMeter = meterCtl && !placedKeys.has('meter') ? meterCtl : null;
  const meterCols = blockMeter ? Math.min(BE_SPEC.meter.w, FIXED_MAX_COLS) : 0;
  const mixerPlan = planFixedArea(builtPages, { hiddenKeys, headerKeys: header }, FIXED_MAX_COLS - meterCols);
  const fixedPlan = mixerPlan ? withBlockMeter(mixerPlan, blockMeter) : blockMeter ? meterOnlyPlan(blockMeter, builtPages) : null;
  if (fixedPlan) applyFixedPlan(fixedPlan, builtPages, boards, pages, occurrences, diagnostics);
  if (blockMeter) {
    // The meter has no served occurrence: it is the board's own Fixed item (the reserved Fixed page name keeps
    // it out of every page's table; the report lists it in the Fixed row).
    occurrences.push({ oid: 'block/meter', page: FIXED_PAGE, key: blockMeter.key, cls: 'fixed', reason: 'block-meter', label: blockMeter.label, how: 'none' });
  }

  const board: BeBoard = {
    v: 2,
    pageOrder,
    page: pageOrder[0]!,
    boards,
    ...(fixedPlan ? { fixed: { cols: fixedPlan.cols, items: fixedPlan.items } } : {}),
    variantSig: layoutVariantSig(served) + (opts.variantSuffix ?? ''),
  };
  // A board where nothing bound (the catalog is not ready, every control is foreign) is DEGRADED, never
  // "source": `builtInSeed` must fall back to the full legacy builder instead of showing an empty board.
  const status: SourceBoardResult['status'] =
    complete === 0 || boundPages === 0 ? 'degraded' : complete === total ? 'source' : 'source-partial';
  return {
    board,
    status,
    compileKey: sourceCompileKey(served, catalog, opts),
    pages,
    occurrences,
    catalog: classifyCatalog(catalog, {
      placedKeys,
      fixedKeys: fixedPlan?.keys ?? new Set<string>(),
      representedKeys,
      header,
      hiddenKeys,
      ...(opts.paramScope ? { paramScope: opts.paramScope } : {}),
      diagnostics,
    }),
    placeholders,
    diagnostics,
  };
}

// ── the Fixed area: the mixer controls common to half the pages (F1) ───────────────────────────

/** One mixer cell a page places a key on, relative to that page's mixer origin. */
interface MixerCell {
  view: BeView;
  /** x relative to the page's `gx0M`, y in board rows, and the clamped size. */
  relX: number;
  y: number;
  w: number;
  h: number;
}

/** How often one exact cell is placed, and where it was first seen (the count rule's tie-break). */
interface CellSighting extends MixerCell {
  count: number;
  /** Page index in source order, and the entry's order on that page. */
  page: number;
  order: number;
}

/** One common key's item in the Fixed area, before packing. */
interface FixedPick extends MixerCell {
  key: string;
  /** The sighting's page, then its order: the earlier page's cell wins a collision, and it is the narrowing's
   *  tie-break. */
  rank: number;
}

/** The Fixed area a board-wide pass decided on. */
interface FixedPlan {
  cols: number;
  items: BeControl[];
  /** The keys that moved (they leave every page). */
  keys: ReadonlySet<string>;
  /** Common candidates the area could not hold (they stay on their pages; reported as `fixed-overflow`). */
  dropped: string[];
}

/** Rows the fixed-area collision scan may use (the area's own height is otherwise free). */
const FIXED_SCAN_ROWS = 512;

/** The right edge of a list of fixed items. */
const fixedRight = (items: readonly BeControl[]): number => Math.max(0, ...items.map((it) => it.x + it.w));

/**
 * Pack the picked cells into the fixed area. A pick keeps its own cell (minus `minX` / `minY`, so the leftmost
 * item has x 0 and the topmost y 0); a cell already taken by an EARLIER pick (an earlier page's cell wins) moves
 * to the first free cell scanning down the columns, then right. `budget` is the width the picks may use (the
 * block meter's own columns are reserved before packing, F5).
 */
function packFixedPicks(picks: readonly FixedPick[], minX: number, minY: number, budget = FIXED_MAX_COLS): BeControl[] {
  if (!picks.length) return [];
  const out: BeControl[] = [];
  for (const p of picks) {
    let x = Math.max(0, Math.min(p.relX - minX, budget - p.w));
    let y = Math.max(0, p.y - minY);
    const collides = (atX: number, atY: number): boolean =>
      out.some(
        (o) =>
          Math.max(o.x, atX) < Math.min(o.x + o.w, atX + p.w) &&
          Math.max(o.y, atY) < Math.min(o.y + o.h, atY + p.h),
      );
    if (collides(x, y)) {
      let found = false;
      for (let nx = 0; nx + p.w <= budget && !found; nx++) {
        for (let ny = 0; ny < FIXED_SCAN_ROWS; ny++) {
          if (!collides(nx, ny)) {
            x = nx;
            y = ny;
            found = true;
            break;
          }
        }
      }
    }
    out.push({ id: `f.${p.key}`, key: p.key, view: p.view, x, y, w: p.w, h: p.h });
  }
  return out;
}

/**
 * The board's Fixed area holds the mixer controls that are COMMON to the pages (F1). The pages that count are
 * those with at least one placed mixer control; a bound key is COMMON when at least half of them place it in
 * their mixer (`rect.x >= gx0M`), i.e. `count >= ceil(mixerPages / 2)`. The mixer list holds bound, placed
 * controls only, so a header-owned, cross-block / foreign key or an unbound placeholder never qualifies, and a
 * live-hidden key is excluded as before.
 *
 * Each common key takes its MOST FREQUENT mixer cell, relative to its page's mixer origin (ties: the first page
 * in source order, then the entry's order on it) — that cell's clamped rect is its size. The group is normalised
 * so its leftmost item has x 0 and its topmost y 0. A cell already taken by an item whose page comes EARLIER
 * moves to the first free cell scanning down, then right. A key that is not common stays on its page at its
 * source cell (the mixer "changes a bit" from page to page).
 *
 * The area is the items' right edge (2..8 cells); a group wider than 8 keeps the widest-first subset that fits
 * and leaves the rest on their pages. `budget` narrows that limit: the block meter's own columns are reserved
 * before the mixer is packed (F5), and a mixer key that no longer fits stays on its page (reported as
 * `fixed-overflow`) — the meter itself never drops. The Fixed area sits on the board, so a type / variant change
 * still rebuilds it.
 */
function planFixedArea(
  pages: readonly { name: string; built: PageBuild }[],
  exclude: { hiddenKeys: ReadonlySet<string>; headerKeys: ReadonlySet<string> },
  budget = FIXED_MAX_COLS,
): FixedPlan | null {
  const { hiddenKeys, headerKeys } = exclude;
  const mixerPages = pages.filter((p) => p.built.gx0M != null && p.built.mixer.length > 0);
  if (!mixerPages.length) return null;
  const need = Math.ceil(mixerPages.length / 2);

  // Count each key over the mixer pages, and remember every exact cell it was placed on.
  const counts = new Map<string, number>();
  const cells = new Map<string, Map<string, CellSighting>>();
  mixerPages.forEach((page, pageIndex) => {
    const gx0M = page.built.gx0M!;
    page.built.mixer.forEach((m, order) => {
      // A header key is already in the header and is never a Fixed item.
      if (hiddenKeys.has(m.key) || headerKeys.has(m.key)) return;
      counts.set(m.key, (counts.get(m.key) ?? 0) + 1);
      const relX = m.rect.x - gx0M;
      const cell = `${relX},${m.rect.y},${m.rect.w},${m.rect.h}`;
      let byKey = cells.get(m.key);
      if (!byKey) cells.set(m.key, (byKey = new Map()));
      const seen = byKey.get(cell);
      if (seen) seen.count++;
      else byKey.set(cell, { count: 1, page: pageIndex, order, view: m.view, relX, y: m.rect.y, w: m.rect.w, h: m.rect.h });
    });
  });

  const dropped: string[] = [];
  const picks: FixedPick[] = [];
  for (const [key, count] of counts) {
    if (count < need) continue; // page-specific: it stays on its page
    const byKey = cells.get(key);
    if (!byKey) continue;
    // The most frequent cell; ties go to the first page in source order (then to the entry's order on it).
    let best: CellSighting | null = null;
    for (const sighting of byKey.values()) {
      if (!best || sighting.count > best.count) best = sighting;
      else if (sighting.count === best.count && (sighting.page < best.page || (sighting.page === best.page && sighting.order < best.order))) best = sighting;
    }
    if (!best) continue;
    if (best.w > budget) {
      dropped.push(key); // wider than the fixed area can ever be
      continue;
    }
    picks.push({ key, view: best.view, relX: best.relX, y: best.y, w: best.w, h: best.h, rank: best.page * 10000 + best.order });
  }
  if (!picks.length) return null;
  picks.sort((a, b) => a.rank - b.rank); // the earlier page's cell first: it wins a collision

  const minX = Math.min(...picks.map((p) => p.relX));
  const minY = Math.min(...picks.map((p) => p.y));
  let live = picks;
  let items = packFixedPicks(live, minX, minY, budget);
  if (fixedRight(items) > budget) {
    // The widest-first subset that fits; the rest stay on their pages.
    const widest = [...live].sort((a, b) => b.w - a.w || a.rank - b.rank);
    const kept: FixedPick[] = [];
    for (const pick of widest) {
      const trial = packFixedPicks([...kept, pick].sort((a, b) => a.rank - b.rank), minX, minY, budget);
      if (fixedRight(trial) <= budget) kept.push(pick);
      else dropped.push(pick.key);
    }
    live = kept.sort((a, b) => a.rank - b.rank);
    items = packFixedPicks(live, minX, minY, budget);
  }
  if (!items.length) return null;
  // Clamp to 2..8, and never narrower than the narrowest form of what stays in it (normalizeBoard's rule).
  const minFit = fixedMinCols(items);
  const cols = Math.min(FIXED_MAX_COLS, Math.max(minFit, fixedRight(items)));
  return { cols, items, keys: new Set(items.map((it) => it.key)), dropped };
}

// ── F5: the block-level meter in the Fixed area ─────────────────────────────────────────────────

/** The block meter's Fixed item: its own column at the RIGHT of the other Fixed items (`x`), `y` 0, the meter
 *  view's live width and the area's content height (clamped to the spec, so normalize keeps it). */
function blockMeterItem(ctl: BeCtl, x: number, h: number): BeControl {
  const spec = BE_SPEC.meter;
  return {
    id: `f.${ctl.key}`,
    key: ctl.key,
    view: 'meter',
    x,
    y: 0,
    w: Math.min(spec.w, FIXED_MAX_COLS),
    h: Math.min(spec.maxH, Math.max(spec.minH, h)),
  };
}

/** F5: append the block meter to a mixer Fixed plan — a tall item in a column of its own at the right, as tall
 *  as the area's content (the legacy `tallAtRight` convention). The mixer was packed with the meter's columns
 *  already reserved, so this only grows the width. */
function withBlockMeter(plan: FixedPlan, ctl: BeCtl | null): FixedPlan {
  if (!ctl || plan.keys.has(ctl.key)) return plan;
  const x = plan.cols; // the area's current width: the meter starts where the other items end
  const h = Math.max(0, ...plan.items.map((it) => it.y + it.h));
  const meter = blockMeterItem(ctl, x, h);
  const items = [...plan.items, meter];
  return { cols: Math.min(FIXED_MAX_COLS, Math.max(fixedMinCols(items), x + meter.w)), items, keys: new Set([...plan.keys, ctl.key]), dropped: plan.dropped };
}

/** F5: a block with NO mixer column (PEQ) still gets a Fixed area holding only the meter: the meter's own
 *  width, and its own height or the tallest page's rows when that is smaller. */
function meterOnlyPlan(ctl: BeCtl, pages: readonly { built: PageBuild }[]): FixedPlan {
  const rows = Math.max(0, ...pages.map((p) => p.built.canvas.rows));
  const item = blockMeterItem(ctl, 0, Math.min(BE_SPEC.meter.h, rows || BE_SPEC.meter.h));
  return { cols: Math.min(FIXED_MAX_COLS, Math.max(FIXED_MIN_COLS, item.w)), items: [item], keys: new Set([item.key]), dropped: [] };
}

/** Take the common keys off every page, drop a mixer divider the emptied mixer no longer needs, and report the
 *  page's real width (the pages scale to `max(canvas.cols)`). */
function applyFixedPlan(
  plan: FixedPlan,
  pages: readonly { name: string; built: PageBuild }[],
  boards: Record<string, BeItem[]>,
  infos: SourcePageInfo[],
  occurrences: SourceOccurrence[],
  diagnostics: SourceDiagnostic[],
): void {
  const removed = plan.keys;
  /** The occurrences that really left a page (`page\u0000key`), so a kept page never reports one as fixed. */
  const moved = new Set<string>();
  for (const { name, built } of pages) {
    if (!built.items.some((it) => 'key' in it && removed.has(it.key))) continue;
    const kept = built.items.filter((it) => !('key' in it) || !removed.has(it.key));
    // Never empty a page: a page that would lose its last bound control keeps its items (and so does the area
    // duplicate them; the legacy builder's own rule is the same). No fixture reaches this.
    if (built.items.some((it) => 'key' in it) && !kept.some((it) => 'key' in it)) continue;
    for (const it of built.items) if ('key' in it && removed.has(it.key)) moved.add(`${name}\u0000${it.key}`);
    const mixerLeft = built.mixer.some((m) => !removed.has(m.key));
    built.items = mixerLeft ? kept : kept.filter((it) => !built.mixerDividerIds.includes(it.id));
    built.canvas = {
      cols: Math.min(MAXC, Math.max(1, ...built.items.map((it) => it.x + Math.max(1, it.w)))),
      rows: built.canvas.rows,
    };
    boards[name] = built.items;
    const info = infos.find((p) => p.name === name);
    if (info) info.canvas = built.canvas;
  }
  // F1: the reason names the rule that moved the key — the mixer cell most of the pages share.
  for (let i = 0; i < occurrences.length; i++) {
    const o = occurrences[i]!;
    if (o.cls !== 'placed' || !o.key || !moved.has(`${o.page}\u0000${o.key}`)) continue;
    occurrences[i] = { ...o, cls: 'fixed', reason: 'mixer-common' };
  }
  for (const key of plan.dropped) diagnostics.push({ kind: 'fixed-overflow', key });
}

// ── one page ─────────────────────────────────────────────────────────────────────────────────────

interface PageContext {
  byKey: ReadonlyMap<string, BeCtl>;
  owner: LayoutOwner;
  header: ReadonlySet<string>;
  hidden?: ReadonlySet<LayoutControl>;
  eqCtl: BeCtl | null;
  eqVisuals: readonly BlockVisual[];
  diagnostics: SourceDiagnostic[];
  occurrences: SourceOccurrence[];
  placeholders: SourcePlaceholder[];
  hiddenKeys: Set<string>;
  placedKeys: Set<string>;
  representedKeys: Set<string>;
}

interface PageBuild {
  name: string;
  pageId: string;
  items: BeItem[];
  canvas: { cols: number; rows: number };
  projected: boolean;
  /** The mixer's column origin (projection); null on a page without a mixer. */
  gx0M: number | null;
  /** Placed controls whose projected region is the mixer (F1). */
  mixer: MixerPlacement[];
  /** The ids of the mixer-divider items this page drew (dropped when its mixer empties). */
  mixerDividerIds: string[];
}

/** One page: its items, its canvas and whether the source projection could be used. */
function buildSourcePage(page: LayoutPage, pageIndex: number, ctx: PageContext): PageBuild {
  const name = typeof page.name === 'string' ? page.name : '';
  const pageId = page.id ?? page.layoutName ?? name;
  const projection = projectPage(page);
  if (!projection) {
    const items = degradedItems(page, pageIndex, ctx);
    return { name, pageId, items, canvas: legacyCanvas(page, items), projected: false, gx0M: null, mixer: [], mixerDividerIds: [] };
  }
  for (const d of projection.diagnostics) {
    ctx.diagnostics.push({ page: name, kind: d.kind, ...(d.oid ? { oid: d.oid } : {}), ...(d.from != null ? { from: d.from } : {}), ...(d.to != null ? { to: d.to } : {}) });
  }
  const built = sourceItems(page, pageIndex, projection, ctx);
  return { name, pageId: projection.pageId, ...built, projected: true, gx0M: projection.gx0M };
}

/** The legacy per-page placer, for a page the source projection cannot build (degraded page; no More, no Fixed).
 *  This is a MINIMAL placement only — the frozen `layoutPage` heuristic from the served rows, without the
 *  board-level heuristics (no device anchors, no recipes, no fixed rail). It exists so a `source-partial` board
 *  keeps a usable page instead of an empty tab; a whole board that fails the source gate is built by the FULL
 *  legacy builder (`builtInSeed` falls back, SHOULD 7). */
function degradedItems(page: LayoutPage, pageIndex: number, ctx: PageContext): BeItem[] {
  const rows = pageRows(page);
  const hidden = ctx.hidden;
  const entries = pageEntries(rows, ctx.byKey, ctx.owner, ctx.header, hidden ? (ctl) => hidden.has(ctl) : undefined);
  const items = layoutPage(entries, { pageIndex, template: page.template?.parameters ?? null }).items;
  for (const it of items) {
    if (!('key' in it)) continue;
    ctx.placedKeys.add(it.key);
    ctx.occurrences.push({ oid: `${page.id ?? page.name}/${it.key}`, page: page.name, key: it.key, cls: 'placed', reason: 'degraded-page' });
  }
  return items;
}

/** A degraded page's canvas: its own served grid when it has one, else the placed items' extent. */
function legacyCanvas(page: LayoutPage, items: readonly BeItem[]): { cols: number; rows: number } {
  const grid = (page.geometry as { parameters?: { cols?: number; rows?: number } } | undefined)?.parameters;
  const cols = Math.max(1, ...items.map((it) => it.x + Math.max(1, it.w)));
  const rows = Math.max(1, ...items.map((it) => it.y + Math.max(1, it.h)));
  return { cols: Math.min(MAXC, Math.max(grid?.cols ?? 0, cols)), rows: Math.max(grid?.rows ?? 0, rows) };
}

/** The items of a projected page, plus every classification that page produced. */
function sourceItems(
  page: LayoutPage,
  pageIndex: number,
  projection: NonNullable<ReturnType<typeof projectPage>>,
  ctx: PageContext,
): { items: BeItem[]; canvas: { cols: number; rows: number }; mixer: MixerPlacement[]; mixerDividerIds: string[] } {
  const pageName = typeof page.name === 'string' ? page.name : '';
  const byOid = new Map(projection.occurrences.map((o) => [o.oid, o]));
  const units: Unit[] = collect(page, projection.pageId).map((u) => ({ ...u, occ: byOid.get(u.oid) }));

  const push = (unit: Unit, cls: OccurrenceClass, extra: Partial<SourceOccurrence> = {}): void => {
    ctx.occurrences.push({
      oid: unit.oid,
      page: pageName,
      cls,
      label: flat(unit.ctl.label),
      ...(unit.ctl.paramName ? { symbol: unit.ctl.paramName } : {}),
      paramId: unit.ctl.paramId ?? null,
      ...(unit.ctl.rawWidget ? { rawWidget: unit.ctl.rawWidget } : {}),
      owner: ownerOf(unit.ctl),
      how: unit.geo.how,
      ...(unit.occ?.rect ? { grid: unit.occ.rect } : {}),
      ...(unit.occ?.residual ? { residual: unit.occ.residual } : {}),
      ...(unit.geo.rect ? { src: unit.geo.rect } : {}),
      ...extra,
    });
  };

  const synthetic = syntheticSlots(page, ctx);
  const syntheticEq = synthetic.find((s) => s.key === 'eq');

  const planned: { unit: Unit; rect: BeRect; name: string; divider: BeDivider['kind']; label: string }[] = [];
  const extras: BandItem[] = [];
  /** Cells of header / foreign / spacer / unresolved occurrences: no bound control may take them. */
  const reserved: BeRect[] = [];
  /** Cells of live-hidden controls; reconciled below so an exclusive alternative never blocks its twin. */
  const hiddenRects: BeRect[] = [];
  /** P5 placeholders, kept only when no bound control needs their cells (SHOULD 4). */
  const placeholderCandidates: { unit: Unit; rect: BeRect; label: string; reason: PlaceholderReason }[] = [];
  const seenKeys = new Set<string>();
  /** Band keys an EQ tile of this page draws (gain / frequency / Q). */
  const represented = new Set<string>();
  const candidates: { unit: Unit; key: string; view: BeView; rect: BeRect }[] = [];

  for (const unit of units) {
    const { ctl, geo, occ } = unit;
    if (geo.kind === 'spacer') {
      push(unit, 'spacer');
      if (occ?.rect) reserved.push(occ.rect);
      continue;
    }
    if (ctx.hidden?.has(ctl)) {
      push(unit, 'hidden', { reason: 'hidden' });
      const r = resolveControl(ctl, ctx.byKey, ctx.owner);
      if (r !== 'gap') ctx.hiddenKeys.add(r.key);
      if (occ?.rect) hiddenRects.push(occ.rect);
      continue;
    }
    if (isForeignControl(ctl, ctx.owner)) {
      push(unit, 'foreign', { reason: 'foreign' });
      if (occ?.rect) reserved.push(occ.rect);
      continue;
    }
    const resolved = resolveControl(ctl, ctx.byKey, ctx.owner);
    const base = resolved === 'gap' ? undefined : ctx.byKey.get(resolved.key);
    // The header's controls are on no page: Bypass, Scene Ignore, Bypass Mode and the variant selectors (P3).
    if ((base && ctx.header.has(base.key)) || (!base && headerRole(ctl, ctx.owner.family))) {
      push(unit, 'header', { reason: 'header', ...(base ? { key: base.key } : {}) });
      if (occ?.rect) reserved.push(occ.rect);
      continue;
    }
    if (geo.kind === 'sectionLabel' || geo.kind === 'label' || geo.kind === 'separator') {
      if (occ?.rect) {
        planned.push({ unit, rect: occ.rect, name: `div${planned.length}`, divider: geo.kind === 'separator' ? 'vdiv' : 'hdiv', label: flat(ctl.label) });
      }
      push(unit, 'decoration');
      continue;
    }
    if (!base) {
      const reason = placeholderReason(ctl);
      push(unit, 'unbound', { reason });
      if (occ?.rect) placeholderCandidates.push({ unit, rect: occ.rect, label: flat(ctl.label) || (ctl.paramName ?? ''), reason });
      continue;
    }
    // P6: a control left of the parameter field has no cell at all; it becomes an extras-band item.
    if (occ?.reason === 'side-overflow') {
      const view = pickView(base, resolved, occ);
      if (!view) {
        push(unit, 'unresolved-geometry', { reason: 'unknown-kind', key: base.key });
        continue;
      }
      const size = sourceCells(ctl, view, base.minH);
      push(unit, 'extras', { reason: 'side-overflow', key: base.key });
      if (!extras.some((e) => e.key === base.key)) extras.push({ name: base.key, key: base.key, view, ...size });
      continue;
    }
    if (!occ?.rect || occ.reason === 'unresolved-geometry') {
      push(unit, 'unresolved-geometry', { reason: occ?.reason ?? 'unresolved-geometry', key: base.key });
      if (occ?.rect) reserved.push(occ.rect);
      continue;
    }
    const view = pickView(base, resolved, occ);
    if (!view) {
      push(unit, 'unresolved-geometry', { reason: occ.reason ?? 'unknown-kind', key: base.key });
      reserved.push(occ.rect);
      continue;
    }
    if (occ.view && !base.views.includes(occ.view)) ctx.diagnostics.push({ page: pageName, kind: 'view-substitution', oid: unit.oid, key: base.key });
    if (seenKeys.has(base.key)) {
      // A second occurrence of the same key on the page (the mutually exclusive twin of a `visibleIf` pair
      // when the caller passes no hidden set): the first one owns the cells, so nothing is reserved here.
      push(unit, 'duplicate', { reason: 'duplicate-key', key: base.key });
      ctx.diagnostics.push({ page: pageName, kind: 'duplicate-key', oid: unit.oid, key: base.key });
      continue;
    }
    seenKeys.add(base.key);
    candidates.push({ unit, key: base.key, view, rect: occ.rect });
  }

  // ── Hidden twins (SHOULD 8) ──
  // A hidden control keeps its cells free for anything else; a hidden rect that overlaps a rendered candidate
  // is that candidate's twin (or a cell the projection merged), so it never blocks it. The old exact-equal
  // rule missed a twin whose two rects round one cell apart.
  const hiddenBlocks = hiddenRects.filter((r) => !candidates.some((c) => overlaps(c.rect, r)));
  const reservedAll: BeRect[] = [...reserved, ...hiddenBlocks];

  // ── The EQ tile (P8) and the other synthetic slots (P6) ──
  // The free-cell check runs with the hidden rects already in the reserved set (SHOULD 1/M3).
  const eqPlan = planEqTile(ctx, { candidates, reserved: reservedAll, syntheticEq, represented });
  let eqPlaced: { view: BeView; rect: BeRect } | null = null;
  if (eqPlan?.kind === 'extras') extras.unshift(eqPlan.item);
  if (eqPlan?.kind === 'placed') {
    eqPlaced = { view: eqPlan.view, rect: eqPlan.rect };
    // The tile's cells are taken: a later clamp may not grow into them, a later candidate may not sit on them.
    reserved.push(eqPlan.rect);
    reservedAll.push(eqPlan.rect);
  }
  if (eqPlan?.kind === 'placed' || eqPlan?.kind === 'stamped') {
    // The tile draws the synthetic EQ slot's display too; it is represented, not an extras-band orphan.
    for (const s of synthetic) {
      if (s.key !== 'eq') continue;
      ctx.occurrences.push({ oid: s.oid, page: pageName, key: s.key, cls: 'represented', reason: 'eq-tile' });
      ctx.representedKeys.add(s.key);
    }
  }
  for (const slot of synthetic) {
    if (slot.key === 'eq') continue; // every EQ synthetic slot is handled by planEqTile above
    if (extras.some((e) => e.key === slot.key) || candidates.some((c) => c.key === slot.key)) continue;
    extras.push({ name: slot.key, key: slot.key, view: slot.view, ...defaultSize(slot.view, ctx.byKey.get(slot.key)?.minH) });
  }

  // ── Size clamp, collisions (P9) and the extras band (P6) ──
  const blocked: BeRect[] = [...reserved];
  const accepted: { c: (typeof candidates)[number]; rect: BeRect }[] = [];
  const overflow: BandItem[] = [];
  const controlItems: BeControl[] = [];
  /** A min-size clamp may only grow into free cells (never into a reserved neighbour; SHOULD 4 / Cab B). */
  const freeForClamp = (r: BeRect): boolean =>
    !reservedAll.some((x) => overlaps(x, r)) && !accepted.some((a) => overlaps(a.rect, r));
  for (const c of candidates) {
    if (represented.has(c.key)) {
      push(c.unit, 'represented', { key: c.key, reason: 'eq-tile' });
      ctx.representedKeys.add(c.key);
      continue;
    }
    const rect = clampedRect(
      c.view,
      c.rect,
      freeForClamp,
      (from, to) => ctx.diagnostics.push({ page: pageName, kind: 'size-clamp', oid: c.unit.oid, key: c.key, from, to }),
      (from) => ctx.diagnostics.push({ page: pageName, kind: 'min-size-blocked', oid: c.unit.oid, key: c.key, from }),
    );
    if (blocked.some((r) => overlaps(r, rect))) {
      push(c.unit, 'overflow', { key: c.key, reason: 'collision', grid: rect });
      overflow.push({ name: c.key, key: c.key, view: c.view, w: rect.w, h: rect.h });
      continue;
    }
    blocked.push(rect);
    accepted.push({ c, rect });
    ctx.placedKeys.add(c.key);
    push(c.unit, 'placed', { key: c.key, grid: rect });
  }

  // ── P5 placeholders yield to bound controls (SHOULD 4) ──
  const keptPlaceholders: SourcePlaceholder[] = [];
  for (const ph of placeholderCandidates) {
    const collides =
      accepted.some((a) => overlaps(a.rect, ph.rect)) ||
      (eqPlaced ? overlaps(eqPlaced.rect, ph.rect) : false) ||
      keptPlaceholders.some((k) => overlaps(k.rect, ph.rect));
    if (collides) {
      ctx.diagnostics.push({ page: pageName, kind: 'placeholder-yielded', oid: ph.unit.oid, label: ph.label });
      continue;
    }
    keptPlaceholders.push({ page: pageName, rect: ph.rect, label: ph.label, reason: ph.reason });
  }
  ctx.placeholders.push(...keptPlaceholders);

  // ── The page's own rules: labels, separators and the mixer divider ──
  const dividerItems: BeDivider[] = [];
  const mixerDividerIds: string[] = [];
  for (const p of planned) {
    const id = itemId(pageIndex, p.name);
    if (p.divider === 'hdiv') {
      const x = Math.max(0, p.rect.x);
      // A line near the right edge never runs past the page (SHOULD 2).
      const w = Math.max(1, Math.min(p.rect.w, MAXC - Math.min(x, MAXC - 1)));
      dividerItems.push({ id, kind: 'hdiv', x, y: Math.max(0, p.rect.y), w, h: 0, ...(p.label ? { label: p.label } : {}) });
    } else {
      dividerItems.push({ id, kind: 'vdiv', x: Math.max(0, p.rect.x), y: Math.max(0, p.rect.y), w: 0, h: Math.max(1, p.rect.h) });
    }
  }
  for (const d of projection.dividers) {
    const div: BeDivider = { id: itemId(pageIndex, `mixdiv${dividerItems.length}`), kind: 'vdiv', x: Math.max(0, d.rect.x), y: Math.max(0, d.rect.y), w: 0, h: Math.max(1, d.rect.h) };
    dividerItems.push(div);
    mixerDividerIds.push(div.id);
  }
  /** F1: the placed controls whose projected region is the page's mixer (x at / right of its column origin). */
  const gx0M = projection.gx0M;
  const mixer: MixerPlacement[] =
    gx0M == null ? [] : accepted.filter(({ rect }) => rect.x >= gx0M).map(({ c, rect }) => ({ key: c.key, view: c.view, rect: { ...rect } }));

  // ── The bands below the canvas (SHOULD 1: after the clamp, not from the pre-clamp projection) ──
  const canvasRows = Math.max(
    1,
    projection.canvas.rows,
    ...accepted.map((a) => a.rect.y + Math.max(1, a.rect.h)),
    ...dividerItems.map((d) => d.y + Math.max(1, d.h)),
    ...(eqPlaced ? [eqPlaced.rect.y + eqPlaced.rect.h] : []),
  );
  const used = new Set<string>(accepted.map(({ c }) => c.key));
  if (eqPlaced) used.add('eq');
  const extraItems = bandItems(extras, canvasRows + 1, pageIndex, ctx, used);
  for (const s of synthetic) {
    if (!extras.some((e) => e.key === s.key)) continue;
    ctx.occurrences.push({ oid: s.oid, page: pageName, key: s.key, cls: 'extras', reason: 'synthetic-slot' });
  }
  const bottom = extraItems.length ? Math.max(...extraItems.map((it) => it.y + Math.max(1, it.h))) : canvasRows;
  const overflowItems = bandItems(overflow, bottom + 1, pageIndex, ctx, used);

  if (eqPlaced) {
    controlItems.push({ id: itemId(pageIndex, 'eq'), key: 'eq', view: eqPlaced.view, ...eqPlaced.rect });
    ctx.placedKeys.add('eq');
  }
  for (const { c, rect } of accepted) {
    const row = c.unit.geo.row;
    controlItems.push({ id: itemId(pageIndex, c.key), key: c.key, view: c.view, ...rect, ...(row != null ? { row } : {}) });
  }
  const items: BeItem[] = [...controlItems, ...dividerItems, ...extraItems, ...overflowItems];
  return {
    items,
    canvas: {
      cols: Math.min(MAXC, Math.max(projection.canvas.cols, ...items.map((it) => it.x + Math.max(1, it.w)))),
      rows: Math.max(canvasRows, ...items.map((it) => it.y + Math.max(1, it.h))),
    },
    mixer,
    mixerDividerIds,
  };
}

/** What the EQ tile of a page becomes: a placed tile over the band union, the extras-band tile of a
 *  synthetic slot with no usable union, or the already-stamped candidate's own cell. */
type EqPlan =
  | { kind: 'placed'; view: BeView; rect: BeRect }
  | { kind: 'extras'; item: BandItem }
  | { kind: 'stamped' }
  | null;

/** The EQ tile of one page: at a stamped slot's cell, over the union of its bands, or in the extras band. */
function planEqTile(
  ctx: PageContext,
  page: {
    candidates: { unit: Unit; key: string; view: BeView; rect: BeRect }[];
    reserved: BeRect[];
    syntheticEq: SyntheticSlot | undefined;
    represented: Set<string>;
  },
): EqPlan {
  const eq = ctx.eqCtl;
  if (!eq || !ctx.eqVisuals.length) return null;
  const { candidates, reserved, syntheticEq, represented } = page;
  const stamped = candidates.find((c) => c.key === eq.key);
  let target: BlockVisual | null = null;
  if (stamped) target = ctx.eqVisuals.find((v) => eqStyleView(v) === stamped.view) ?? null;
  else {
    let best = 0;
    for (const visual of ctx.eqVisuals) {
      const keys = eqBandKeys(visual);
      const onPage = candidates.filter((c) => keys.has(c.key)).length;
      // A strict majority of the visual's band controls: exactly half is not an EQ page.
      if (!onPage || onPage * 2 <= keys.size) continue;
      if (onPage > best) {
        best = onPage;
        target = visual;
      }
    }
  }
  const view0 = syntheticEq?.view ?? (target ? eqStyleView(target) : null);
  const view: BeView = view0 && eq.views.includes(view0) ? view0 : eq.view;
  if (!target) {
    // A synthetic slot names the EQ but has no cell and no band controls: the tile belongs to the extras band.
    return syntheticEq ? { kind: 'extras', item: { name: eq.key, key: eq.key, view, ...defaultSize(view, eq.minH) } } : null;
  }
  const keys = eqBandKeys(target);
  const bands = candidates.filter((c) => keys.has(c.key));
  const represent = (): void => {
    for (const b of bands) {
      represented.add(b.key);
      ctx.representedKeys.add(b.key);
    }
  };
  // A stamped slot already holds the tile: the band controls it draws leave the page.
  if (stamped) {
    represent();
    return { kind: 'stamped' };
  }
  // Union in place FIRST (M3): if the band controls form a solid block that nothing else uses, the tile takes
  // that block's own cells. Only when no usable union exists does a synthetic slot fall back to the band.
  const union = bands.length ? unionRect(bands.map((b) => b.rect)) : null;
  const spec = BE_SPEC[eq.view];
  const others = candidates.filter((c) => c.key !== eq.key && !keys.has(c.key));
  const free = !!union && !reserved.some((r) => overlaps(r, union)) && !others.some((c) => overlaps(c.rect, union));
  const solid = !!union && union.w <= MAXC && union.h <= 512 && solidUnion(union, bands.map((b) => b.rect));
  if (union && free && solid && union.w >= spec.minW && union.h >= spec.minH) {
    represent();
    return { kind: 'placed', view, rect: union };
  }
  return syntheticEq ? { kind: 'extras', item: { name: eq.key, key: eq.key, view, ...defaultSize(view, eq.minH) } } : null;
}

/** A control's declared size in cells on the SOURCE path: the LIVE `BE_SPEC` minimums (the legacy placer keeps
 *  the frozen pre-WP10 ones — see legacyMinimums.ts). */
function sourceCells(ctl: Pick<LayoutControl, 'size'>, view: BeView, minH = 0): { w: number; h: number } {
  const spec = BE_SPEC[view];
  const s = ctl.size;
  if (!s || !(s.w >= 1) || !(s.h >= 1)) return { w: Math.min(spec.w, MAXC), h: Math.max(spec.h, minH) };
  const size = clampSize(spec, Math.round(s.w) * SLOT, Math.round(s.h) * SLOT);
  return { w: size.w, h: Math.max(view === 'graph' || view === 'meter' ? 2 : 0, minH, size.h) };
}

/** The cell rect of a candidate at `x`/`y`, kept on the page. */
function cellRect(x: number, y: number, w: number, h: number): BeRect {
  return { x: Math.min(Math.max(0, x), Math.max(0, MAXC - w)), y: Math.max(0, y), w, h };
}

/**
 * A rect clamped to its view's spec (normalize must not have to change it) and to the page width. The
 * min-size growth is attempted toward FREE cells first: growing right/down at the source position, then
 * left/up, so a grown control never runs into a reserved neighbour (Cab option B). When no direction fits,
 * the natural size is kept and `min-size-blocked` is reported.
 */
function clampedRect(
  view: BeView,
  rect: BeRect,
  free: (r: BeRect) => boolean,
  report: (from: string, to: string) => void,
  blocked: (from: string) => void,
): BeRect {
  const spec = BE_SPEC[view];
  const w0 = Math.max(1, Math.round(rect.w));
  const h0 = Math.max(1, Math.round(rect.h));
  const size = clampSize(spec, w0, h0);
  if (size.w === w0 && size.h === h0) return cellRect(rect.x, rect.y, size.w, size.h);
  const grew = size.w > w0 || size.h > h0;
  if (!grew) {
    report(`${w0}×${h0}`, `${size.w}×${size.h}`);
    return cellRect(rect.x, rect.y, size.w, size.h);
  }
  const dx = size.w - w0;
  const dy = size.h - h0;
  const spots = [
    cellRect(rect.x, rect.y, size.w, size.h),
    cellRect(rect.x - dx, rect.y, size.w, size.h),
    cellRect(rect.x, rect.y - dy, size.w, size.h),
    cellRect(rect.x - dx, rect.y - dy, size.w, size.h),
  ];
  const spot = spots.find(free);
  if (spot) {
    report(`${w0}×${h0}`, `${size.w}×${size.h}`);
    return spot;
  }
  blocked(`${w0}×${h0}→${size.w}×${size.h}`);
  return cellRect(rect.x, rect.y, w0, h0);
}

/** Pack a band left→right from x=0 at `top`, wrapping at MAXC (P6 / P9). A key already on the page is
 *  skipped (a page holds a key once). */
function bandItems(list: readonly BandItem[], top: number, pageIndex: number, ctx: PageContext, used: Set<string>): BeItem[] {
  const out: BeItem[] = [];
  let x = 0;
  let y = top;
  let rowH = 1;
  for (const item of list) {
    if (used.has(item.key)) continue;
    used.add(item.key);
    const w = Math.min(item.w, MAXC);
    if (x + w > MAXC) {
      y += rowH;
      x = 0;
      rowH = 1;
    }
    out.push({ id: itemId(pageIndex, item.key), key: item.key, view: item.view, x, y, w, h: item.h });
    ctx.placedKeys.add(item.key);
    x += w;
    rowH = Math.max(rowH, item.h);
  }
  return out;
}

/** The served displays a page names without a cell (a synthetic graph / EQ slot). */
function syntheticSlots(page: LayoutPage, ctx: PageContext): SyntheticSlot[] {
  const out: SyntheticSlot[] = [];
  const all = [...(page.rows ?? []).flatMap((row) => (row && typeof row === 'object' ? (row.controls ?? []) : [])), ...(page.pageControls ?? [])];
  for (const ctl of all) {
    if (!ctl || typeof ctl !== 'object' || parseOccurrenceGeometry(ctl.geo)) continue;
    const resolved = resolveControl(ctl, ctx.byKey, ctx.owner);
    if (resolved === 'gap') continue;
    const base = ctx.byKey.get(resolved.key);
    if (!base || (base.kind !== 'graph' && base.kind !== 'eq')) continue;
    const view = base.views.includes(resolved.view as BeView) ? (resolved.view as BeView) : base.view;
    out.push({ oid: ctl.oid ?? `${page.id ?? page.name}/syn.${out.length}`, key: base.key, view });
  }
  return out;
}

/** The style view a served EQ visual draws. */
function eqStyleView(visual: BlockVisual): BeView {
  return eqViewForKey(visual.key) ?? 'eq';
}

// ── catalog classes ─────────────────────────────────────────────────────────────────────────────

/** Where each catalog entry ended up; adds the `active-without-occurrence` diagnostic. */
function classifyCatalog(
  catalog: readonly BeCtl[],
  input: {
    placedKeys: ReadonlySet<string>;
    fixedKeys: ReadonlySet<string>;
    representedKeys: ReadonlySet<string>;
    header: ReadonlySet<string>;
    hiddenKeys: ReadonlySet<string>;
    paramScope?: ParamScope;
    diagnostics: SourceDiagnostic[];
  },
): { key: string; cls: SourceCatalogClass }[] {
  const inactive = new Set(input.paramScope?.inactive ?? []);
  const extra = new Set(input.paramScope?.extra ?? []);
  return catalog.map((c) => {
    let cls: SourceCatalogClass;
    if (input.fixedKeys.has(c.key)) cls = 'fixed';
    else if (input.placedKeys.has(c.key)) cls = 'placed';
    else if (input.representedKeys.has(c.key)) cls = 'represented';
    else if (input.header.has(c.key)) cls = 'header';
    else if (input.hiddenKeys.has(c.key)) cls = 'hidden';
    else if (c.id >= 0 && inactive.has(c.id)) cls = 'inactive';
    else if (c.id >= 0 && extra.has(c.id)) cls = 'extra';
    else cls = 'library';
    // An active param of the current type that no page shows is a diagnostic (never a silent loss).
    if (cls === 'library' && c.id >= 0 && (c.kind === 'cont' || c.kind === 'toggle' || c.kind === 'select')) {
      input.diagnostics.push({ kind: 'active-without-occurrence', key: c.key });
    }
    return { key: c.key, cls };
  });
}

/** The catalog keys a board of this result draws (for the Arrange library / diagnostics). */
export function sourceBoardKeys(result: SourceBoardResult): Set<string> {
  return new Set(result.catalog.filter((c) => c.cls === 'fixed' || c.cls === 'placed' || c.cls === 'represented').map((c) => c.key));
}
