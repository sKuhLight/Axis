// LEGACY: frozen; used for previous-seed recognition, degraded pages and old servers. Do not extend.
// Default Block Editor board (v2, cell units) from the server's device layout.
//
// Pages become pages; inside a page the controls take the device editor's positions where the layout
// gives them (exact pixel positions, columns, nudges) and otherwise flow left→right inside a layout row,
// rows top→bottom; section changes and section titles become labelled dividers (layoutPlacement.ts has
// the rules). Catalog entries the layout never mentions go to a trailing "More" page, except graph displays
// (only a graph slot of the layout anchors one; the Arrange library offers the rest). Sizes come from
// BE_SPEC (one knob = 2×2) and a page is at most 24 cells wide. Same control resolution as the v1
// builder in ../deviceLayoutBoard.ts (shared `resolveControl`).
//
// What every page repeats (the mixer, a control beside the pages) is taken off the pages and packed into the
// board's fixed area once (fixedSeed.ts has the rules); nothing repeated = no fixed area. The header's
// controls (headerControls.ts) are on no page and not in the area; a page that held only those goes away.
//
// Prefer a two-row page when its controls fit. Taller layouts preserve their controls and use the
// regular placement budget for titles and dividers. The viewport sets the scale independently.
//
// Previous defaults are still built for recognition only (the persistence layer finds a stored board that is
// still exactly one of them): `rowFlowOnly` = before positions were used (rows only, no dividers; it also
// sets the height budget), `withoutFixed` = before the fixed area (every control on its pages, the header's
// included, no page-level controls).
// Pure (deviceLayoutBoardV2.test.ts).

import { layoutVariantSig, resolveControl, withoutCrossBlockRefs, type LayoutOwner } from '../deviceLayoutBoard';
import type { DeviceLayout, LayoutControl, LayoutPage, ParamScope } from '../types';
import { PAGE_REFERENCE_ROWS } from './boardGeometry';
import { bbox, findFree, isBeView, MAXC, type BeBoard, type BeControl, type BeItem, type BeView } from './boardModel';
import { legacySpec } from './legacyMinimums';
import type { BeCtl } from './catalog';
import { EQ_STYLE_VIEW, eqStyleForVisual } from './eqStyles';
import { packFixed, pickFixed } from './fixedSeed';
import { headerKeys, type HeaderBlockState } from './headerControls';
import { recipeFor, eqPageRecipe, type EqRecipeBand } from './pageRecipes';
import { compactLayoutPage, controlCells, fitLayoutPage, GAP_CELLS, itemId, layoutPage, measureLayoutPitch, pageEntries, pageRows, pitchSamples, rowKeys, templateEntries, type PageMode, type PlacedRow } from './layoutPlacement';

export { GAP_CELLS, itemId };

/** Lines a page may take for titles and dividers over the tallest page by rows only. */
export const TITLE_LINES = 2;

const sizeFor = (c: BeCtl): { w: number; h: number } => ({ w: Math.min(c.w, MAXC), h: c.h });

/** Left→right sweep in catalog order, wrapping to another page if the control would exceed maxR. */
function packSequential(ctls: readonly BeCtl[], pageIndex: number, maxC: number, maxR: number): BeControl[][] {
  const pages: BeControl[][] = [[]];
  let x = 0;
  let y = 0;
  let rowH = 1;
  for (const c of ctls) {
    const { w, h } = sizeFor(c);
    if (x + w > maxC) {
      y += rowH;
      x = 0;
      rowH = 1;
    }
    if (y > 0 && y + h > maxR) {
      pages.push([]);
      x = 0;
      y = 0;
      rowH = 1;
    }
    pages.at(-1)!.push({ id: itemId(pageIndex + pages.length - 1, c.key), key: c.key, view: c.view, x, y, w, h });
    x += w;
    rowH = Math.max(rowH, h);
  }
  return pages;
}

/** One page by rows only (no placement data, no dividers), a gap = one knob slot. A control in `skip` leaves
 *  no slot, nor does a gap left of the first control of such a row. A control in `hidden` (M4b `visibleIf`)
 *  is not drawn at all — the rows-only rung must honour the conditions too. `swap` draws the eq tile in place
 *  of the band control that anchored it (the fallback must not bring the raw band knobs back). */
function rowFlowPage(rows: readonly PlacedRow[], byKey: ReadonlyMap<string, BeCtl>, pageIndex: number, owner: LayoutOwner, skip: ReadonlySet<string>, hidden?: ReadonlySet<LayoutControl>, swap?: ReadonlyMap<string, BeView>): BeControl[] {
  const items: BeControl[] = [];
  const seen = new Set<string>();
  const own = rowKeys(rows, byKey, owner);
  let gridY = 0;
  rows.forEach((row, rowIndex) => {
    let x = 0;
    let rowH = 1;
    let placed = false;
    const resolved = (row.controls ?? []).filter((ctl) => !hidden?.has(ctl)).map((ctl) => ({ ctl, r: resolveControl(ctl, byKey, owner) }));
    const someGone = resolved.some(({ r }) => r !== 'gap' && skip.has(r.key));
    for (const { ctl, r } of resolved) {
      const swapView = r === 'gap' ? undefined : swap?.get(r.key);
      const key = swapView ? 'eq' : r === 'gap' ? '' : r.key;
      const base = key ? byKey.get(key) : undefined;
      if (r !== 'gap' && skip.has(r.key)) continue;
      if (r === 'gap' || !base || seen.has(key) || (row.pageLevel && own.has(r.key)) || skip.has(key)) {
        if (!row.pageLevel && (placed || !someGone)) x += GAP_CELLS; // keep the slot so neighbours stay aligned
        continue;
      }
      const view: BeView = swapView ?? (isBeView(r.view) && base.views.includes(r.view) ? r.view : base.view);
      // The eq tile keeps the eq view's own footprint (BE_SPEC.eq, all style views alike): neither the band
      // control it replaces nor a stamped graph slot's declared size may shrink it. Every other control
      // keeps its declared size.
      const { w, h } = swapView || key === 'eq' ? controlCells({}, view, base.minH) : controlCells(ctl, view, base.minH);
      if (x + w > MAXC) {
        gridY += rowH; // wrap onto a new line, still the same layout row
        x = 0;
        rowH = 1;
      }
      seen.add(key);
      items.push({ id: itemId(pageIndex, key), key, view, x, y: gridY, w, h, row: rowIndex });
      x += w;
      rowH = Math.max(rowH, h);
      placed = true;
    }
    if (placed) gridY += rowH;
  });
  return items;
}

export interface DeviceLayoutBoardOptions {
  /** Build a previous default: rows only, no positions, no dividers, everything on its pages. */
  rowFlowOnly?: boolean;
  /** Build the previous default as versions before the fixed area did: every control on its pages (the
   *  header's controls and the repeated mixer included), no page-level controls — only to recognise an
   *  untouched stored Default board (boardPersistence `previousSeed`), never for a drawn board. */
  withoutFixed?: boolean;
  /** Recognise untouched defaults from before two-row pages used the full width beside Fixed. */
  legacyFixedLayout?: boolean;
  /** Recognise the stacked mixer and tall row heights of the preceding default. */
  legacyStackedLayout?: boolean;
  /** The served block state (its params are the header's); absent = the server tags none. */
  blockState?: HeaderBlockState | null;
  /** Told how every page was laid out (diagnostics and tests). */
  onPage?: (page: string, mode: PageMode) => void;
  /** Effect id of the open block: a control of another block (a cross-block ref) binds only when the
   *  server names this block as its owner; otherwise it is a gap (deviceLayoutBoard `isForeignControl`). */
  effectId?: number | null;
  /** Build a previous default exactly as versions before the cross-block guard did (refs bound by their
   *  bare paramId) — only to recognise an untouched stored Default board (boardPersistence
   *  `previousSeed`), never for a drawn board. */
  legacyUnguarded?: boolean;
  /** Controls the open block's live values hide (M4b F-03, `visibleIf`): each leaves NO slot, like a
   *  header control — never a gap. The identity set comes from `visibility.hiddenLayoutControls`. */
  hidden?: ReadonlySet<LayoutControl>;
  /** Marks a board laid out under a different set of hidden controls (the Default board re-seeds when a
   *  visibleIf flips, e.g. the Cab Zoom). Appended to the variant fingerprint. */
  variantSuffix?: string;
  /** Build a pre-M5b default: no Cab page recipes (the two-column Cab page did not exist) — recognition
   *  only. */
  legacyNoRecipes?: boolean;
  /** The served `paramScope` (cap `paramScope`): the default board hides the served params the block's
   *  current type/variant does not show and lifts only page-level / mixer controls into Fixed. Absent /
   *  null = today's board (older server, virtual screen, unsettled read). */
  paramScope?: ParamScope | null;
  /** Build a pre-WP9 default: the EQ page has no EQ-first recipe and a large view's height is capped by ANY
   *  device line below it (see `slotSpanHeightAnyLine`). Recognition only. */
  legacyPreWp9?: boolean;
}

/** True when the device layout has a control the default board can show (it then comes from the layout;
 *  otherwise the curated fallback is used): one the catalog lists and the header does not show. */
export function hasDeviceLayoutBoard(
  layout: DeviceLayout | null | undefined,
  catalog: readonly BeCtl[],
  opts: Pick<DeviceLayoutBoardOptions, 'effectId' | 'blockState'> = {}
): boolean {
  if (!layout?.pages?.length) return false;
  const byKey = new Map(catalog.map((c) => [c.key, c]));
  const own: LayoutOwner = { effectId: opts.effectId, family: layout.family };
  const header = headerKeys(catalog, { layout, blockState: opts.blockState, effectId: opts.effectId });
  return layout.pages.some((pg) => pageEntries(pageRows(pg), byKey, own, header).some((e) => e.kind === 'tile'));
}

/** Height of the tallest of some pages (cells). */
const tallest = (pages: readonly (readonly BeItem[])[]): number => Math.max(0, ...pages.map((items) => (items.length ? bbox(items).R : 0)));
const tallestPage = (b: BeBoard | null): number => (b ? tallest(b.pageOrder.map((p) => b.boards[p]!)) : 0);

/** Board from a device layout, or null when it has no renderable control (the caller then uses the
 *  curated board). */
export function buildDeviceLayoutBoardV2(
  served: DeviceLayout | null | undefined,
  catalog: readonly BeCtl[],
  opts: DeviceLayoutBoardOptions = {}
): BeBoard | null {
  if (!served?.pages?.length) return null;
  const layout = opts.legacyUnguarded ? withoutCrossBlockRefs(served) : served;
  const byKey = new Map(catalog.map((c) => [c.key, c]));
  const owner: LayoutOwner = { effectId: opts.effectId, family: layout.family };

  // page names key the board, so a layout that repeats a name gets a numeric suffix
  const used = new Set<string>();
  const uniqName = (n: string): string => {
    let name = n || 'Page';
    for (let i = 2; used.has(name); i++) name = `${n || 'Page'} ${i}`;
    used.add(name);
    return name;
  };

  const pages = layout.pages.filter((pg): pg is LayoutPage => !!pg && typeof pg === 'object');
  const previous = !!(opts.rowFlowOnly || opts.withoutFixed);
  const legacyPreWp9 = !!opts.legacyPreWp9;
  /** The new default: only the served pages of the current type, and a Fixed area of page-level / mixer
   *  controls (WP8). Off on a previous-seed build and without a served scope. */
  const scoped = !!opts.paramScope && !previous;
  const rows = pages.map((pg): readonly PlacedRow[] => (previous ? (pg.rows ?? []) : pageRows(pg)));
  // what is not on the pages: the header's controls, and what the fixed area takes
  const header: ReadonlySet<string> = previous ? new Set<string>() : headerKeys(catalog, { layout, blockState: opts.blockState, effectId: opts.effectId });
  const useMixerRail = !previous && !opts.legacyFixedLayout && !opts.legacyStackedLayout;
  // F-03: the fixed-area pick must see the same live-hidden controls as the pages, or a conditional mixer
  // control would be lifted into the rail and drawn on every page.
  const drop = previous || !opts.hidden ? undefined : (ctl: LayoutControl) => opts.hidden!.has(ctl);
  /** Every page's resolved entries, before the fixed pick (the pick and the "on no page" test read them). */
  const pageLists = rows.map((r) => pageEntries(r, byKey, owner, header, drop));
  // A live-hidden control must not come back on "More" (it is hidden by the device's own condition, not
  // merely moved off its page).
  const hiddenKeys = new Set<string>();
  for (const h of opts.hidden ?? []) {
    const r = resolveControl(h, byKey, owner);
    if (r !== 'gap') hiddenKeys.add(r.key);
  }
  const picks = previous ? [] : pickFixed(pageLists, useMixerRail, !scoped);
  // D8: a scoped default puts a variant selector that sits on no editor page at the TOP of the Fixed area.
  const vsPid = scoped ? layout.variantSelector?.paramId : undefined;
  if (vsPid != null) {
    const key = `e${vsPid}`;
    const target = byKey.get(key);
    const onPage = pageLists.some((list) => list.some((e) => e.kind === 'tile' && e.key === key));
    if (target && !header.has(key) && !hiddenKeys.has(key) && !onPage && !picks.some((p) => p.key === key)) {
      picks.unshift({ key, view: target.view });
    }
  }
  const skip: ReadonlySet<string> = new Set([...header, ...picks.map((p) => p.key)]);
  const represented = new Set<string>();
  // Every band control of an EQ the block serves — gain / frequency / Q and the low / high cuts the visual
  // has — is drawn by the eq tile on THAT EQ's page, so those controls take no place there (no fader or knob
  // rows). Graphic AND parametric EQs alike: the tile is their one editable display. A band's TYPE enum is
  // NOT drawn by the tile (it only reads the current option for the curve shape), so it stays a normal
  // catalog control where the layout put it — dropping it would leave no way to change the band's shape.
  // The drop is scoped to one EQ page: a param the visual shares with another page (the amp's Preamp HPF is
  // the Input EQ's low-cut frequency) stays a normal knob there.
  const eqCtl = catalog.find((c) => c.key === 'eq') ?? null;
  /** One served EQ visual: its style view and the band controls the tile draws for it. */
  interface EqVisualKeys {
    view: BeView;
    keys: ReadonlySet<string>;
    /** The served bands in band order: their TYPE / SLOPE enum keys and the gain / frequency anchor keys. */
    bands: readonly { type: string | null; slope: string | null; anchorKeys: readonly string[] }[];
  }
  const eqVisuals: EqVisualKeys[] = [];
  for (const visual of eqCtl?.visuals ?? []) {
    const style = eqStyleForVisual(visual);
    // A Q id several bands of the SAME visual share (the delay's DELAY_FILTERQ) is not the tile's to drop:
    // it stays a knob on the page, so the default board keeps the seed it had.
    const qIds = (visual.bands ?? []).flatMap((b) => (b.q != null ? [b.q] : []));
    const sharedQ = new Set(qIds.filter((id) => qIds.indexOf(id) !== qIds.lastIndexOf(id)));
    const keys = new Set<string>();
    for (const band of visual.bands ?? []) {
      if (band.gain == null && band.freq == null) continue; // the tile draws no band without one of the two
      for (const [prefix, id] of [['k', band.gain], ['k', band.freq], ['k', band.q]] as const) {
        if (id != null && !(prefix === 'k' && sharedQ.has(id))) keys.add(`${prefix}${id}`);
      }
    }
    // WP9: every served band keeps its column, with its TYPE / SLOPE enums and the gain / frequency keys it
    // was anchored by (the recipe assigns the remaining controls to the nearest of those by source x).
    const bands = (visual.bands ?? []).map((band) => ({
      type: band.type != null ? `e${band.type}` : null,
      slope: band.slope != null ? `e${band.slope}` : null,
      anchorKeys: [band.freq, band.gain].flatMap((id) => (id != null ? [`k${id}`] : []))
    }));
    if (style && keys.size) eqVisuals.push({ view: EQ_STYLE_VIEW[style], keys, bands });
  }
  /** Every band control any served EQ draws (the eq tile's style switch can reach each of them; a page that
   *  is an EQ page drops them in favour of the tile). */
  const eqBands = new Set<string>(eqVisuals.flatMap((v) => [...v.keys]));
  /** Pages whose EQ the board draws (the eq tile at a stamped slot, or in place of its band controls). */
  const eqPages = new Set<number>();
  /** Per page: the band key the eq tile took over → its style view (the rows-only fallback draws the tile). */
  const eqSwap: Map<string, BeView>[] = [];
  /** Per page: the EQ-first recipe the tile's page takes (WP9), when a served EQ took the band controls. */
  const eqRecipePages: ({ view: BeView; bands: readonly EqRecipeBand[] } | null)[] = [];
  const entries = opts.rowFlowOnly ? [] : rows.map((r, page) => {
    const pageEntries_ = pageEntries(r, byKey, owner, skip, drop).map((entry) =>
      // The eq tile's footprint is BE_SPEC.eq, shared by every style view: a stamped slot may declare a
      // size for its own view (a graph slot is often narrower / shorter than the tile) — the tile never
      // takes it, or normalizeBoard shrinks it below the eq spec.
      eqCtl && entry.kind === 'tile' && entry.key === eqCtl.key && entry.size ? { ...entry, size: undefined } : entry
    );
    // A stamped eq slot already resolved to the eq tile (`resolveControl`); its page must hold the tile.
    const stamped = !!eqCtl && pageEntries_.some((entry) => entry.kind === 'tile' && entry.key === eqCtl.key);
    if (stamped) eqPages.add(page);
    const swap = new Map<string, BeView>();
    eqSwap[page] = swap;
    eqRecipePages[page] = null;
    if (!eqCtl || !eqVisuals.length) return pageEntries_;
    // Which served EQ this page is: the style of its stamped slot, else the visual most of whose band
    // controls the page lays out (a majority — one shared cut knob does not make a page an EQ page).
    let target: EqVisualKeys | null = null;
    if (stamped) {
      const tile = pageEntries_.find((entry) => entry.kind === 'tile' && entry.key === eqCtl.key);
      target = eqVisuals.find((v) => v.view === tile?.view) ?? null;
    } else {
      let best = 0;
      for (const v of eqVisuals) {
        const onPage = pageEntries_.filter((entry) => entry.kind === 'tile' && entry.key != null && v.keys.has(entry.key)).length;
        // A strict majority of the visual's band controls: exactly half (two shared knobs of a four-key
        // visual) is not an EQ page — it keeps its knobs.
        if (!onPage || onPage * 2 <= v.keys.size) continue;
        if (onPage > best) {
          best = onPage;
          target = v;
        }
      }
    }
    if (!target) return pageEntries_;
    const eqTarget = target;
    for (const key of eqTarget.keys) represented.add(key);
    let took = stamped;
    const mapped = pageEntries_.map((entry) => {
      if (entry.kind !== 'tile' || !entry.key || !eqBands.has(entry.key)) return entry;
      represented.add(entry.key);
      if (took || skip.has(eqCtl.key)) return { ...entry, kind: 'gone' as const };
      // One eq tile per page: the first dropped band's anchor becomes it, in the style its visual has (an
      // amp's Input EQ page stays the Input EQ view).
      took = true;
      represented.add(eqCtl.key);
      eqPages.add(page);
      const view = eqCtl.views.includes(eqTarget.view) ? eqTarget.view : eqCtl.view;
      swap.set(entry.key, view);
      // The tile replaces the BAND control: it must not inherit that control's declared slot size (a Drive
      // fader declares 1×2 slots = 3×2 cells under the slider view; the eq tile is 8×4). No `size` lets
      // the eq spec decide, exactly like the rows-only path (rowFlowPage).
      const { size: _declared, ...anchor } = entry;
      return { ...anchor, key: eqCtl.key, view };
    });
    // WP9: an EQ page whose tile took over the band controls (stamped, or in the first band's place) gets
    // the EQ-first recipe. The anchors are the SOURCE x of the gain / frequency controls the tile removed.
    if (mapped.some((entry) => entry.kind === 'tile' && entry.key === eqCtl.key)) {
      const bands: EqRecipeBand[] = eqTarget.bands.map((b) => ({
        type: b.type,
        slope: b.slope,
        anchors: b.anchorKeys.flatMap((key) => pageEntries_.flatMap((e) => (e.kind === 'tile' && e.key === key && e.exact ? [e.exact.x] : [])))
      }));
      eqRecipePages[page] = { view: eqCtl.views.includes(eqTarget.view) ? eqTarget.view : eqCtl.view, bands };
    }
    return mapped;
  });
  // M4b: the page template turns `col` rows into device positions (F-01); every page of the drawn board
  // uses its own grid pitch as the flow pitch too.
  const templated = entries.map((list, i) => {
    const t = pages[i]?.template?.parameters;
    return t ? templateEntries(list, t) : list;
  });
  // WS-3: the CABINET Cab page gets its authored two-column recipe; every control the recipe does not
  // name keeps the served placement (below it), so nothing is dropped.
  const recipes = opts.legacyNoRecipes ? pages.map(() => null) : pages.map((pg) => recipeFor(pg, catalog));
  // WP9: an EQ page whose served visual took over the band controls gets the EQ-first recipe (the tile
  // first at full width, one compact column per band). Off on a previous-seed build and before WP9.
  const eqRecipes =
    opts.rowFlowOnly || legacyPreWp9 || opts.legacyNoRecipes
      ? pages.map(() => null)
      : pages.map((_, i) => {
          const info = eqRecipePages[i];
          return info && templated[i] ? eqPageRecipe({ entries: templated[i]!, catalog, bands: info.bands, view: info.view, width: MAXC }) : null;
        });
  const layoutPitch = opts.rowFlowOnly ? null : measureLayoutPitch(entries.map(pitchSamples));
  // the height budget (see above): previous defaults kept to their own rows-only height
  const full = opts.rowFlowOnly ? 0 : tallestPage(buildDeviceLayoutBoardV2(layout, catalog, { rowFlowOnly: true, effectId: opts.effectId }));
  const left = previous ? full : tallest(rows.map((r) => rowFlowPage(r, byKey, 0, owner, skip, opts.hidden)));
  const budget = Math.max(left, Math.min(full, left + TITLE_LINES));
  const useTwoRows = !previous && !opts.legacyFixedLayout;

  const boards: Record<string, BeItem[]> = {};
  const pageOrder: string[] = [];
  pages.forEach((pg, i) => {
    const pageIndex = pageOrder.length;
    let items: BeItem[];
    let mode: PageMode = 'rows-only';
    const rowsOnly = () => {
      const goneKeys = templated[i]?.flatMap((e) => e.kind === 'gone' && e.key != null ? [e.key] : []) ?? [];
      return rowFlowPage(rows[i]!, byKey, pageIndex, owner, new Set([...skip, ...goneKeys]), opts.hidden, eqSwap[i]);
    };
    if (opts.rowFlowOnly) items = rowsOnly();
    else if (eqRecipes[i]) {
      // The EQ recipe names every control the page keeps (only the tile and its band columns): the header's
      // and the fixed rail's controls stay where they are.
      items = eqRecipes[i]!.filter((it) => !('key' in it && skip.has(it.key))).map((it) => ({ ...it, id: itemId(pageIndex, 'key' in it ? it.key : it.id) }));
      mode = 'recipe';
    } else if (recipes[i]) {
      const recipe = recipes[i]!;
      const named = new Set(recipe.flatMap((it) => ('key' in it ? [it.key] : [])));
      // Everything the recipe does not name keeps the served placement, below it — never dropped. A key
      // the header or the fixed rail already owns stays there (one key, one place). Deliberately only
      // tiles flow below: page labels / separators are decorations the recipe replaces with its columns.
      const rest = templated[i]!.filter((e) => e.kind === 'tile' && e.key != null && !named.has(e.key));
      items = recipe.filter((it) => !('key' in it && skip.has(it.key))).map((it) => ({ ...it, id: itemId(pageIndex, 'key' in it ? it.key : it.id) }));
      if (rest.length) {
        const below = layoutPage(rest, { pageIndex, layoutPitch, template: pages[i]?.template?.parameters ?? null, ...(legacyPreWp9 ? { legacySlotSpanHeight: true } : {}) }).items;
        const dy = bbox(items).R + 1;
        items = [...items, ...below.map((it) => ({ ...it, y: it.y + dy }))];
      }
      mode = 'recipe';
    } else {
      const options = { pageIndex, layoutPitch, template: pages[i]?.template?.parameters ?? null, ...(legacyPreWp9 ? { legacySlotSpanHeight: true } : {}) };
      // A page that draws its EQ needs the room for the EQ tile: the fader rows it replaces may be one line.
      let pageBudget = eqPages.has(i) ? Math.max(budget, legacySpec('eq').h + TITLE_LINES) : budget;
      // A templated page keeps the editor's own geometry even when that is taller than the rows-packed
      // page the two-row budget is derived from (M4b: the template is authored, not inferred).
      if (pages[i]?.template?.parameters) {
        const probe = layoutPage(templated[i]!, { pageIndex, template: pages[i]!.template!.parameters, ...(legacyPreWp9 ? { legacySlotSpanHeight: true } : {}) });
        if (probe.positioned) pageBudget = Math.max(pageBudget, bbox(probe.items).R);
      }
      ({ items, mode } = fitLayoutPage(templated[i]!, options, pageBudget, rowsOnly));
      // Plan escape hatch: a page whose template contradicts its placement (the 180 px knob grid collapses
      // the editor's finer sub-rows) must not lose the positions the measured grid gave it before M4. If the
      // templated ladder ends non-positioned, retry on the pre-template entries; a measured positioned result
      // wins. (Cab > Align fails both — it has never been positioned; see the M4b report.)
      if (!mode.startsWith('positioned') && pages[i]?.template) {
        const measured = fitLayoutPage(entries[i]!, { pageIndex, layoutPitch, template: null, ...(legacyPreWp9 ? { legacySlotSpanHeight: true } : {}) }, pageBudget, rowsOnly);
        if (measured.mode.startsWith('positioned')) ({ items, mode } = measured);
      }
      // Positions the template took are the authored layout: the two-row compaction may still re-flow a
      // ROWS page, but never replaces an authored positioned page with a tighter rows one.
      if (useTwoRows && !mode.startsWith('positioned') && bbox(items).R > PAGE_REFERENCE_ROWS) {
        const compact = fitLayoutPage(templated[i]!, options, PAGE_REFERENCE_ROWS, rowsOnly);
        // The two-row preference may re-flow controls, never lose a title or divider the page shows:
        // those are the block editor's group labels. A page that only fits two rows without them keeps
        // its own (taller) placement.
        const keepsEverything = (candidate: BeItem[]) => {
          const sig = (it: BeItem) => ('key' in it ? `${it.key}:${it.view}` : `div:${it.label === 'Mixer' && useMixerRail ? 'rail' : it.kind}:${it.label ?? ''}`);
          const have = new Map<string, number>();
          for (const it of candidate) have.set(sig(it), (have.get(sig(it)) ?? 0) + 1);
          return items.every((it) => {
            const s = sig(it);
            const n = have.get(s) ?? 0;
            if (!n) return false;
            have.set(s, n - 1);
            return true;
          });
        };
        if (bbox(compact.items).R <= PAGE_REFERENCE_ROWS && keepsEverything(compact.items)) ({ items, mode } = compact);
        else if (useMixerRail) {
          const sideBySide = compactLayoutPage(templated[i]!, options, PAGE_REFERENCE_ROWS, items)
            .find((candidate) => bbox(candidate).R < bbox(items).R && keepsEverything(candidate));
          if (sideBySide) ({ items, mode } = { items: sideBySide, mode: 'compact' });
        }
      }
    }
    if (!items.some((it) => 'key' in it)) return;
    const name = uniqName(pg.name?.trim() || `Page ${pageOrder.length + 1}`);
    boards[name] = items;
    pageOrder.push(name);
    opts.onPage?.(name, mode);
  });
  if (!pageOrder.length) return null;

  const placedKeys = new Set(pageOrder.flatMap((p) => boards[p]!.flatMap((it) => ('key' in it ? [it.key] : []))));
  // graph displays the layout does not anchor are not added (no page just for a graph): the Arrange
  // library offers them. The Cab pickers are recipe affordances, not spare controls.
  const rest = catalog.filter((c) => !placedKeys.has(c.key) && !represented.has(c.key) && !skip.has(c.key) && !hiddenKeys.has(c.key) && c.kind !== 'graph' && !/^picker[12]$/.test(c.key));
  // A scoped default keeps on More only ACTIVE params that could not be placed (a partial item is not lost);
  // inactive-for-type / never-in-editor ones and synthetic entries stay in the Arrange library.
  const inactive = new Set(opts.paramScope?.inactive ?? []);
  const extra = new Set(opts.paramScope?.extra ?? []);
  const remainder = scoped
    ? rest.filter((c) => /^[ke]\d+$/.test(c.key) && c.id >= 0 && !inactive.has(c.id) && !extra.has(c.id))
    : rest;
  const device = tallest(pageOrder.map((p) => boards[p]!));
  const more = (cols: number) => packSequential(remainder, pageOrder.length, useTwoRows ? MAXC : MAXC - cols, useMixerRail ? PAGE_REFERENCE_ROWS : Infinity);
  const fixed = packFixed(picks, (key) => byKey.get(key)?.label ?? key, (cols) =>
    useMixerRail ? PAGE_REFERENCE_ROWS : Math.max(device, tallest(more(cols)))
  );
  if (remainder.length) {
    for (const items of more(fixed?.cols ?? 0)) {
      const name = uniqName('More');
      boards[name] = items;
      pageOrder.push(name);
    }
  }
  return { v: 2, pageOrder, page: pageOrder[0]!, boards, ...(fixed ? { fixed } : {}), variantSig: layoutVariantSig(layout) + (opts.variantSuffix ?? '') };
}

export interface CuratedBoardOptions {
  /** The served block state (its params are the header's); absent = the server tags none. */
  blockState?: HeaderBlockState | null;
  /** Build the previous default, with the header's controls — only to recognise an untouched stored Default
   *  board (boardPersistence `previousSeed`). */
  withHeader?: boolean;
}

/** Curated board for blocks without a device layout: "Main" (EQ, the given musician-facing knobs) and
 *  "Advanced" (everything else the header does not show), each filled first-free in catalog order; no fixed
 *  area. Graph displays are not placed (no layout anchors them): the Arrange library offers them. */
export function buildCuratedBoardV2(catalog: readonly BeCtl[], mainParamIds: ReadonlySet<number>, opts: CuratedBoardOptions = {}): BeBoard {
  const header: ReadonlySet<string> = opts.withHeader ? new Set<string>() : headerKeys(catalog, { blockState: opts.blockState });
  const shown = catalog.filter((c) => !header.has(c.key));
  const fill = (ctls: readonly BeCtl[], pageIndex: number): BeControl[] => {
    const out: BeControl[] = [];
    for (const c of ctls) {
      const { w, h } = sizeFor(c);
      const p = findFree(out, w, h);
      out.push({ id: itemId(pageIndex, c.key), key: c.key, view: c.view, x: p.x, y: p.y, w, h });
    }
    return out;
  };
  const main = shown.filter((c) => c.key === 'eq' || c.key === 'bypass' || (c.kind === 'cont' && mainParamIds.has(c.id)));
  const rest = shown.filter((c) => !main.includes(c) && c.kind !== 'graph');
  // nothing musician-facing left: everything on Main, no empty page in front
  if (!main.length) return { v: 2, pageOrder: ['Main'], page: 'Main', boards: { Main: fill(rest, 0) } };
  const boards: Record<string, BeControl[]> = { Main: fill(main, 0) };
  const pageOrder = ['Main'];
  if (rest.length) {
    boards.Advanced = fill(rest, 1);
    pageOrder.push('Advanced');
  }
  return { v: 2, pageOrder, page: 'Main', boards };
}