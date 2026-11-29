// EQ styles of the Block Editor's eq tile: the same footprint, one rendering per served EQ. Every `kind: 'eq'`
// visual the server sends is a style of this tile — the amp's Input EQ and Output EQ, a PEQ / GEQ (both serve
// the key `eq`, the block's own plain view), a Drive's Graphic EQ, a reverb's / delay's own EQ. This module
// reads the served visuals into board view variants plus editable EQ bands (roles are param ids, resolved
// against the live parameters and enums), so the tile can switch style without moving or resizing, and the
// four render styles (curve / curve + faders / faders / knobs) apply to every one of them. Pure (eqStyles.test.ts).

import type { EQBand } from '../EQGraph.svelte';
import type { BlockVisual, EnumParam, NamedParam } from '../types';
import { shapeFromLabel, slopeFromLabel } from '../eq';
import { estimatedBandCenters, graphicBandQ } from '../eqResponse';
import { paramValue } from '../format';
import type { BeView } from './boardModel';

/** Which served EQ a tile shows: the block's own (`eq`: PEQ, GEQ, Drive), the amp's input / output, or
 *  another block EQ (reverb / delay) drawn as a band view. */
export type EqStyle = 'own' | 'input' | 'output' | 'peq';

/** Board view of each style. All four share `BE_SPEC`'s eq footprint. */
export const EQ_STYLE_VIEW: Readonly<Record<EqStyle, BeView>> = {
  own: 'eq',
  input: 'eqIn',
  output: 'eqOut',
  peq: 'eqPeq'
};

/** The style a served visual's key names: `eq` is the block's own plain view; an input/output key its own;
 *  every other served EQ (a reverb / delay EQ) draws its bands on the same tile. */
export function eqStyleForKey(key: string): EqStyle {
  const k = key.toLowerCase();
  if (k === 'eq') return 'own';
  if (k.includes('input')) return 'input';
  if (k.includes('output')) return 'output';
  return 'peq';
}

/** The style a view renders, if it is one of the eq style views. */
export function eqStyleOfView(view: BeView): EqStyle | null {
  for (const [style, v] of Object.entries(EQ_STYLE_VIEW) as [EqStyle, BeView][]) if (v === view) return style;
  return null;
}

/** The style a served EQ visual is. Any visual of kind `eq` claims one: the server only sends an eq visual
 *  for a block that has that EQ, so it is always drawn by the eq tile. */
export function eqStyleForVisual(visual: BlockVisual): EqStyle | null {
  return visual.kind === 'eq' ? eqStyleForKey(visual.key) : null;
}

/**
 * The tile view a layout's eq graph slot names, or null when the slot belongs to another visual (a dynamics
 * curve, an LFO, a filter response — `resolveControl` keeps those as read-only graphs). The keys are the
 * `graphKey`s the codec normalises the device tokens to.
 */
export function eqViewForKey(key: string | null | undefined): BeView | null {
  switch ((key ?? '').toLowerCase()) {
    case 'eq':
      return 'eq';
    case 'inputeq':
      return 'eqIn';
    case 'outputeq':
      return 'eqOut';
    case 'peq':
    case 'reverbeq':
    case 'delayeq':
      return 'eqPeq';
    default:
      return null;
  }
}

/**
 * A visual's role ids as the tile's bands: live params for gain / frequency / Q, the band's fixed centre
 * (graphic EQ), and the curve shape from the band's type enum (parametric EQ). The codec's per-band shape
 * table (`shapes`, indexed by the TYPE enum's value) wins; an older server without it falls back to the
 * band's TYPE label. A graphic EQ without exact centres gets even log-spaced estimates and a nominal Q
 * from the band spacing × Master Q.
 */
export function eqBandsFromVisual(
  visual: BlockVisual,
  params: readonly NamedParam[],
  enums: readonly EnumParam[] = []
): EQBand[] {
  const paramById = new Map(params.filter((p) => p.id != null).map((p) => [p.id as number, p]));
  const enumById = new Map(enums.map((e) => [e.id, e]));
  const calibrated = visual.mode === 'graphic';
  const count = visual.bands?.length ?? 0;
  const out = (visual.bands ?? []).flatMap((band, index) => {
    const gain = band.gain != null ? paramById.get(band.gain) : undefined;
    const freq = band.freq != null ? paramById.get(band.freq) : undefined;
    const q = band.q != null ? paramById.get(band.q) : undefined;
    if (!gain && !freq) return [];
    const type = band.type != null ? enumById.get(band.type) : undefined;
    const label = type?.options.find((option) => option.value === type.value)?.label;
    // Side-less labels ("Shelving", "Blocking") resolve by the band's side: earlier bands are the low end.
    const side = band.side ?? (index < count / 2 ? 'low' : 'high');
    const fromTable = type ? band.shapes?.[type.value] : undefined;
    const shape = fromTable ?? (label ? shapeFromLabel(label, side === 'low') : (band.shape ?? 'bell'));
    // A cut's slope: the dB/oct at the current SLOPE enum ordinal, else parsed from its label.
    const slopeEnum = band.slope != null ? enumById.get(band.slope) : undefined;
    const slopeLabel = slopeEnum?.options.find((option) => option.value === slopeEnum.value)?.label;
    const slopeDbPerOct = band.slopeDbPerOct?.[slopeEnum?.value ?? -1] ?? slopeFromLabel(slopeLabel);
    const entry: EQBand = { key: band.key, shape };
    if (gain) entry.gain = gain;
    if (freq) entry.freq = freq;
    if (q) entry.q = q;
    if (band.centerHz != null) entry.centerHz = band.centerHz;
    if (band.centerEstimated) entry.centerEstimated = true;
    if (band.label) entry.label = band.label;
    if (slopeDbPerOct != null) entry.slopeDbPerOct = slopeDbPerOct;
    return [entry];
  });
  if (calibrated) {
    // A named bank (no frequency in the captions) gets even log spacing, and every band without its own Q
    // a nominal one from the spacing, scaled by the visual's Master Q. Live values: a knob move only updates
    // `norm` (`value` is the last read), so the centres and the scale come from `paramValue`.
    const estimated = estimatedBandCenters(out.length);
    out.forEach((band, i) => {
      if (band.centerHz == null && band.freq == null && estimated[i] != null) {
        band.centerHz = estimated[i];
        band.centerEstimated = true;
      }
    });
    const centers = out.map((band) => band.centerHz ?? (band.freq ? paramValue(band.freq) : 0));
    const masterQ = visual.qScale != null ? paramById.get(visual.qScale) : undefined;
    const scale = masterQ ? paramValue(masterQ) : 1;
    out.forEach((band, i) => {
      if (!band.q) band.qValue = graphicBandQ(centers, i, scale);
    });
  }
  return out;
}

/** Whether a served EQ's on/off enum is on: an ordinal in `enable.off` dims the curve. No enum known → on. */
export function eqEnabled(visual: BlockVisual, enums: readonly EnumParam[] = []): boolean {
  const enable = visual.enable;
  if (!enable) return true;
  const option = enums.find((e) => e.id === enable.param);
  return option ? !enable.off.includes(option.value) : true;
}

export interface EqStyleData {
  style: EqStyle;
  view: BeView;
  /** The served visual's title ("Input EQ", "Output EQ", "EQ", …). */
  title: string;
  bands: EQBand[];
  /** Vertical range of the drawing: a graphic EQ is ±12 dB, a parametric one ±20 dB. */
  gainRange: number;
  /** False when the served on/off enum says the EQ is off (the curve is dimmed). */
  enabled: boolean;
}

/**
 * One entry per served EQ view, in the server's order, each with its editable bands. A key that names no
 * style (`eq`) is the block's own plain view; the amp's Input / Output EQ are their own; every other served
 * EQ is a band view. Two visuals may claim the SAME view (a reverb serving both `eq` and `reverbEq` is an
 * `eqPeq` twice): the richer one wins (more bands), the earlier one on a tie — so a style never silently
 * disappears behind a poorer twin. A visual whose roles resolve to no band is not offered.
 */
export function eqStylesFromVisuals(
  visuals: readonly BlockVisual[] | undefined,
  params: readonly NamedParam[],
  enums: readonly EnumParam[] = []
): EqStyleData[] {
  const out: EqStyleData[] = [];
  const at = new Map<BeView, number>();
  for (const visual of visuals ?? []) {
    const style = eqStyleForVisual(visual);
    if (!style) continue;
    const view = EQ_STYLE_VIEW[style];
    const bands = eqBandsFromVisual(visual, params, enums);
    if (!bands.length) continue;
    const entry: EqStyleData = { style, view, title: visual.title, bands, gainRange: visual.mode === 'graphic' ? 12 : 20, enabled: eqEnabled(visual, enums) };
    const index = at.get(view);
    // Strictly more bands replaces; fewer never does; a tie keeps the earlier (the server's order).
    if (index == null) {
      at.set(view, out.length);
      out.push(entry);
    } else if (bands.length > out[index]!.bands.length) out[index] = entry;
  }
  return out;
}
