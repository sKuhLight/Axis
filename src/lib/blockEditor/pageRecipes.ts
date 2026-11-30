// LEGACY: frozen; used for previous-seed recognition, degraded pages and old servers. Do not extend.
// Device-authentic CABINET "Cab" page recipes (WS-3): the Amp block's Cab page is two independent cab
// columns, which the served layout expresses as one long run of controls. A recipe gives that page its
// two-column shape; everything it does not name is placed by the builder's normal flow (never dropped).
//
// Triggered by the page's SYMBOLS (never its name):
//   - DynaCab: CABINET_DYNACAB_R1 ∧ CABINET_DYNACAB_R2 → two mic columns
//     [type · mic · M · S · picker] → [mic graphic] → [PAN · LOSLOPE · HISLOPE] →
//     [LEVEL · POSITION · DISTANCE · LOCUT · HICUT]
//   - Legacy: CABINET_BANK1 ∧ CABINET_BANK2 → the same shape with BANK / TYPE / NAME in the chip row and
//     LENGTH / PROXIMITY in place of position / distance (no mic graphic: the page serves no DynaCab
//     position/distance, so there is nothing to draw).
// The block's mixer tail stays where the builder puts it (the fixed rail), not in the recipe.
//
// WP9 adds the EQ page recipe (`eqPageRecipe`): an EQ page whose served visual took the band controls puts
// the eq tile first at full width, one compact column per band (TYPE · SLOPE · the band's Solo) under it.
//
// Pure (pageRecipes.test.ts). Items are in cells; ids are stable and page-unique (`r.<key>`).

import { MAXC, type BeItem, type BeView } from './boardModel';
import { legacySpec } from './legacyMinimums';
import type { BeCtl } from './catalog';
import type { LayoutEntry } from './layoutPlacement';
import type { LayoutControl, LayoutPage } from '../types';

/** Every control of a page, document order (its rows, then the page-level controls). */
const controlsOn = (page: LayoutPage): LayoutControl[] =>
  [...(page.rows ?? []).flatMap((row) => row?.controls ?? []), ...(page.pageControls ?? [])]
    .filter((c): c is LayoutControl => !!c && typeof c === 'object');

/** The catalog key a served control resolves to (a pseudo-button through the param it presses). */
function keyOf(ctl: LayoutControl, catalog: readonly BeCtl[]): string | null {
  const pid = ctl.boundParamId ?? ctl.paramId;
  if (pid == null) return null;
  const has = (key: string) => catalog.some((c) => c.key === key);
  if (has(`k${pid}`)) return `k${pid}`;
  return has(`e${pid}`) ? `e${pid}` : null;
}

/**
 * The two-column recipe for a Cab page, or null when the page is not one (or the block serves neither
 * column pair). Two columns of 12 cells; a control whose catalog entry is missing is skipped (the builder
 * places the served control by its fallback instead).
 */
export function recipeFor(page: LayoutPage, catalog: readonly BeCtl[]): BeItem[] | null {
  const ctls = controlsOn(page);
  const names = new Set(ctls.map((c) => c.paramName).filter((n): n is string => !!n));
  const dyna = names.has('CABINET_DYNACAB_R1') && names.has('CABINET_DYNACAB_R2');
  // BANK1 ∧ BANK2 alone also names the Align page: the legacy Cab column's own LENGTH / PROXIMITY selects
  // are what tell the Cab page apart, so the recipe never captures Align.
  const legacy = names.has('CABINET_BANK1') && names.has('CABINET_BANK2') && names.has('CABINET_LENGTH1') && names.has('CABINET_PROXIMITY1');
  if (!dyna && !legacy) return null;

  const byKey = new Map(catalog.map((c) => [c.key, c]));
  const source = new Map<string, LayoutControl>();
  for (const c of ctls) if (c.paramName) source.set(c.paramName, c);
  const key = (symbol: string): string | null => {
    const c = source.get(symbol);
    return c ? keyOf(c, catalog) : null;
  };
  const pickers = ['picker1', 'picker2'].filter((k) => byKey.has(k));

  const items: BeItem[] = [];
  const place = (k: string | null, x: number, y: number, size?: { w: number; h: number }): void => {
    if (!k) return;
    const entry = byKey.get(k);
    if (!entry) return;
    items.push({ id: `r.${k}`, key: k, view: entry.view, x, y, w: size?.w ?? Math.min(entry.w, 2), h: size?.h ?? entry.h });
  };

  if (dyna) {
    for (const n of [1, 2] as const) {
      const base = (n - 1) * 12;
      place(key(`CABINET_DYNACAB_TYPE${n}`), base, 0);
      place(key(`CABINET_DYNACAB_MIC${n}`), base + 2, 0);
      place(key(`CABINET_BTN_MUTE${n}`), base + 4, 0);
      place(key(`CABINET_BTN_SOLO${n}`), base + 6, 0);
      place(pickers[n - 1] ?? null, base + 8, 0);
      place(n === 1 ? 'graph:dynaCab' : 'graph:dynaCab2', base, 2, { w: 12, h: 4 });
      place(key(`CABINET_PAN${n}`), base, 6);
      place(key(`CABINET_LOSLOPE${n}`), base + 2, 6);
      place(key(`CABINET_HISLOPE${n}`), base + 4, 6);
      place(key(`CABINET_LEVEL${n}`), base, 8);
      place(key(`CABINET_DYNACAB_R${n}`), base + 2, 8);
      place(key(`CABINET_DYNACAB_Z${n}`), base + 4, 8);
      place(key(`CABINET_LOCUT${n}`), base + 6, 8);
      place(key(`CABINET_HICUT${n}`), base + 8, 8);
    }
  } else {
    for (const n of [1, 2] as const) {
      const base = (n - 1) * 12;
      place(key(`CABINET_BANK${n}`), base, 0);
      place(key(`CABINET_TYPE${n}`), base + 2, 0);
      const name = key(`CABINET_NAME${n}`);
      place(name, base + 4, 0);
      const chip = base + (name ? 6 : 4);
      place(key(`CABINET_BTN_MUTE${n}`), chip, 0);
      place(key(`CABINET_BTN_SOLO${n}`), chip + 2, 0);
      place(pickers[n - 1] ?? null, chip + 4, 0);
      place(key(`CABINET_PAN${n}`), base, 2);
      place(key(`CABINET_LOSLOPE${n}`), base + 2, 2);
      place(key(`CABINET_HISLOPE${n}`), base + 4, 2);
      place(key(`CABINET_LEVEL${n}`), base, 4);
      place(key(`CABINET_LENGTH${n}`), base + 2, 4);
      place(key(`CABINET_PROXIMITY${n}`), base + 4, 4);
      place(key(`CABINET_LOCUT${n}`), base + 6, 4);
      place(key(`CABINET_HICUT${n}`), base + 8, 4);
    }
  }
  // A page whose every key is missing gives no recipe (the builder keeps the served placement).
  return items.some((it) => 'key' in it) ? items : null;
}

/** One band of an EQ page recipe (see `eqPageRecipe`). */
export interface EqRecipeBand {
  /** The band's TYPE enum catalog key (`e<type>`), when the served visual has one. */
  type: string | null;
  /** The band's SLOPE enum catalog key (`e<slope>`), for the bands that have one. */
  slope: string | null;
  /** Source x (px) of the gain / frequency controls the tile took over for this band, on this page. */
  anchors: readonly number[];
}

export interface EqRecipeInput {
  /** The page's entries after the EQ drop: the eq tile and every control that stays. */
  entries: readonly LayoutEntry[];
  catalog: readonly BeCtl[];
  /** The served EQ's bands, in band order (band 1 first). */
  bands: readonly EqRecipeBand[];
  /** The eq tile's style view (`eq` / `eqIn` / `eqOut` / `eqPeq`). */
  view: BeView;
  /** The page's width in cells (the tile spans it). Defaults to MAXC. */
  width?: number;
}

/** A control within this fraction of the band spacing of a removed gain / frequency anchor belongs to that
 *  band; farther away it follows the columns. */
const BAND_REACH = 0.5;

/** The smallest positive gap between two bands' leftmost anchors (the band spacing); 0 when unknown. */
function bandSpacing(bands: readonly EqRecipeBand[]): number {
  const xs = bands.flatMap((b) => (b.anchors.length ? [Math.min(...b.anchors)] : [])).sort((a, b) => a - b);
  let best = Infinity;
  for (let i = 1; i < xs.length; i++) if (xs[i]! > xs[i - 1]!) best = Math.min(best, xs[i]! - xs[i - 1]!);
  return Number.isFinite(best) ? best : 0;
}

/**
 * The EQ-page recipe: the eq tile first at the page's full width, then one compact column per served band
 * (band order), holding the band's TYPE, its SLOPE (bands that have one) and the controls that sat near the
 * gain / frequency anchors the tile took over — the band's Solo, by its SOURCE x, so no symbol list is
 * needed. A control farther than half a band spacing from every anchor follows the columns in source order.
 * Null when the page holds no eq tile. Pure (pageRecipes.test.ts).
 */
export function eqPageRecipe(input: EqRecipeInput): BeItem[] | null {
  const byKey = new Map(input.catalog.map((c) => [c.key, c]));
  const eq = byKey.get('eq');
  if (!eq || !input.entries.some((e) => e.kind === 'tile' && e.key === eq.key)) return null;
  const width = Math.min(24, input.width ?? MAXC);
  const items: BeItem[] = [{ id: `r.${eq.key}`, key: eq.key, view: input.view, x: 0, y: 0, w: width, h: legacySpec('eq').h }];

  // the band a STRONG control (a TYPE / SLOPE enum) belongs to, by its served key
  const typeBand = new Map<string, number>();
  const slopeBand = new Map<string, number>();
  input.bands.forEach((b, i) => {
    if (b.type) typeBand.set(b.type, i);
    if (b.slope) slopeBand.set(b.slope, i);
  });
  const assigned: LayoutEntry[][] = input.bands.map(() => []);
  const loose: LayoutEntry[] = [];
  const reach = bandSpacing(input.bands) * BAND_REACH;
  for (const e of input.entries) {
    if (e.kind !== 'tile' || !e.key || e.key === eq.key || !byKey.has(e.key)) continue;
    const strong = typeBand.get(e.key) ?? slopeBand.get(e.key);
    if (strong != null) {
      assigned[strong]!.push(e);
      continue;
    }
    let near = -1;
    let dist = Infinity;
    if (e.exact) {
      input.bands.forEach((b, i) => {
        for (const a of b.anchors) {
          const d = Math.abs(a - e.exact!.x);
          if (d < dist) {
            dist = d;
            near = i;
          }
        }
      });
    }
    if (near >= 0 && dist <= reach) assigned[near]!.push(e);
    else loose.push(e);
  }

  const bySource = (a: LayoutEntry, b: LayoutEntry): number => (a.exact?.x ?? Infinity) - (b.exact?.x ?? Infinity) || a.index - b.index;
  // one compact column per band, in band order: TYPE, then SLOPE, then the assigned controls (source order).
  // A band with nothing to show keeps its column while a later band has one (its position stays band-ordered);
  // trailing empty bands add nothing.
  let lastUsed = -1;
  assigned.forEach((list, i) => {
    if (list.length) lastUsed = i;
  });
  let x = 0;
  let columnBottom = legacySpec('eq').h;
  for (let i = 0; i <= lastUsed; i++) {
    const list = assigned[i]!;
    const band = input.bands[i]!;
    const rank = (e: LayoutEntry): number => (e.key === band.type ? 0 : e.key === band.slope ? 1 : 2);
    const stack = list.slice().sort((a, b) => rank(a) - rank(b) || bySource(a, b));
    const room = Math.max(2, width - x);
    const colW = stack.length ? Math.max(2, Math.min(room, ...stack.map((e) => byKey.get(e.key!)!.w))) : Math.min(2, room);
    let y = legacySpec('eq').h;
    for (const e of stack) {
      const c = byKey.get(e.key!)!;
      const w = Math.min(colW, c.w);
      items.push({ id: `r.${e.key!}`, key: e.key!, view: e.view ?? c.view, x: Math.min(x, width - w), y, w, h: c.h });
      y += c.h;
    }
    columnBottom = Math.max(columnBottom, y);
    x = Math.min(width, x + colW);
  }
  // the rest follows the columns in source order (left → right, wrapping under the tallest column)
  let lx = x;
  let ly = legacySpec('eq').h;
  let rowH = 0;
  for (const e of loose.slice().sort(bySource)) {
    const c = byKey.get(e.key!)!;
    const w = Math.min(c.w, width);
    if (lx + w > width) {
      lx = 0;
      ly = Math.max(ly + rowH, columnBottom);
      rowH = 0;
    }
    items.push({ id: `r.${e.key!}`, key: e.key!, view: e.view ?? c.view, x: lx, y: ly, w, h: c.h });
    lx += w;
    rowH = Math.max(rowH, c.h);
  }
  return items;
}
