// Built-in default boards of a block: the current one, and the ones earlier versions (or the same version on an
// older server) built for it.
//
// A stored Default board that is still exactly one of the earlier ones was never changed by the user and follows
// the current default (boardPersistence `previousSeed`; they are built only when such a board is found):
//   1. rows only, before positions: cross-block refs bound by their bare paramId, no graph displays (the
//      released versions had neither the guard nor graph tiles);
//   2. positions and graph displays, before the fixed area: every control on its pages, the header's included
//      — or, for a block without a device layout, the curated board with the header's controls;
//   3. the default for a layout without its page-level controls (an older server);
//   4. the first Fixed layout, with its old page heights and width for More.
//   5. the Fixed layout with stacked mixers and height set by the tallest control in each row.
//   6. every default before M3's bindless controls: pseudo-buttons unbound (no `boundParamId`), same-block
//      instance refs without their `effectId` (a gap), and no F-17/F-18 catalog entries (`admitted`). All the
//      seeds above are built from those inputs, so an untouched pre-M3 board still recognises itself.
//   7. every default before M4b: the layout without its page templates / declared widget sizes / conditions
//      (and therefore without live hiding). All seeds are built from that stripped layout, so an untouched
//      pre-M4 Default re-seeds once and then stays if the user changes it. Caveat: if a pre-M4 board's shape
//      changed for a NON-metadata reason (another milestone's board shape), this comparison may miss it — the
//      safe outcome: no re-seed, the user keeps the old board (never a silent overwrite).
//   8. every default before M5a: the AMP Speaker page had no impedance tile (no `graph:speaker` catalog
//      entry and its `graph4` slot was a gap).
//   9. every default before M5b: no CABINET two-column Cab recipe and no second mic graphic (`dynaCab2`).
//  10. every default before WP8's `paramScope`: the whole family catalog on synthetic More pages, and
//      parameter knobs lifted into Fixed. Only added while the server serves a scope (otherwise the current
//      default IS that board).
//  11. every default before WP9: no EQ-first page recipe and a large view's height capped by any device line
//      below it, not only by an overlapping one.
//  12. WP10: while the served source geometry is the default board, the LEGACY current default (the frozen
//      heuristics) as well, so an untouched / reset `be1` board of the WP9-era algorithm is still recognised.
// A positioned board without its graphs is a user's choice (a removed graph) and stays; "Reset to device layout"
// brings the graphs back.
// Pure. Migration coverage lives in boardPersistence.test.ts.

import type { BlockVisual, DeviceLayout, LayoutControl, ParamScope } from '../types';
import { graphCatalogKey } from '../blockVisuals';
import type { BeBoard } from './boardModel';
import type { BeCtl } from './catalog';
import { buildCuratedBoardV2, buildDeviceLayoutBoardV2 } from './deviceLayoutBoardV2';
import type { HeaderBlockState } from './headerControls';
import { buildSourceBoard, type SourceBoardResult } from './source/sourceBoard';

export interface SeedInput {
  layout: DeviceLayout | null | undefined;
  catalog: readonly BeCtl[];
  /** Effect id of the open block (the cross-block guard). */
  effectId?: number | null;
  /** The served block state; null = the server tags none. */
  blockState?: HeaderBlockState | null;
  /** Params the curated board puts on "Main". */
  mainParamIds: ReadonlySet<number>;
  /** Controls the open block's live values hide (M4b F-03): they leave no slot. */
  hidden?: ReadonlySet<LayoutControl>;
  /** Signature of that hidden set, appended to the board's variant fingerprint (a flip re-seeds). */
  variantSuffix?: string;
  /** Recognition only: build a pre-M5b board (no Cab page recipes). */
  legacyNoRecipes?: boolean;
  /** The served `paramScope` (WP8): the built-in default then shows only the current type's pages. */
  paramScope?: ParamScope | null;
  /** Recognition only: build a pre-WP9 board (no EQ-page recipe, the old large-view height rule). */
  legacyPreWp9?: boolean;
  /** WP10: the editor asked for the served source geometry (cap `layoutGeometry`, no dev override) — the
   *  source board replaces the legacy heuristics when the layout carries geometry and a `paramScope`. */
  sourceGeometry?: boolean;
  /** The served graph displays (only their keys enter the source board's compile key). */
  visuals?: readonly BlockVisual[];
}

/** The source path's gate: requested, and the payload can support it (geometry on a page + a param scope). */
function sourceGate(i: SeedInput): boolean {
  return (
    i.sourceGeometry === true &&
    i.paramScope != null &&
    (i.layout?.pages ?? []).some((pg) => pg?.geometry?.schema === 1)
  );
}

/** The WP10 source board of these inputs, or null when the source path is off (an older server, no served
 *  geometry / scope, or the `axs.dev.layoutEngine=legacy` override). BeSurface reuses it for the P5
 *  placeholders and the diagnostics. */
export function sourceSeed(i: SeedInput): SourceBoardResult | null {
  try {
    if (!sourceGate(i)) return null;
    return buildSourceBoard(i.layout, i.catalog, {
      effectId: i.effectId,
      blockState: i.blockState,
      hidden: i.hidden,
      variantSuffix: i.variantSuffix,
      paramScope: i.paramScope,
      ...(i.visuals ? { visuals: i.visuals } : {}),
    });
  } catch (error) {
    // The source board is derived from served data we do not fully control: a malformed payload must never
    // take the Block Editor down — fall back to the frozen legacy builder (and say so once in the console).
    console.warn('[blockEditor] source layout failed; falling back to the legacy board', error);
    return null;
  }
}

/** The LEGACY built-in default (the frozen heuristics): from the device layout, else the curated one. */
function legacyBuiltInSeed(i: SeedInput): BeBoard {
  return (
    buildDeviceLayoutBoardV2(i.layout, i.catalog, { effectId: i.effectId, blockState: i.blockState, hidden: i.hidden, variantSuffix: i.variantSuffix, legacyNoRecipes: i.legacyNoRecipes, paramScope: i.paramScope, legacyPreWp9: i.legacyPreWp9 }) ??
    buildCuratedBoardV2(i.catalog, i.mainParamIds, { blockState: i.blockState })
  );
}

/** The current built-in default: the served source geometry when its gate is on, else the legacy builder. */
export function builtInSeed(i: SeedInput): BeBoard {
  const source = sourceSeed(i);
  if (source && source.status !== 'degraded') return source.board;
  return legacyBuiltInSeed(i);
}

/** A copy of a layout as a server without page-level controls serves it. */
const withoutPageControls = (l: DeviceLayout): DeviceLayout => ({ ...l, pages: (l.pages ?? []).map((pg) => (pg?.pageControls ? { ...pg, pageControls: undefined } : pg)) });

/** A copy of a layout as a server BEFORE the binding step serves it (F-16): a pseudo-button's `paramId` is not
 *  a catalog key, so the button was a gap, and a same-block instance ref (`ID_OUTPUT1`) needed the `effectId`
 *  the binding step adds — without it `isForeignControl` keeps it a gap. `unbound`/`movedFrom` are inert. */
const withoutBindings = (l: DeviceLayout): DeviceLayout => {
  const strip = (c: LayoutControl): LayoutControl => {
    let out = c;
    if (c.boundParamId !== undefined) out = { ...out, boundParamId: undefined };
    if (c.crossBlock && c.crossBlock.effectId !== undefined) {
      const { effectId: _effectId, ...crossBlock } = c.crossBlock;
      out = { ...out, crossBlock };
    }
    return out;
  };
  return {
    ...l,
    pages: (l.pages ?? []).map((pg) => (pg ? {
      ...pg,
      rows: (pg.rows ?? []).map((row) => (row ? { ...row, controls: (row.controls ?? []).map(strip) } : row)),
      ...(pg.pageControls ? { pageControls: pg.pageControls.map(strip) } : {}),
    } : pg)),
  };
};

/** A copy of a layout as a pre-M4 server served it: no page template / fixed anchors and no per-control
 *  `size` / `visibleIf`. Axis ignored those extra fields, so this is exactly what it built before M4 —
 *  which is how an untouched pre-M4 Default still recognises itself. */
const withoutLayoutMetadata = (l: DeviceLayout): DeviceLayout => {
  const strip = (c: LayoutControl): LayoutControl => {
    if (!c.size && !c.visibleIf) return c;
    const { size: _size, visibleIf: _visibleIf, ...rest } = c;
    return rest;
  };
  return {
    ...l,
    pages: (l.pages ?? []).map((pg) => (pg ? {
      ...pg,
      ...(pg.template ? { template: undefined } : {}),
      ...(pg.fixed ? { fixed: undefined } : {}),
      rows: (pg.rows ?? []).map((row) => (row ? { ...row, controls: (row.controls ?? []).map(strip) } : row)),
      ...(pg.pageControls ? { pageControls: pg.pageControls.map(strip) } : {}),
    } : pg)),
  };
};

/** A copy of a layout as an older server served it: no graph slot key for `key` (the visual did not
 *  exist yet). The slot stays the decorative gap it was. */
const withoutGraphKey = (l: DeviceLayout | null | undefined, key: string): DeviceLayout | null | undefined => {
  if (!l) return l;
  const strip = (c: LayoutControl): LayoutControl => (c.graphKey === key ? { ...c, graphKey: undefined } : c);
  return {
    ...l,
    pages: (l.pages ?? []).map((pg) => (pg ? {
      ...pg,
      rows: (pg.rows ?? []).map((row) => (row ? { ...row, controls: (row.controls ?? []).map(strip) } : row)),
      ...(pg.pageControls ? { pageControls: pg.pageControls.map(strip) } : {}),
    } : pg)),
  };
};

const withoutSpeakerSlot = (l: DeviceLayout | null | undefined) => withoutGraphKey(l, 'speaker');
const withoutDynaCab2Slot = (l: DeviceLayout | null | undefined) => withoutGraphKey(l, 'dynaCab2');

/** The defaults of earlier versions and servers (see above), in no particular order. Every one is built from
 *  the pre-M3 inputs (no `admitted` catalog entries, no F-16 button bindings) and the pre-M4 layout (no
 *  template / size / visibleIf, no live hiding) — an untouched older Default has none of them, and must
 *  still be recognised. */
export function previousSeeds(i: SeedInput): BeBoard[] {
  const before: SeedInput = {
    ...i,
    layout: i.layout ? withoutLayoutMetadata(withoutBindings(i.layout)) : i.layout,
    catalog: i.catalog.filter((c) => c.admitted === undefined),
    hidden: undefined,
    variantSuffix: undefined,
    legacyNoRecipes: true,
    legacyPreWp9: true,
    paramScope: undefined,
  };
  const noGraphs = before.catalog.filter((c) => c.kind !== 'graph');
  const out: (BeBoard | null)[] = [
    buildDeviceLayoutBoardV2(before.layout, noGraphs, { rowFlowOnly: true, legacyUnguarded: true, legacyNoRecipes: true }),
    buildDeviceLayoutBoardV2(before.layout, before.catalog, { effectId: before.effectId, withoutFixed: true, legacyNoRecipes: true }) ?? buildCuratedBoardV2(before.catalog, before.mainParamIds, { withHeader: true })
  ];
  const fixedOptions = { effectId: before.effectId, blockState: before.blockState, legacyFixedLayout: true, legacyNoRecipes: true };
  out.push(buildDeviceLayoutBoardV2(before.layout, before.catalog, fixedOptions));
  const stackedOptions = { ...fixedOptions, legacyFixedLayout: false, legacyStackedLayout: true };
  out.push(buildDeviceLayoutBoardV2(before.layout, before.catalog, stackedOptions));
  // M5a: before the AMP's Speaker impedance visual existed, the page's `graph4` slot was a gap and the
  // catalog had no `graph:speaker`; a pre-M5a Default therefore lacks that tile.
  if (before.layout && before.catalog.some((c) => c.key === graphCatalogKey('speaker'))) {
    const layout = withoutSpeakerSlot(before.layout);
    out.push(buildDeviceLayoutBoardV2(layout, before.catalog.filter((c) => c.key !== graphCatalogKey('speaker')), { effectId: before.effectId, blockState: before.blockState, legacyNoRecipes: true }));
  }
  // M5b: the Cab page's second mic graphic did not exist before, and neither did the two-column recipe.
  if (before.layout && (before.catalog.some((c) => c.key === graphCatalogKey('dynaCab2')) || before.catalog.some((c) => /^picker[12]$/.test(c.key)))) {
    const layout = withoutDynaCab2Slot(before.layout);
    const oldCatalog = before.catalog.filter((c) => c.key !== graphCatalogKey('dynaCab2') && !/^picker[12]$/.test(c.key));
    out.push(buildDeviceLayoutBoardV2(layout, oldCatalog, { effectId: before.effectId, blockState: before.blockState, legacyNoRecipes: true }));
  }
  if (before.layout?.pages?.some((pg) => pg?.pageControls?.length)) {
    const layout = withoutPageControls(before.layout);
    out.push(builtInSeed({ ...before, layout }), buildDeviceLayoutBoardV2(layout, before.catalog, fixedOptions), buildDeviceLayoutBoardV2(layout, before.catalog, stackedOptions));
  }
  // WP8: before `paramScope` the default board carried the whole family catalog on More pages (and lifted
  // parameter knobs into Fixed). Same layout, same catalog, same variant fingerprint — captions are never
  // stored — so a board still exactly that shape was never touched and follows the scoped default.
  // WP9: that board was also built before the EQ-page recipe and the slot-height overlap rule.
  if (i.paramScope) {
    out.push(buildDeviceLayoutBoardV2(i.layout, i.catalog, { effectId: i.effectId, blockState: i.blockState, hidden: i.hidden, variantSuffix: i.variantSuffix, legacyNoRecipes: i.legacyNoRecipes, legacyPreWp9: true }));
  }
  // WP9: the default as WP8 built it — the same options `builtInSeed` uses today, minus the recipe and with
  // the old large-view height rule. Recognises an untouched board stored before this round; skipped when it
  // is exactly the current seed (nothing to recognise then).
  const current = builtInSeed(i);
  // WP10: an untouched `be1` board of the WP9-era algorithm must still be recognised as generated while the
  // source board is the default — the legacy builder's current default is a previous seed too.
  if (sourceGate(i)) out.push(legacyBuiltInSeed(i));
  const preWp9 = builtInSeed({ ...i, legacyPreWp9: true });
  if (JSON.stringify(preWp9) !== JSON.stringify(current)) out.push(preWp9);
  return out.filter((b): b is BeBoard => !!b);
}
