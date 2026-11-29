// WP10 projection: the served source page geometry → the Block Editor's board cells (plan §3).
//
// One source slot is UX (2) cells wide and UY (3) cells tall. The parameters region uses the page's own
// pitch (`sxP = P.dx / UX`, `sy = P.dy / UY`); the mixer region uses its own horizontal pitch and a
// computed column origin (`gx0M`), shifted left with a `mixer-shift` diagnostic when it would cross MAXC.
// Projection is edge-snapped: both edges round independently and every rect keeps at least one cell.
//
// P11: occurrences in region `side` sit left of the parameter field. If the page's full source width (the
// left edge of the side rects → the right edge of the right-most rect, at the parameters scale) fits in
// MAXC cells, the page origin becomes the side area's left edge and everything shifts right together;
// otherwise the side occurrences are marked `side-overflow` for Stage 4b's extras band.
//
// Everything here is pure and immutable, and it does NOT bind catalog keys (Stage 4b does): it only maps
// the served rects, classifies nothing and assembles no board. Pure (sourceProjection.test.ts).

import { graphCatalogKey } from '../../blockVisuals';
import { MAX_ROWS, type BeDividerKind, type BeRect, type BeView } from '../boardModel';
import type { DeviceLayout, EditorOccurrenceGeometry, EditorPageGeometry, EditorRect, LayoutControl, LayoutPage } from '../../types';
import { MAXC } from '../boardMetrics';
import { isCompletePage, parseOccurrenceGeometry, parsePageGeometry, UX, UY } from './sourceGeometry';

/** Why a projected occurrence is not a plain placed control. */
export type ProjectionReason = 'side-overflow' | 'zero-extent' | 'unresolved-geometry' | 'unknown-kind';

/** One page-level diagnostic the projection can record. */
export type ProjectionDiagnosticKind =
  | 'mixer-shift'
  | 'side-overflow'
  | 'zero-extent'
  | 'unresolved-geometry'
  | 'unknown-kind';

export interface ProjectionDiagnostic {
  kind: ProjectionDiagnosticKind;
  oid?: string;
  label?: string;
  /** `mixer-shift`: the computed column before / after the clamp. */
  from?: number;
  to?: number;
}

/** One projected occurrence. `view` is null for decorations and unrendered kinds; the cells of every
 *  occurrence (including an unrendered one) stay reserved. */
export interface ProjectedOccurrence {
  oid: string;
  /** The served graph catalog key (`graph:<visual>`), when the control carries one. */
  key?: string;
  /** The projected cell rect, or null when the occurrence could not be placed. */
  rect: BeRect | null;
  view: BeView | null;
  /** A rule the occurrence draws instead of a control (labels and separators). */
  decoration?: { kind: BeDividerKind; label?: string };
  /** Snapped anchor minus ideal (float) anchor, in cells. */
  residual: { x: number; y: number };
  reason?: ProjectionReason;
}

/** A page-level rule without a control occurrence behind it (the mixer divider). */
export interface ProjectedDivider {
  kind: 'vdiv';
  rect: BeRect;
}

/** One page's projection: its occurrences in document order, its rules, its cell canvas and diagnostics. */
export interface PageProjection {
  pageId: string;
  name: string;
  canvas: { cols: number; rows: number };
  /** The page origin and scale actually used (`x` is the side area's left edge on an in-place side page). */
  origin: { x: number; sx: number; sy: number };
  /** The mixer's column origin, or null on a page without a mixer region. */
  gx0M: number | null;
  occurrences: ProjectedOccurrence[];
  dividers: ProjectedDivider[];
  diagnostics: ProjectionDiagnostic[];
}

/** One source occurrence with its parsed geometry. */
interface SourceEntry {
  control: LayoutControl;
  oid: string;
  geo: EditorOccurrenceGeometry;
}

/** A projected control together with the source data the growth pass needs. */
interface Built {
  occ: ProjectedOccurrence;
  source: EditorRect | null;
  /** Horizontal scale of the occurrence's region (mixer pitches differ from the parameters'). */
  sx: number;
}

const cellKey = (x: number, y: number): string => `${x},${y}`;

/** Rounded cell coordinate; `+ 0` normalises the `-0` that rounding a negative fraction yields. */
const round = (value: number): number => Math.round(value) + 0;

/** The board view of a source footprint kind (plan Stage 4a mapping). Null = decoration / unrendered. */
export function viewOf(kind: EditorOccurrenceGeometry['kind'], orientation?: 'vertical' | 'horizontal'): BeView | null {
  switch (kind) {
    case 'knob':
      return 'knob';
    case 'toggle':
      return 'switch';
    case 'dropdown':
      return 'select';
    case 'slider':
      return orientation === 'vertical' ? 'fader' : 'slider';
    case 'meter':
      return 'meter';
    case 'readout':
      return 'number';
    case 'button':
      return 'button';
    case 'fixedButton':
      return 'action';
    case 'graph':
      return 'graph';
    default:
      return null;
  }
}

/** Every control occurrence of the page, rows first then page-level controls, in document order.
 *  Spacers are kept: they render nothing but reserve their slot against a neighbour's growth. */
function collect(page: LayoutPage, pageId: string): SourceEntry[] {
  const out: SourceEntry[] = [];
  const rows = page.rows ?? [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    for (const control of row.controls ?? []) {
      if (!control || typeof control !== 'object') continue;
      const geo = parseOccurrenceGeometry(control.geo);
      if (!geo) continue;
      out.push({ control, oid: control.oid ?? `${pageId}/row.${out.length}`, geo });
    }
  }
  for (const control of page.pageControls ?? []) {
    if (!control || typeof control !== 'object') continue;
    const geo = parseOccurrenceGeometry(control.geo);
    if (!geo) continue;
    out.push({ control, oid: control.oid ?? `${pageId}/pc.${out.length}`, geo });
  }
  return out;
}

/** Mixer column origin: round((M.x − ox)/sxP), clamped so `cols` mixer columns fit in MAXC. */
function mixerOrigin(
  geometry: EditorPageGeometry,
  ox: number,
  sxP: number,
): { gx0M: number | null; diagnostic: ProjectionDiagnostic | null } {
  const M = geometry.mixer;
  if (!M) return { gx0M: null, diagnostic: null };
  const raw = round((M.x - ox) / sxP);
  const limit = MAXC - UX * M.cols;
  if (raw > limit) {
    const gx0M = Math.max(0, limit);
    return { gx0M, diagnostic: { kind: 'mixer-shift', from: raw, to: gx0M } };
  }
  return { gx0M: Math.max(0, raw), diagnostic: null };
}

/** Project one page. Null when the page's geometry is absent / incomplete / unusable (Stage 4b then
 *  builds the page degraded through the legacy placer). */
export function projectPage(page: LayoutPage): PageProjection | null {
  if (!isCompletePage(page)) return null;
  const geometry = parsePageGeometry(page.geometry);
  if (!geometry) return null;
  const sxP = geometry.parameters.dx / UX;
  const sy = geometry.parameters.dy / UY;
  if (!(sxP > 0) || !(sy > 0)) return null;

  const pageId = page.id ?? page.layoutName ?? page.name;
  const entries = collect(page, pageId);
  const rects = entries.flatMap((entry) => (entry.geo.rect ? [entry.geo.rect] : []));

  // P11: the side area shifts the whole page only when its full source width still fits in MAXC cells.
  // The right edge is measured in each region's OWN scale (the mixer's pitch is not the parameters'), and a
  // header-owned fixed button (Bypass / Scene Ignore) never widens the page: it draws in the header, not on
  // the board.
  let ox = geometry.parameters.x;
  let sideOverflow = false;
  const sideRects = entries.flatMap((entry) => (entry.geo.region === 'side' && entry.geo.rect ? [entry.geo.rect] : []));
  if (sideRects.length && rects.length) {
    const left = Math.min(...sideRects.map((r) => r.x));
    const M = geometry.mixer;
    const sxM = M ? M.dx / UX : sxP;
    const gx0Raw = M ? round((M.x - left) / sxP) : 0;
    let rightCells = 0;
    for (const entry of entries) {
      const r = entry.geo.rect;
      if (!r || entry.geo.kind === 'fixedButton') continue;
      const right = entry.geo.region === 'mixer' && M ? gx0Raw + (r.x + r.w - M.x) / sxM : (r.x + r.w - left) / sxP;
      rightCells = Math.max(rightCells, right);
    }
    if (round(rightCells) <= MAXC) ox = left;
    else sideOverflow = true;
  }

  return projectWith(page, pageId, geometry, entries, ox, sxP, sy, sideOverflow);
}

/** Project every complete page of a served layout (in source order). */
export function projectLayout(layout: DeviceLayout | null | undefined): PageProjection[] {
  const out: PageProjection[] = [];
  for (const page of layout?.pages ?? []) {
    const projection = projectPage(page);
    if (projection) out.push(projection);
  }
  return out;
}

/** The projection pass for one chosen page origin. */
function projectWith(
  page: LayoutPage,
  pageId: string,
  geometry: EditorPageGeometry,
  entries: SourceEntry[],
  ox: number,
  sxP: number,
  sy: number,
  sideOverflow: boolean,
): PageProjection {
  const diagnostics: ProjectionDiagnostic[] = [];
  const { gx0M, diagnostic } = mixerOrigin(geometry, ox, sxP);
  if (diagnostic) diagnostics.push(diagnostic);

  const built: Built[] = [];
  for (const entry of entries) {
    const { geo, oid, control } = entry;
    if (geo.kind === 'spacer') continue;
    const label = control.label || undefined;
    const shape = viewOf(geo.kind, geo.orientation);
    const decoration =
      geo.kind === 'sectionLabel' || geo.kind === 'label'
        ? ({ kind: 'hdiv', label } as const)
        : geo.kind === 'separator'
          ? ({ kind: 'vdiv' } as const)
          : undefined;
    const key = geo.kind === 'graph' && control.graphKey ? graphCatalogKey(control.graphKey) : undefined;

    if (geo.region === 'side' && sideOverflow) {
      diagnostics.push({ kind: 'side-overflow', oid, label });
      built.push({
        occ: { oid, ...(key ? { key } : {}), rect: null, view: shape, residual: { x: 0, y: 0 }, reason: 'side-overflow' },
        source: geo.rect,
        sx: sxP,
      });
      continue;
    }

    const source = geo.rect;
    if (!source) {
      diagnostics.push({ kind: 'unresolved-geometry', oid, label });
      built.push({
        occ: { oid, ...(key ? { key } : {}), rect: null, view: shape, residual: { x: 0, y: 0 }, reason: 'unresolved-geometry' },
        source: null,
        sx: sxP,
      });
      continue;
    }

    const mixer = geo.region === 'mixer' ? geometry.mixer : undefined;
    if (geo.region === 'mixer' && !mixer) {
      diagnostics.push({ kind: 'unresolved-geometry', oid, label });
      built.push({
        occ: { oid, ...(key ? { key } : {}), rect: null, view: shape, residual: { x: 0, y: 0 }, reason: 'unresolved-geometry' },
        source,
        sx: sxP,
      });
      continue;
    }
    const sx = mixer ? mixer.dx / UX : sxP;
    const regionX = mixer ? mixer.x : ox;
    const gx0 = mixer ? (gx0M ?? 0) : 0;

    const idealX = gx0 + (source.x - regionX) / sx;
    const idealY = (source.y - geometry.parameters.y) / sy;
    const x1 = Math.max(0, gx0 + round((source.x - regionX) / sx));
    const x2 = gx0 + round((source.x + source.w - regionX) / sx);
    const y1 = Math.max(0, round(idealY));
    const y2 = round((source.y + source.h - geometry.parameters.y) / sy);

    const rect: BeRect = decoration
      ? decoration.kind === 'hdiv'
        ? { x: x1, y: y2, w: Math.max(1, x2 - x1), h: 0 }
        : { x: x1, y: y1, w: 0, h: Math.max(1, y2 - y1) }
      : { x: x1, y: y1, w: Math.max(1, x2 - x1), h: Math.max(1, y2 - y1) };

    const zeroExtent =
      !decoration && (x2 <= x1 || y2 <= y1 || source.w <= 0 || source.h <= 0 || geo.issue === 'zero-extent');
    if (zeroExtent) diagnostics.push({ kind: 'zero-extent', oid, label });
    if (!shape && !decoration) diagnostics.push({ kind: 'unknown-kind', oid, label });

    const reason: ProjectionReason | undefined = zeroExtent ? 'zero-extent' : !shape && !decoration ? 'unknown-kind' : undefined;
    built.push({
      occ: {
        oid,
        ...(key ? { key } : {}),
        rect,
        view: shape,
        ...(decoration ? { decoration } : {}),
        residual: { x: x1 - Math.max(0, idealX), y: y1 - Math.max(0, idealY) },
        ...(reason ? { reason } : {}),
      },
      source,
      sx,
    });
  }

  grow(built, entries, geometry, ox, sxP, sy, gx0M);

  // The mixer divider is a page rule without an occurrence behind it.
  const dividers: ProjectedDivider[] = [];
  const M = geometry.mixer;
  if (M?.divider && gx0M !== null) {
    const sxM = M.dx / UX;
    const d = M.divider;
    const top = Math.max(0, round((d.y - geometry.parameters.y) / sy));
    const bottom = round((d.y + d.h - geometry.parameters.y) / sy);
    dividers.push({
      kind: 'vdiv',
      rect: { x: gx0M + round((d.x - M.x) / sxM), y: top, w: 0, h: Math.max(1, bottom - top) },
    });
  }

  let maxX = 0;
  let maxY = 0;
  for (const { occ } of built) {
    if (!occ.rect) continue;
    maxX = Math.max(maxX, occ.rect.x + Math.max(1, occ.rect.w));
    maxY = Math.max(maxY, occ.rect.y + Math.max(1, occ.rect.h));
  }
  for (const divider of dividers) {
    maxX = Math.max(maxX, divider.rect.x + Math.max(1, divider.rect.w));
    maxY = Math.max(maxY, divider.rect.y + Math.max(1, divider.rect.h));
  }

  return {
    pageId,
    name: page.name,
    canvas: { cols: Math.min(MAXC, maxX), rows: maxY },
    origin: { x: ox, sx: sxP, sy },
    gx0M,
    occurrences: built.map((b) => b.occ),
    dividers,
    diagnostics,
  };
}

/**
 * Edge-snapped footprints can land one cell short of the widget's real extent (a 80 px knob on a 42.5 px
 * unit rounds its narrow neighbour to one cell). Grow w/h by at most one cell toward the source extent,
 * but only into cells no other occurrence's projection covers — so two adjacent rects that survived the
 * rounding can never be pushed into each other. Spacers reserve their slot so growth never fills a hole.
 */
function grow(
  built: Built[],
  entries: SourceEntry[],
  geometry: EditorPageGeometry,
  ox: number,
  sxP: number,
  sy: number,
  gx0M: number | null,
): void {
  const occupied = new Set<string>();
  /** The grid the loops may touch: a huge / malformed rect (or a tiny pitch) must never make the pass slow. */
  const boundX = MAXC;
  let boundY = 1;
  for (const { occ } of built) {
    if (!occ.rect) continue;
    boundY = Math.max(boundY, occ.rect.y + Math.max(1, occ.rect.h));
  }
  boundY = Math.min(MAX_ROWS, Math.max(1, boundY));
  const claim = (rect: BeRect): void => {
    const x0 = Math.max(0, rect.x);
    const x1 = Math.min(rect.x + rect.w, boundX);
    const y0 = Math.max(0, rect.y);
    const y1 = Math.min(rect.y + rect.h, boundY);
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) occupied.add(cellKey(x, y));
    }
  };
  const free = (rect: BeRect): boolean => {
    const x0 = Math.max(0, rect.x);
    const x1 = Math.min(rect.x + rect.w, boundX);
    const y0 = Math.max(0, rect.y);
    const y1 = Math.min(rect.y + rect.h, boundY);
    if (x1 <= x0 || y1 <= y0) return false;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) if (occupied.has(cellKey(x, y))) return false;
    }
    return true;
  };

  for (const { occ } of built) if (occ.rect && !occ.decoration) claim(occ.rect);

  // A spacer's slot is one source slot; reserving it keeps a neighbour's growth out of the hole. The slot
  // carries the row's own `offsetX` nudge (the same one the server applied to the controls beside it).
  for (const entry of entries) {
    const geo = entry.geo;
    if (geo.kind !== 'spacer' || geo.col == null) continue;
    const mixer = geo.region === 'mixer' ? geometry.mixer : undefined;
    const grid = mixer ?? geometry.parameters;
    const sx = mixer ? mixer.dx / UX : sxP;
    const gx0 = mixer ? (gx0M ?? 0) : 0;
    const regionX = mixer ? mixer.x : ox;
    const carried = entry.control.placement?.offsetX ?? 0;
    const x = gx0 + round((grid.x + geo.col * grid.dx + carried - regionX) / sx);
    const y = Math.max(0, round((grid.y + (geo.row ?? 0) * grid.dy - geometry.parameters.y) / sy));
    claim({ x, y, w: UX, h: UY });
  }

  for (const { occ, source, sx } of built) {
    if (!source || !occ.rect || occ.decoration || occ.reason === 'side-overflow' || occ.reason === 'unresolved-geometry') {
      continue;
    }
    const targetW = round(source.w / sx);
    const targetH = round(source.h / sy);
    if (occ.rect.w < targetW) {
      const extra = { x: occ.rect.x + occ.rect.w, y: occ.rect.y, w: 1, h: occ.rect.h };
      if (free(extra)) {
        occ.rect.w += 1;
        claim(extra);
      }
    }
    if (occ.rect.h < targetH) {
      const extra = { x: occ.rect.x, y: occ.rect.y + occ.rect.h, w: occ.rect.w, h: 1 };
      if (free(extra)) {
        occ.rect.h += 1;
        claim(extra);
      }
    }
  }
}
