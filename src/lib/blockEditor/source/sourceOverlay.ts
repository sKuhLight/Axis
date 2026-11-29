// WP10 Stage 7: a dev-only SVG overlay of one source BOARD page.
//
// The SVG lives in the page's SERVED pixel space: the source rects (`occurrence.src`) are drawn outlined,
// their projected cells (`occurrence.grid`) are mapped BACK to pixels with the same projection the board
// used (origin + per-cell pitch; the mixer has its own horizontal pitch and column origin `gx0M`) and drawn
// filled with low opacity. A reader can therefore see, at a glance, where the board put each source control
// relative to where the editor serves it.
//
// Every colour is a NAMED SVG colour: the overlay is a dev artefact, but the no-hex rule still holds.
// Pure (no DOM, no Svelte): `sourceOverlay.test.ts` + `layoutReport.cli.test.ts`.

import { UY, UX, parsePageGeometry } from './sourceGeometry';
import { projectPage } from './sourceProjection';
import type { SourceBoardResult, SourceOccurrence } from './sourceBoard';
import type { BeRect } from '../boardModel';
import type { DeviceLayout, EditorPageGeometry, EditorRect, LayoutPage } from '../../types';

type Region = 'parameters' | 'mixer' | 'side';

/** The colour of every occurrence class (named SVG colours only — never hex). */
const CLASS_COLOR: Record<SourceOccurrence['cls'], string> = {
  placed: 'steelblue',
  fixed: 'mediumblue',
  represented: 'seagreen',
  header: 'dimgray',
  hidden: 'gray',
  foreign: 'brown',
  unbound: 'orange',
  'unresolved-geometry': 'crimson',
  duplicate: 'purple',
  overflow: 'crimson',
  decoration: 'lightgray',
  spacer: 'lightgray',
  extras: 'purple',
};

/** The order classes are listed in the legend (only the ones present are drawn). */
const LEGEND_ORDER: readonly SourceOccurrence['cls'][] = [
  'placed',
  'fixed',
  'represented',
  'unbound',
  'overflow',
  'extras',
  'hidden',
  'foreign',
  'duplicate',
  'unresolved-geometry',
  'header',
  'decoration',
  'spacer',
];

/** Rounded coordinate for the SVG (floating px pitches produce long fractions otherwise). */
const num = (value: number): string => String(Math.round(value * 100) / 100);

/** XML-escape a text node / attribute value. */
function esc(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** A page name → a stable, filesystem-safe file stem (`Ideal` → `ideal`, `Power Amp` → `power-amp`). */
export function sanitizePageId(name: string): string {
  const base = name
    .normalize('NFKD')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .toLowerCase();
  return base || 'page';
}

/** The page's coordinate space: its served canvas, its two grids and the projection's chosen origin. */
interface PageSpace {
  canvas: EditorRect;
  parameters: EditorPageGeometry['parameters'];
  mixer?: NonNullable<EditorPageGeometry['mixer']>;
  side?: EditorRect;
  /** The projection's origin and pitch (px per cell); `sx` is the parameters pitch. */
  origin: { x: number; sx: number; sy: number };
  gx0M: number | null;
}

/** Which region a served rect belongs to (the mixer has its own pitch; `side` shares the parameters'). */
function regionOf(src: EditorRect, geo: EditorPageGeometry): Region {
  const mixer = geo.mixer;
  if (mixer && src.x >= mixer.x - 1) return 'mixer';
  if (geo.side && src.x < geo.parameters.x) return 'side';
  return 'parameters';
}

/** Map a board CELL rect back to served pixels with the page's projection. */
function toPx(grid: BeRect, region: Region, space: PageSpace): { x: number; y: number; w: number; h: number } {
  const sy = space.parameters.dy / UY;
  if (region === 'mixer' && space.mixer) {
    const sx = space.mixer.dx / UX;
    const gx0 = space.gx0M ?? 0;
    return {
      x: space.mixer.x + (grid.x - gx0) * sx,
      y: space.parameters.y + grid.y * sy,
      w: grid.w * sx,
      h: grid.h * sy,
    };
  }
  return {
    x: space.origin.x + grid.x * space.origin.sx,
    y: space.parameters.y + grid.y * space.origin.sy,
    w: grid.w * space.origin.sx,
    h: grid.h * space.origin.sy,
  };
}

/** The served layout page a board page came from (board names may be made unique). */
function layoutPageOf(layout: DeviceLayout | null | undefined, pageId: string, sourceName: string): LayoutPage | null {
  const pages = layout?.pages ?? [];
  const exact = pages.find((p) => (p.id ?? p.layoutName ?? p.name) === pageId && (p.name ?? '') === sourceName);
  if (exact) return exact;
  return pages.find((p) => (p.name ?? '') === sourceName) ?? null;
}

/** One occurrence's short caption for the overlay (its label, else its key, else the oid's tail). */
function caption(o: SourceOccurrence): string {
  const label = (o.label ?? '').replace(/\s+/g, ' ').trim();
  if (label) return label;
  if (o.key) return o.key;
  const tail = o.oid.split('/').pop() ?? o.oid;
  return tail;
}

/** The cell-rect key of a placeholder / occurrence, for matching a placeholder to its class colour. */
const gridKey = (r: BeRect): string => `${r.x},${r.y},${r.w},${r.h}`;

/** A band item (extras / overflow) that has no usable source cell on the page itself. */
const inBand = (o: SourceOccurrence): boolean => o.cls === 'extras' || o.cls === 'overflow';

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * One SVG of one BOARD page, in the served pixel space of that page. Null when the board has no such page,
 * or the served page carries no usable geometry (a degraded page has nothing to overlay).
 */
export function sourceOverlaySvg(
  result: SourceBoardResult,
  layout: DeviceLayout | null | undefined,
  pageName: string,
): string | null {
  const info = result.pages.find((p) => p.name === pageName);
  if (!info) return null;
  const page = layoutPageOf(layout, info.pageId, info.sourceName);
  if (!page) return null;
  const geometry = parsePageGeometry(page.geometry);
  if (!geometry) return null;
  const projection = projectPage(page);
  if (!projection) return null;

  const space: PageSpace = {
    canvas: geometry.canvas,
    parameters: geometry.parameters,
    ...(geometry.mixer ? { mixer: geometry.mixer } : {}),
    ...(geometry.side ? { side: geometry.side } : {}),
    origin: projection.origin,
    gx0M: projection.gx0M,
  };
  const sy = geometry.parameters.dy / UY;

  const rows = result.occurrences.filter((o) => o.page === pageName);
  const placeholders = result.placeholders.filter((p) => p.page === pageName);
  /** Placeholder cells → the region of the unbound occurrence that owns them (mixer pitch differs). */
  const regionByGrid = new Map<string, Region>();
  for (const o of rows) {
    if (!o.grid || !o.src) continue;
    regionByGrid.set(gridKey(o.grid), regionOf(o.src, geometry));
  }

  // ── bounds: canvas, every source rect and the band strip below everything ──
  let minX = geometry.canvas.x;
  let minY = geometry.canvas.y;
  let maxX = geometry.canvas.x + geometry.canvas.w;
  let maxY = geometry.canvas.y + geometry.canvas.h;
  for (const o of rows) {
    if (!o.src) continue;
    minX = Math.min(minX, o.src.x);
    minY = Math.min(minY, o.src.y);
    maxX = Math.max(maxX, o.src.x + o.src.w);
    maxY = Math.max(maxY, o.src.y + o.src.h);
  }
  minX -= 10;
  minY -= 10;
  maxX += 10;
  maxY += 10;

  // ── the extras / overflow strip: they have no source cell of their own ──
  const band = rows.filter(inBand);
  const boxW = 168;
  const boxH = 30;
  const gap = 6;
  const contentWidth = maxX - minX;
  const perRow = Math.max(1, Math.floor((contentWidth - 10) / (boxW + gap)));
  const stripTop = maxY + 14;

  const parts: string[] = [];
  // grid rects first, so the source outlines always sit on top of their fills
  for (const o of rows) {
    if (!o.grid || !o.src || inBand(o)) continue;
    const region = regionOf(o.src, geometry);
    const px = toPx(o.grid, region, space);
    const color = CLASS_COLOR[o.cls];
    if (px.w <= 0 || px.h <= 0) {
      // a decoration's projected line: zero cells in one axis
      const x1 = px.x;
      const y1 = px.y;
      const x2 = px.x + px.w;
      const y2 = px.y + px.h;
      parts.push(
        `<line x1="${num(x1)}" y1="${num(y1)}" x2="${num(x2)}" y2="${num(y2)}" stroke="${color}" stroke-width="2" stroke-opacity="0.5"/>`,
      );
      continue;
    }
    parts.push(
      `<rect x="${num(px.x)}" y="${num(px.y)}" width="${num(px.w)}" height="${num(px.h)}" fill="${color}" fill-opacity="0.16" stroke="none"/>`,
    );
  }

  // the served canvas and the parameters / mixer boundary at the projection's own column origin
  parts.push(
    `<rect x="${num(geometry.canvas.x)}" y="${num(geometry.canvas.y)}" width="${num(geometry.canvas.w)}" height="${num(geometry.canvas.h)}" fill="none" stroke="black" stroke-width="1"/>`,
  );
  if (projection.gx0M !== null && geometry.mixer) {
    // cell column gx0M is where the mixer's own px origin lands (its cells map from `mixer.x`, not from the
    // parameters' pitch), so the boundary is drawn at the served mixer x
    const bx = geometry.mixer.x;
    const top = Math.min(geometry.parameters.y, geometry.mixer.y);
    const bottom = Math.max(
      geometry.parameters.y + geometry.parameters.rows * geometry.parameters.dy,
      geometry.mixer.y + geometry.mixer.rows * geometry.mixer.dy,
    );
    parts.push(
      `<line x1="${num(bx)}" y1="${num(top)}" x2="${num(bx)}" y2="${num(bottom)}" stroke="crimson" stroke-width="1" stroke-dasharray="6 4"/>`,
      `<text x="${num(bx + 3)}" y="${num(top + 10)}" font-family="monospace" font-size="9" fill="crimson">gx0M ${projection.gx0M}</text>`,
    );
  }

  // the source rects, outlined, with a small caption
  for (const o of rows) {
    if (!o.src) continue;
    const color = CLASS_COLOR[o.cls];
    parts.push(
      `<rect x="${num(o.src.x)}" y="${num(o.src.y)}" width="${num(o.src.w)}" height="${num(o.src.h)}" fill="none" stroke="${color}" stroke-width="1"/>`,
    );
    parts.push(
      `<text x="${num(o.src.x + 2)}" y="${num(o.src.y + 9)}" font-family="monospace" font-size="9" fill="${color}">${esc(caption(o))}</text>`,
    );
  }

  // placeholders: dashed, at their projected cell (mapped back to px)
  for (const ph of placeholders) {
    const region = regionByGrid.get(gridKey(ph.rect)) ?? 'parameters';
    const px = toPx(ph.rect, region, space);
    parts.push(
      `<rect x="${num(px.x)}" y="${num(px.y)}" width="${num(px.w)}" height="${num(px.h)}" fill="none" stroke="orange" stroke-width="1" stroke-dasharray="4 3"/>`,
      `<text x="${num(px.x + 2)}" y="${num(px.y + 9)}" font-family="monospace" font-size="9" fill="orange">${esc(ph.label || ph.reason)}</text>`,
    );
  }

  // the band strip below the canvas: extras / overflow (no source cell of their own)
  let contentBottom = maxY;
  if (band.length) {
    parts.push(
      `<text x="${num(minX + 4)}" y="${num(stripTop + 10)}" font-family="monospace" font-size="9" fill="black">extras / overflow</text>`,
    );
    const top = stripTop + 16;
    band.forEach((o, i) => {
      const col = i % perRow;
      const rowIndex = Math.floor(i / perRow);
      const x = minX + 4 + col * (boxW + gap);
      const y = top + rowIndex * (boxH + gap);
      const color = CLASS_COLOR[o.cls];
      const name = `${o.key ?? o.oid}${o.reason ? ` (${o.reason})` : ''}`;
      parts.push(
        `<rect x="${num(x)}" y="${num(y)}" width="${boxW}" height="${boxH}" fill="${color}" fill-opacity="0.12" stroke="${color}" stroke-width="1"/>`,
        `<text x="${num(x + 4)}" y="${num(y + 12)}" font-family="monospace" font-size="9" fill="${color}">${esc(name)}</text>`,
        `<text x="${num(x + 4)}" y="${num(y + 24)}" font-family="monospace" font-size="9" fill="black">${esc(caption(o))}</text>`,
      );
    });
    contentBottom = top + Math.ceil(band.length / perRow) * (boxH + gap);
  }

  // ── legend ──
  const present = LEGEND_ORDER.filter((cls) => rows.some((o) => o.cls === cls) || (cls === 'unbound' && placeholders.length > 0));
  const legendTop = contentBottom + 12;
  const legendColumns = 4;
  const legendItems: string[] = [];
  present.forEach((cls, i) => {
    const x = minX + 4 + (i % legendColumns) * 110;
    const y = legendTop + Math.floor(i / legendColumns) * 12;
    legendItems.push(
      `<rect x="${num(x)}" y="${num(y)}" width="9" height="9" fill="${CLASS_COLOR[cls]}" fill-opacity="0.5" stroke="${CLASS_COLOR[cls]}" stroke-width="1"/>`,
      `<text x="${num(x + 13)}" y="${num(y + 8)}" font-family="monospace" font-size="9" fill="black">${esc(cls)}</text>`,
    );
  });
  const legendRows = Math.max(1, Math.ceil(present.length / legendColumns));
  const contentHeight = legendTop + legendRows * 12 + 6 - minY;
  const width = contentWidth;
  const height = contentHeight;

  parts.unshift(
    `<rect x="${num(minX)}" y="${num(minY)}" width="${num(width)}" height="${num(height)}" fill="white"/>`,
  );
  parts.push(...legendItems);

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${num(width)}" height="${num(height)}" viewBox="${num(minX)} ${num(minY)} ${num(width)} ${num(height)}">`,
    ...parts.map((p) => `  ${p}`),
    // the title last, so the white background never covers it
    `  <text x="${num(minX + 4)}" y="${num(minY + 12)}" font-family="monospace" font-size="11" fill="black">${esc(pageName)} — ${geometry.canvas.w}×${geometry.canvas.h} px</text>`,
    '</svg>',
    '',
  ].join('\n');
}
