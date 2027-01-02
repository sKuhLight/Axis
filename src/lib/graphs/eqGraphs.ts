// Frequency-response graphs for every block that has one.
//
// The device editor draws a response curve on a handful of pages — the amp's Input EQ and Speaker
// pages, the Filter block, the Reverb EQ page, the compressor's Sidechain page, Multitap EQ, Plex
// Filter, PEQ, the global output EQs. ForgeFX already tells us WHERE: the served DeviceLayout marks
// those slots as `{ widget: 'graph', rawWidget: 'graph4' | 'graph_filter' | … }` on the owning page.
// This module answers WHAT to draw there, by reading the graph page's own controls.
//
// Binding is by ForgeFX param SYMBOL (`DISTORT_INEQFREQ`), never by a param id or a display label:
//   - ids are family-scoped AND shift with the block's type/model, so a hardcoded id table would
//     mis-address the moment a variant changes (see the warning in eq.ts);
//   - display labels are not unique within a block and differ between families.
// The layout carries `paramName` → `paramId` for its own variant, so a symbol resolves to the
// device-true id for THIS block, and that id resolves to the live param. A group whose params aren't
// live is skipped, so a variant that lacks a band simply loses that band rather than half-drawing it.
//
// The tables below are deliberately explicit rather than derived from the symbol spelling: the amp's
// speaker resonance symbols (`SPKRLFREQ` / `SPKRLFQ`) do not tokenize, and a band's shape needs an
// explicit binding to its type enum anyway. Each row reads like one row of the device's own page.

import { type EQBand, type EQShape, geqBandsFromLayout, orderFromLabel, shapeFromLabel } from './eq';
import { isGainless } from './filterResponse';
import type { DeviceLayout, EnumParam, LayoutControl, NamedParam } from '$lib/api/types';
import { graphKind } from '$lib/device/deviceWidgets';

/** One graph and the pages that show it. A block can have several (the amp draws a different curve on
 *  Input EQ than on Speaker) and one graph can appear on several pages (the Filter block repeats its
 *  curve on Filter / LFO / Modulation). */
export interface EqGraphSpec {
  /** Stable graph key. The first graph keeps the historical `eq`. */
  key: string;
  /** Layout page indices that show this graph. */
  pages: number[];
  title: string;
  gainRange: number;
  bands: EQBand[];
  /** The amp's Speaker page: the device can compute this curve itself, from a stored shape per speaker
   *  that `bands` only approximate (see SpeakerGraph.svelte). */
  speaker?: boolean;
}


interface BandSpec {
  freq: string;
  gain: string;
  q?: string;
  /** Type-enum symbol; its selected option label picks the curve shape. */
  type?: string;
  /** The band's type IS the block's own type. That selector is served as the block type, not as a page
   *  control or an enum, so its label comes from `blockTypeName`. */
  typeIsBlockType?: boolean;
  /** Order-enum symbol: cascades the whole filter, whatever its type. */
  order?: string;
  /** Slope-enum symbol: the steepness of a cut only. Such a band swaps its Q knob for the slope when it
   *  becomes a cut, so the (still served) Q value no longer applies. */
  slope?: string;
  /** Low-side band of a side-agnostic type family (PEQ) — see shapeFromLabel. */
  lowSide?: boolean;
}

const series = <T>(n: number, f: (i: number) => T): T[] => Array.from({ length: n }, (_, k) => f(k + 1));

const BAND_GROUPS: BandSpec[] = [
  // Amp — Input EQ (one sweepable typed band) and Speaker (LF + HF resonance bells).
  { freq: 'DISTORT_INEQFREQ', q: 'DISTORT_INEQQ', gain: 'DISTORT_INEQGAIN', type: 'DISTORT_INEQTYPE' },
  { freq: 'DISTORT_SPKRLFREQ', q: 'DISTORT_SPKRLFQ', gain: 'DISTORT_SPKRLFGAIN' },
  { freq: 'DISTORT_SPKRHFREQ', q: 'DISTORT_SPKRHFQ', gain: 'DISTORT_SPKRHFGAIN' },
  // Blocks with a single typed band beside their graph.
  { freq: 'FILTER_FREQ', q: 'FILTER_Q', gain: 'FILTER_GAIN', typeIsBlockType: true, order: 'FILTER_ORDER' },
  { freq: 'PLEX_FILTERFREQ', q: 'PLEX_FILTERQ', gain: 'PLEX_FILTERGAIN', type: 'PLEX_FILTERTYPE' },
  { freq: 'MULTITAP_FREQ', q: 'MULTITAP_Q', gain: 'MULTITAP_GAIN', type: 'MULTITAP_FILTER_TYPE' },
  { freq: 'COMP_FREQ', q: 'COMP_Q', gain: 'COMP_GAIN', type: 'COMP_EQTYPE' },
  // Reverb EQ — two peaking bands between the cuts.
  ...series(2, (i) => ({ freq: `REVERB_FREQ${i}`, q: `REVERB_Q${i}`, gain: `REVERB_GAIN${i}` })),
  // PEQ — five typed bands; 1-2 are the low side, 4-5 the high side (matches the device's own layout).
  ...series(5, (i) => ({
    freq: `PEQ_FREQ${i}`,
    q: `PEQ_Q${i}`,
    gain: `PEQ_GAIN${i}`,
    type: `PEQ_TYPE${i}`,
    lowSide: i <= 2,
    slope: i === 1 ? 'PEQ_LOWSLOPE' : i === 5 ? 'PEQ_HIGHSLOPE' : undefined
  })),
  // The two global output EQs — five untyped peaking bands each.
  ...[1, 2].flatMap((eq) =>
    series(5, (i) => ({
      freq: `GLOBAL_EQ${eq}_FREQ${i}`,
      q: `GLOBAL_EQ${eq}_Q${i}`,
      gain: `GLOBAL_EQ${eq}_GAIN${i}`
    }))
  )
];

/** Standalone cut knobs on a graph page (no gain, no Q of their own). First-order unless the page has
 *  a slope dropdown for them. */
const CUTS: { sym: string; shape: 'lowcut' | 'highcut'; slope?: string; analog?: boolean }[] = [
  { sym: 'DISTORT_HPFREQ', shape: 'lowcut' },
  { sym: 'DISTORT_HICUT', shape: 'highcut' },
  { sym: 'DISTORT_XFHPF', shape: 'lowcut', analog: true },
  { sym: 'DISTORT_XFLPF', shape: 'highcut', analog: true },
  { sym: 'FILTER_LOWCUT', shape: 'lowcut' },
  { sym: 'FILTER_HICUT', shape: 'highcut' },
  { sym: 'REVERB_LOWCUT', shape: 'lowcut', slope: 'REVERB_LOWSLOPE' },
  { sym: 'REVERB_HICUT', shape: 'highcut', slope: 'REVERB_HIGHSLOPE' },
  { sym: 'MULTITAP_LOWCUT', shape: 'lowcut', slope: 'MULTITAP_LOWSLOPE' },
  { sym: 'MULTITAP_HIGHCUT', shape: 'highcut', slope: 'MULTITAP_HIGHSLOPE' },
  { sym: 'COMP_LOWCUT', shape: 'lowcut' },
  { sym: 'COMP_HIGHCUT', shape: 'highcut' }
];

const pageControls = (pg: { rows?: { controls?: LayoutControl[] }[] }): LayoutControl[] =>
  (pg.rows ?? []).flatMap((r) => r.controls ?? []);

const hasFreqGraph = (ctls: LayoutControl[]): boolean =>
  // "log-frequency response curve" is one entry in the shared graph vocabulary (`deviceWidgets.ts`),
  // not a token list of this module's own. The device's other graph kinds (LFO, ADSR, cab align,
  // tremolo, phaser, RTA, megatap, modifier) plot something else and resolve to no graph here.
  ctls.some((c) => c.widget === 'graph' && graphKind(c.rawWidget) === 'freq');

/** The official editor plots every one of these graphs on ±20 dB, whatever the gain knob's own range. */
const PAGE_GRAPH_RANGE = 20;

/** Bands of one graph page, in device order: typed/peaking groups first, then the page's cut knobs. */
function bandsOnPage(
  ctls: LayoutControl[],
  allCtls: LayoutControl[],
  params: NamedParam[],
  enums: EnumParam[],
  blockTypeName: string | null | undefined
): EQBand[] {
  // A band is on this page when its FREQUENCY knob is; its gain / Q / order may sit on another page
  // (the Filter block's Modulation page repeats the graph with only the frequency beside it).
  const onPage = new Set(ctls.map((c) => c.paramName));
  const idOf = new Map<string, number>();
  for (const c of allCtls) if (c.paramName && c.paramId != null) idOf.set(c.paramName, c.paramId);
  const byId = new Map(params.filter((p) => p.id != null).map((p) => [p.id as number, p]));
  const enumById = new Map(enums.map((e) => [e.id, e]));
  const param = (sym: string | undefined): NamedParam | undefined => {
    const id = sym == null ? undefined : idOf.get(sym);
    return id == null ? undefined : byId.get(id);
  };
  const labelOf = (sym: string | undefined): string | undefined => {
    const en = enumById.get(idOf.get(sym ?? '') ?? -1);
    return en?.options.find((o) => o.value === en.value)?.label;
  };

  const out: EQBand[] = [];
  for (const spec of BAND_GROUPS) {
    const freq = onPage.has(spec.freq) ? param(spec.freq) : undefined;
    const gain = param(spec.gain);
    if (!freq) continue; // this group isn't on this page, or isn't live for this variant
    const typeLabel = spec.typeIsBlockType ? (blockTypeName ?? undefined) : labelOf(spec.type);
    const shape = shapeFromLabel(typeLabel, spec.lowSide ?? false); // untyped → bell
    // The AM4's Low-Pass / Band-Pass / High-Pass / Notch pages carry no Gain knob, and need none.
    if (!gain && !isGainless(shape)) continue;
    const isCut = shape === 'lowcut' || shape === 'highcut';
    out.push({
      key: spec.freq,
      freq,
      gain,
      q: isCut && spec.slope ? undefined : param(spec.q),
      shape,
      order: orderFromLabel(labelOf(spec.order ?? (isCut ? spec.slope : undefined))) ?? 2
    });
  }
  for (const cut of CUTS) {
    const freq = onPage.has(cut.sym) ? param(cut.sym) : undefined;
    if (!freq) continue;
    out.push({
      key: cut.sym,
      freq,
      shape: cut.shape,
      analog: cut.analog,
      order: orderFromLabel(labelOf(cut.slope)) ?? 1,
      off: freq.norm != null && (cut.shape === 'lowcut' ? freq.norm <= 0.0005 : freq.norm >= 0.9995)
    });
  }
  return out;
}

/** Every frequency-response graph this block should draw, in page order. */
export function deriveEqGraphs(input: {
  layout: DeviceLayout | null | undefined;
  params: NamedParam[];
  enums: EnumParam[];
  pack: string | null | undefined;
  blockTypeName: string | null | undefined;
}): EqGraphSpec[] {
  const { layout, params, enums, pack, blockTypeName } = input;
  const pages = layout?.pages ?? [];
  const allCtls = pages.flatMap(pageControls);
  const out: EqGraphSpec[] = [];

  for (let i = 0; i < pages.length; i++) {
    const ctls = pageControls(pages[i]);
    if (!hasFreqGraph(ctls)) continue;
    const bands = bandsOnPage(ctls, allCtls, params, enums, blockTypeName);
    if (!bands.length) continue;
    // The Filter block repeats one curve across Filter / LFO / Modulation — same bands, one widget.
    const sig = bands.map((b) => b.key).join(',');
    const same = out.find((g) => g.bands.map((b) => b.key).join(',') === sig);
    if (same) {
      same.pages.push(i);
      continue;
    }
    out.push({
      key: out.length ? `eq${out.length + 1}` : 'eq',
      pages: [i],
      title: pages[i].name?.trim() || 'EQ',
      gainRange: PAGE_GRAPH_RANGE,
      bands,
      ...(bands.some((b) => b.key === 'DISTORT_SPKRLFREQ') && { speaker: true })
    });
  }
  if (out.length) return out;

  // Graphic EQs have no graph slot on the device — Axis adds one anyway, over the same fixed-frequency
  // bands the fader bank uses. Kept for GEQ blocks only (the amp's built-in output EQ shows the bank).
  if (pack === 'Geq') {
    const byId = new Map(params.filter((p) => p.id != null).map((p) => [p.id as number, p]));
    const bands: EQBand[] = geqBandsFromLayout(layout)
      .map((b) => ({ key: `g${b.paramId}`, gain: byId.get(b.paramId), centerHz: b.hz, shape: 'bell' as const }))
      .filter((b) => !!b.gain);
    if (bands.length) {
      // Sit on whichever page carries the band row, so a `label` slot there resolves to the graph.
      const bandId = bands[0].gain?.id;
      const at = pages.findIndex((pg) => pageControls(pg).some((c) => c.paramId === bandId));
      return [{ key: 'eq', pages: [Math.max(0, at)], title: blockTypeName || 'Graphic EQ', gainRange: 12, bands }];
    }
  }
  return [];
}
