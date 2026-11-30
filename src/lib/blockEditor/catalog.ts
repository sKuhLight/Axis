// Block Editor control catalog: every control a block offers, built from its live parameters.
//
// Same keys as the previous editor (`k<id>` continuous, `e<id>` enum, `eq`, `bypass`, `meter`, `wave`)
// so stored boards stay valid; sizes are in the new cell units (one knob = 2×2), taken from BE_SPEC. Graph
// displays the server serves for the block are `graph:<visual key>` (read-only, kind `graph`).
// Pure (catalog.test.ts).

import { BE_SPEC, isBeView, type BeView } from './boardModel';
import { graphCatalogKey } from '../blockVisuals';
import { isForeignControl } from '../deviceLayoutBoard';
import { controlCells } from './layoutPlacement';
import type { BlockVisual, DeviceLayout, EnumParam, NamedParam } from '../types';

export type BeKind = 'cont' | 'toggle' | 'select' | 'eq' | 'action' | 'meter' | 'wave' | 'graph';

export const CONT_VIEWS: readonly BeView[] = ['knob', 'fader', 'slider', 'number'];
export const TOG_VIEWS: readonly BeView[] = ['button', 'switch'];

export interface BeCtl {
  key: string;
  kind: BeKind;
  label: string;
  /** Parameter id; negative for block-level entries (eq −1, bypass −2, meter −3, wave −4, graphs −10, −11, …). */
  id: number;
  /** Default view and its default size in cells. */
  view: BeView;
  views: readonly BeView[];
  w: number;
  h: number;
  /** Graph entries: the served display (roles are param ids; values reach the tile through the host). */
  visual?: BlockVisual;
  /** The served EQ visuals the eq tile draws, one per style view (roles are param ids). */
  visuals?: readonly BlockVisual[];
  /** Served meter symbol; selects this telemetry stream, never an unrelated block meter. */
  meterParamName?: string;
  /** Set when the server added this param for F-17/F-18 only: an old Default board did not have it
   *  (boardSeeds `previousSeeds` ignores these when it recognises an untouched pre-M3 default). */
  admitted?: 'floatRow' | 'meter';
  /** A height FLOOR in cells for this control (a response graph needs its frequency axis). */
  minH?: number;
  /** An `action` (a layout pseudo-button) that presses a real parameter: the pin/drop target is this id. */
  boundParamId?: number;
}

export interface CatalogInput {
  layout?: DeviceLayout | null;
  effectId?: number | null;
  params: readonly Pick<NamedParam, 'id' | 'name' | 'admitted'>[];
  enums: readonly Pick<EnumParam, 'id' | 'name' | 'options' | 'admitted'>[];
  /** Number of EQ bands; > 0 adds the EQ graph. */
  eqBandCount?: number;
  eqTitle?: string;
  /** EQ style views the block serves besides the plain (its input / output EQ, a PEQ): the eq tile's
   *  View list, same footprint. Empty = the plain `eq` view only. */
  eqViews?: readonly BeView[];
  /** Parameter ids shown elsewhere (e.g. by the cab picker) and left out here. */
  hideIds?: readonly number[];
  /** Level meters the block reports; the first one names the meter entry. */
  monitors?: readonly { role: string }[];
  /** The block has live loop waveform data (looper). */
  hasWave?: boolean;
  /** Read-only graph displays served for the block (cap `blockVisuals`). */
  visuals?: readonly BlockVisual[];
}

const entry = (key: string, kind: BeKind, label: string, id: number, view: BeView, views: readonly BeView[]): BeCtl => ({
  key,
  kind,
  label,
  id,
  view,
  views,
  w: BE_SPEC[view].w,
  h: BE_SPEC[view].h
});

/** Label of the meter entry for a monitor role. */
export function meterLabel(role: string | undefined): string {
  return role === 'gainReduction' ? 'Gain Reduction' : role === 'vu' ? 'VU' : 'Meter';
}

/** First id of the graph entries (−10, −11, … in served order). */
export const GRAPH_ID_BASE = -10;

/** Build the catalog. Order: EQ, graph displays, continuous params, enums (two options or fewer = toggle,
 *  else select), bypass, meter, loop waveform. */
export function buildCatalog(input: CatalogInput): BeCtl[] {
  const hidden = new Set(input.hideIds ?? []);
  const out: BeCtl[] = [];
  const meterParams = new Map<number, string>();
  /** The declared widget size of the layout control that stamps this key (M4a `size`), in slots. */
  const declared = new Map<string, { w: number; h: number }>();
  const owner = { family: input.layout?.family, effectId: input.effectId };
  for (const page of input.layout?.pages ?? []) {
    for (const ctl of [...(page.pageControls ?? []), ...(page.rows ?? []).flatMap((row) => row.controls ?? [])]) {
      if (ctl.widget === 'meter' && ctl.paramId != null && !isForeignControl(ctl, owner)) {
        meterParams.set(ctl.paramId, ctl.paramName ?? '');
      }
      if (ctl.size && !isForeignControl(ctl, owner)) {
        const keys = ctl.paramId != null ? [`k${ctl.paramId}`, `e${ctl.paramId}`] : ctl.graphKey ? [graphCatalogKey(ctl.graphKey)] : [];
        for (const key of keys) if (!declared.has(key)) declared.set(key, ctl.size);
      }
    }
  }
  const meter = (key: string, id: number, label: string, admitted?: 'floatRow' | 'meter'): BeCtl => ({
    ...entry(key, 'meter', label, id, 'meter', ['meter']), meterParamName: meterParams.get(id), ...(admitted ? { admitted } : {})
  });
  if ((input.eqBandCount ?? 0) > 0 || (input.eqViews?.length ?? 0) > 0) {
    // The eq tile's views: the block's own EQ plus the styles it serves (Input EQ / Output EQ / PEQ), the
    // same footprint for all of them. The first one is the default.
    const views: BeView[] = [...new Set<BeView>([...(input.eqBandCount ?? 0) > 0 ? (['eq'] as BeView[]) : [], ...(input.eqViews ?? []).filter(isBeView)])];
    const eq = entry('eq', 'eq', input.eqTitle || 'EQ', -1, 'eq', views);
    // the served eq visuals themselves: the board drops their band controls and maps each band to its style
    const eqVisuals = (input.visuals ?? []).filter((v) => v.kind === 'eq');
    out.push({ ...eq, ...(views.length ? { view: views[0]! } : {}), ...(eqVisuals.length ? { visuals: eqVisuals } : {}) });
  }
  // A response graph is never drawn under 4 cells: below that BeGraph drops its x/y ticks (no frequency
  // axis). The layout's declared size still wins above it (F-04). EQ visuals are not graph entries: the eq
  // tile draws every served EQ (its style views), so no read-only twin of the same EQ enters the catalog.
  (input.visuals ?? []).filter((v) => v.kind !== 'eq').forEach((v, i) => out.push({ ...entry(graphCatalogKey(v.key), 'graph', v.title, GRAPH_ID_BASE - i, 'graph', ['graph']), visual: v, ...(v.kind === 'response' ? { minH: 4 } : {}) }));
  for (const p of input.params) {
    if (p.id == null || hidden.has(p.id)) continue;
    out.push(meterParams.has(p.id) ? meter(`k${p.id}`, p.id, p.name, p.admitted) : { ...entry(`k${p.id}`, 'cont', p.name, p.id, 'knob', CONT_VIEWS), ...(p.admitted ? { admitted: p.admitted } : {}) });
  }
  for (const e of input.enums) {
    if (hidden.has(e.id)) continue;
    if (meterParams.has(e.id)) { out.push(meter(`e${e.id}`, e.id, e.name, e.admitted)); continue; }
    const tog = e.options.length <= 2;
    out.push({ ...(tog ? entry(`e${e.id}`, 'toggle', e.name, e.id, 'button', TOG_VIEWS) : entry(`e${e.id}`, 'select', e.name, e.id, 'select', ['select'])), ...(e.admitted ? { admitted: e.admitted } : {}) });
  }
  out.push(entry('bypass', 'action', 'Bypass', -2, 'action', ['action']));
  // WS-3: the Cab page's two picker tiles (the recipe places them; the card opens the picker on that
  // slot). Added ONLY when a page carries the recipe's full trigger symbols (see pageRecipes.ts), so a
  // CABINET layout that loses one never strands pickers on "More".
  const triggersRecipe = (names: ReadonlySet<string>): boolean =>
    (names.has('CABINET_DYNACAB_R1') && names.has('CABINET_DYNACAB_R2')) ||
    (names.has('CABINET_BANK1') && names.has('CABINET_BANK2') && names.has('CABINET_LENGTH1') && names.has('CABINET_PROXIMITY1'));
  const cabRecipe = (input.layout?.pages ?? []).some((pg) =>
    triggersRecipe(new Set([...(pg?.pageControls ?? []), ...(pg?.rows ?? []).flatMap((r) => r?.controls ?? [])].map((c) => c?.paramName || '')))
  );
  if (input.layout?.family === 'CABINET' && cabRecipe) {
    out.push(entry('picker1', 'action', 'Pick Cab 1', -5, 'action', ['action']));
    out.push(entry('picker2', 'action', 'Pick Cab 2', -6, 'action', ['action']));
  }
  const mon = input.monitors?.[0];
  if (mon) out.push(entry('meter', 'meter', meterLabel(mon.role), -3, 'meter', ['meter']));
  if (input.hasWave) out.push(entry('wave', 'wave', 'Loop', -4, 'wave', ['wave']));
  // F-04: a control the layout stamps with a size keeps it (in cells, clamped to its own view), so a
  // GEQ band is one slot wide and the Cab curve is one slot tall instead of the generic BE_SPEC footprint.
  // Sizing goes through the LEGACY `controlCells`: the catalog is shared with the frozen legacy builder, whose
  // stored-default recognition needs the pre-WP10 minimums (legacyMinimums.ts). The source path draws its own
  // projected cells and sizes its band extras with the live BE_SPEC (sourceBoard.ts `sourceCells`).
  return out.map((c) => {
    const s = declared.get(c.key);
    if (!s) return c;
    const cells = controlCells({ size: s }, c.view, c.minH);
    return { ...c, w: cells.w, h: cells.h };
  });
}

/** Allowed views per key, for normalizeBoard's `viewsByKey`. */
export function viewsByKey(catalog: readonly BeCtl[]): Map<string, readonly BeView[]> {
  return new Map(catalog.map((c) => [c.key, c.views]));
}
