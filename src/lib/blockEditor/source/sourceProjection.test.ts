// WP10 Stage 4a: the source projection against the REAL served fixtures.
//
// Every expected cell comes from the plan §3 tables — which were hand-computed from the source px rects —
// never from the projection under test. Where a cell depends on the footprint-growth rule the source
// arithmetic is written above the assertion.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { BlockParams, EditorOccurrenceGeometry, LayoutControl, LayoutPage } from '../../types';
import {
  isCompletePage,
  parseLayoutSource,
  parseOccurrenceGeometry,
  parsePageGeometry,
  PROJECTION_VERSION,
  UX,
  UY,
} from './sourceGeometry';
import { projectPage, viewOf, type PageProjection, type ProjectedOccurrence } from './sourceProjection';

const FIXTURES = fileURLToPath(new URL('./__fixtures__/', import.meta.url));
const load = (rel: string): BlockParams => JSON.parse(readFileSync(join(FIXTURES, rel), 'utf8')) as BlockParams;

/** All controls of a page, rows then page-level, in document order. */
function controlsOf(page: LayoutPage): LayoutControl[] {
  return [...(page.rows ?? []).flatMap((row) => row.controls ?? []), ...(page.pageControls ?? [])];
}

function pageOf(data: BlockParams, name: string): LayoutPage {
  const page = data.layout?.pages.find((p) => p.name === name);
  if (!page) throw new Error(`page ${name} not found`);
  return page;
}

/** The page and its projection; the fixture pages used below all carry complete geometry. */
function project(data: BlockParams, name: string): { page: LayoutPage; projection: PageProjection } {
  const page = pageOf(data, name);
  const projection = projectPage(page);
  if (!projection) throw new Error(`page ${name} did not project`);
  return { page, projection };
}

/** The occurrence of the first control matching `match`, by its stamped oid. */
function found(
  page: LayoutPage,
  projection: PageProjection,
  match: (control: LayoutControl, occurrence: EditorOccurrenceGeometry) => boolean,
): ProjectedOccurrence {
  const control = controlsOf(page).find((c) => c.geo && match(c, c.geo));
  if (!control?.oid) throw new Error('control not found');
  const occurrence = projection.occurrences.find((o) => o.oid === control.oid);
  if (!occurrence) throw new Error(`occurrence ${control.oid} not projected`);
  return occurrence;
}

const byParam = (paramName: string) => (control: LayoutControl) => control.paramName === paramName;
const byRaw = (rawWidget: string) => (control: LayoutControl) => control.rawWidget === rawWidget;

/** `[x, y, w, h]` of an occurrence's cell rect, or null. */
const cell = (occurrence: ProjectedOccurrence): [number, number, number, number] | null =>
  occurrence.rect ? [occurrence.rect.x, occurrence.rect.y, occurrence.rect.w, occurrence.rect.h] : null;

const overlaps = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }): boolean =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

// ── AMP Ideal (FM3 `distort-amp-ideal-fw12`, LAYOUT_AMP_MIXER2) ──
// Origin 305/22, pitch 85/210 → sxP 42.5, sy 70; mixer gx0M = round((1094 − 305)/42.5) = 19.

describe('AMP Ideal', () => {
  const ideal = load('fm3/distort-amp-ideal-fw12.json');
  const { page, projection } = project(ideal, 'Ideal');
  const at = (paramName: string) => cell(found(page, projection, byParam(paramName)));

  it('places the row-0 knobs', () => {
    expect(at('DISTORT_DRIVE')).toEqual([0, 0, 2, 2]); // 305,22,83,136 → 0..2 × 0..2
    expect(at('DISTORT_MASTER')).toEqual([16, 0, 2, 2]); // 985 − 305 = 680 → round(680/42.5) = 16
  });

  it('edge-snaps the compact toggles (h=1) above the row-1 knobs', () => {
    expect(at('DISTORT_BOOST')).toEqual([0, 2, 2, 1]); // 305,162,83,55 → y round(140/70)=2 .. round(195/70)=3
    expect(at('DISTORT_FAT')).toEqual([6, 2, 2, 1]); // 560,162 → x round(255/42.5)=6
    expect(at('DISTORT_BRIGHT')).toEqual([8, 2, 2, 1]); // 645,162 → x round(340/42.5)=8
  });

  it('places the row-1 knobs at y=3', () => {
    expect(at('DISTORT_TRIM')).toEqual([0, 3, 2, 2]); // 305,232 → y round(210/70)=3 .. round(346/70)=5
    expect(at('DISTORT_HITREBLE')).toEqual([6, 3, 2, 2]);
    expect(at('DISTORT_BRIGHTCAP')).toEqual([8, 3, 2, 2]);
  });

  it('maps the exact meter to a 10-cell readout', () => {
    expect(at('DISTORT_VPLATEMON')).toEqual([4, 5, 10, 1]); // 465,370,420,20 → x round(160/42.5)=4 .. round(580/42.5)=14
  });

  it('places the mixer region from gx0M 19', () => {
    expect(projection.gx0M).toBe(19);
    expect(at('DISTORT_LEVEL')).toEqual([19, 0, 2, 2]); // 1094 → gx0M
    expect(at('DISTORT_PAN')).toEqual([21, 0, 2, 2]); // 1179 → 19 + round(85/42.5)
    expect(at('DISTORT_INPUTSELECT')).toEqual([19, 3, 2, 1]); // 1094,232,83,85 → h = 3..4
  });

  it('draws the mixer divider as a vdiv w=0', () => {
    expect(projection.dividers).toEqual([{ kind: 'vdiv', rect: { x: 19, y: 0, w: 0, h: 5 } }]);
  });

  it('reserves the fixed buttons as page-level action cells', () => {
    expect(cell(found(page, projection, byParam('DISTORT_BYPASS')))).toEqual([21, 5, 2, 1]);
    expect(cell(found(page, projection, byParam('DISTORT_SCENEIGNORE')))).toEqual([19, 5, 2, 1]);
  });
});

// ── AMP Speaker (FM3 `distort-amp-ideal-fw12`, LAYOUT_MIXER1) ──
// Origin 305/50, pitch 85/180 → sxP 42.5, sy 60; mixer gx0M = round((1179 − 305)/42.5) = 21.

describe('AMP Speaker', () => {
  const speaker = load('fm3/distort-amp-ideal-fw12.json');
  const { page, projection } = project(speaker, 'Speaker');
  const at = (paramName: string) => cell(found(page, projection, byParam(paramName)));

  it('keeps the documented left-column heights 1/2/1/2', () => {
    expect(at('DISTORT_SPKRLFREQ')).toEqual([0, 0, 2, 1]); // 305,30,80,96 → y 0..round(76/60)=1
    expect(at('DISTORT_SPKRLFGAIN')).toEqual([0, 1, 2, 2]); // 305,128 → y round(78/60)=1 .. round(154/60)=3
    expect(at('DISTORT_SPKRLFQ')).toEqual([0, 3, 2, 1]); // 305,206 → y round(156/60)=3 .. round(232/60)=4
    expect(at('DISTORT_XFHPF')).toEqual([0, 4, 2, 2]); // 305,284 → y round(234/60)=4 .. round(342/60)=6
  });

  it('places the graph and the speaker selects', () => {
    expect(cell(found(page, projection, (c) => c.graphKey === 'speaker'))).toEqual([2, 0, 8, 4]);
    expect(at('DISTORT_SPKRMODEL')).toEqual([2, 4, 3, 1]); // 405,284,124,50 → x 2..round(224/42.5)=5
    expect(at('DISTORT_AUTO_SPKR_Z')).toEqual([2, 5, 3, 1]); // 405,345 → y round(295/60)=5
  });

  it('grows Cab Resonance one cell to its source extent', () => {
    // 542,284,80,108 → base x round(237/42.5)=6 .. round(317/42.5)=7 (1 cell), w target round(80/42.5)=2;
    // cell x=7 is free at y 4..5 → grown to 6,4,2,2.
    expect(at('DISTORT_CABRESONANCE')).toEqual([6, 4, 2, 2]);
    expect(at('DISTORT_SPKRBREAKUP')).toEqual([8, 4, 2, 1]);
  });

  it('places the right column at x=10', () => {
    expect(at('DISTORT_SPKRHFREQ')).toEqual([10, 0, 2, 1]); // 745 → round(440/42.5)=10
    expect(at('DISTORT_SPKRHFGAIN')).toEqual([10, 1, 2, 2]);
    expect(at('DISTORT_SPKRHFQ')).toEqual([10, 3, 2, 1]);
    expect(at('DISTORT_XFLPF')).toEqual([10, 4, 2, 2]);
  });

  it('draws the separator as a vdiv at x=13', () => {
    const separator = found(page, projection, byRaw('labelSeperator'));
    expect(separator.decoration).toEqual({ kind: 'vdiv' });
    expect(cell(separator)).toEqual([13, 0, 0, 5]); // 860,25,2,345 → x round(555/42.5)=13, y 0..round(320/60)=5
  });

  it('grows Drive and Motor one row to their source extent', () => {
    // 900,30,80,108 → base y 0..round(88/60)=1 (1 cell), h target round(108/60)=2; row 1 at x14..15 is
    // free (Dynamics starts at y=2) → grown to 14,0,2,2.
    expect(at('DISTORT_SPKRDRIVE')).toEqual([14, 0, 2, 2]);
    expect(at('DISTORT_MOTORDRIVE')).toEqual([16, 0, 2, 2]);
    expect(at('DISTORT_SPKRDYNAMICS')).toEqual([14, 2, 2, 2]);
    expect(at('DISTORT_MDTIME')).toEqual([16, 2, 2, 2]);
    expect(at('DISTORT_SPKRTHUMP')).toEqual([14, 4, 2, 2]);
  });

  it('places the output/monitor cells and the mixer', () => {
    expect(at('DISTORT_OUTPUTTYPE')).toEqual([17, 4, 3, 1]); // 1025,294,124,76 → x 17..round(844/42.5)=20
    expect(at('DISTORT_MDMON')).toEqual([18, 0, 2, 4]); // 1071,25,83,266 → x 18, y 0..4
    expect(at('DISTORT_LEVEL')).toEqual([21, 0, 2, 2]);
    expect(at('DISTORT_PAN')).toEqual([21, 2, 2, 2]); // 1179,185 → y round(135/60)=2 .. round(255/60)=4
  });

  it('has the mixer divider at x=21', () => {
    expect(projection.dividers).toEqual([{ kind: 'vdiv', rect: { x: 21, y: 0, w: 0, h: 5 } }]);
  });
});

// ── AMP Preamp (FM3 `distort-amp-ideal-fw12`, LAYOUT_MIXER2) ──
// Origin 305/50, pitch 85/180 → sxP 42.5, sy 60; mixer gx0M = 19.

describe('AMP Preamp', () => {
  const preamp = load('fm3/distort-amp-ideal-fw12.json');
  const { page, projection } = project(preamp, 'Preamp');
  const at = (paramName: string) => cell(found(page, projection, byParam(paramName)));

  it('maps row 0 columns 0–5 to x 0..10', () => {
    expect(at('DISTORT_BOOST')).toEqual([0, 0, 2, 2]);
    expect(at('DISTORT_PRETUBETYPE')).toEqual([10, 0, 2, 2]); // col 5 → 305 + 5·85 = 730 → round(425/42.5) = 10
  });

  it('leaves the spacer hole at x 12..13, y 0', () => {
    const covers = (o: ProjectedOccurrence) =>
      o.rect != null && o.rect.y === 0 && o.rect.x < 14 && o.rect.x + o.rect.w > 12;
    expect(projection.occurrences.filter(covers)).toEqual([]);
  });

  it('maps row 0 columns 7/8 past the spacer', () => {
    expect(at('DISTORT_HPFREQ')).toEqual([14, 0, 2, 2]); // 900 − 305 = 595 → round(595/42.5) = 14
    expect(at('DISTORT_LPFREQ')).toEqual([16, 0, 2, 2]);
  });

  it('starts row 1 at y=3', () => {
    expect(at('DISTORT_PRESAG')).toEqual([0, 3, 2, 2]); // 305,230 → y round(180/60)=3
  });

  it('draws the three section labels as hdivs h=0', () => {
    const hdiv = (label: string) => {
      const o = found(page, projection, (c) => c.rawWidget === 'sectionLabel' && c.label === label);
      return { decoration: o.decoration, cell: cell(o) };
    };
    expect(hdiv('INPUT BOOST')).toEqual({ decoration: { kind: 'hdiv', label: 'INPUT BOOST' }, cell: [0, 0, 6, 0] });
    expect(hdiv('SATURATION')).toEqual({ decoration: { kind: 'hdiv', label: 'SATURATION' }, cell: [6, 0, 4, 0] });
    // The third source label the codec found at 817,29,251,20 (under y=209): y round(179/60) = 3.
    expect(hdiv('TONESTACK')).toEqual({ decoration: { kind: 'hdiv', label: 'TONESTACK' }, cell: [12, 3, 6, 0] });
  });

  it('places the mixer at x 19/21 and Input Select at 19,3', () => {
    expect(at('DISTORT_LEVEL')).toEqual([19, 0, 2, 2]);
    expect(at('DISTORT_PAN')).toEqual([21, 0, 2, 2]);
    expect(at('DISTORT_INPUTSELECT')).toEqual([19, 3, 2, 1]);
  });
});

// ── mixer origin per template ──

describe('mixer origin', () => {
  it('is 19 / 21 / 17 for MIXER2 / MIXER1 / MIXER3', () => {
    const amp = load('fm3/distort-amp-ideal-fw12.json');
    expect(project(amp, 'Ideal').projection.gx0M).toBe(19); // LAYOUT_AMP_MIXER2
    expect(project(amp, 'Speaker').projection.gx0M).toBe(21); // LAYOUT_MIXER1, M.x 1179
    const chorus = load('axe-fx-iii/chorus.json');
    expect(project(chorus, 'Basic').projection.gx0M).toBe(17); // LAYOUT_MIXER3, M.x 1014
  });

  it('keeps the GEQ mixer at columns 20..24', () => {
    const geq = load('fm3/geq.json');
    const { page, projection } = project(geq, 'Graphic EQ');
    expect(projection.gx0M).toBe(20); // (1094 − 305) / 38.5 = 20.49 → 20
    expect(cell(found(page, projection, (c) => c.paramId === 12))).toEqual([20, 0, 2, 2]);
    expect(cell(found(page, projection, (c) => c.paramId === 11))).toEqual([22, 0, 2, 2]); // 1179
    expect(projection.canvas.cols).toBe(24);
  });

  it('clamps an overflowing mixer and records mixer-shift', () => {
    // The mixer at x 1225 on a 42.5 px unit: raw = round((1225 − 305)/42.5) = round(21.65) = 22, but
    // 3 mixer columns need 18..24 → limit 24 − 2·3 = 18. The clamp shifts it left, with the diagnostic.
    const page = makePage({
      parameters: { x: 305, y: 50, dx: 85, dy: 180, cols: 2, rows: 1 },
      mixer: { x: 1225, y: 50, dx: 85, dy: 180, cols: 3, rows: 1 },
      rows: [[control('P', { x: 305, y: 50, w: 83, h: 136 }, 'parameters', 'knob')]],
      pageControls: [1, 2, 3].map((i) => control(`M${i}`, { x: 1225 + i * 85, y: 50, w: 83, h: 136 }, 'mixer', 'knob')),
    });
    const projection = projectPage(page)!;
    expect(projection.gx0M).toBe(18);
    expect(projection.diagnostics).toContainEqual({ kind: 'mixer-shift', from: 22, to: 18 });
  });
});

// ── P11: side controls ──

describe('side region (P11)', () => {
  it('marks the Cab Align Zoom side-overflow (196..1262 px ≈ 25.1 cells)', () => {
    const cab = load('fm3/cabinet-align-zoom-fw12.json');
    const { page, projection } = project(cab, 'Align');
    const zoom = found(page, projection, (c) => c.label === 'Zoom');
    expect(zoom.reason).toBe('side-overflow');
    expect(zoom.rect).toBeNull();
    expect(projection.origin.x).toBe(305); // stays the parameter origin
    expect(projection.diagnostics).toContainEqual({
      kind: 'side-overflow',
      oid: zoom.oid,
      label: 'Zoom',
    });
  });

  it('projects a fitting side area in place, with the origin at its left edge', () => {
    // Knob 305,50,83,136 + side toggle 196,50,83,136: right edge 388 → round((388 − 196)/42.5) = 5 ≤ 24.
    const page = makePage({
      parameters: { x: 305, y: 50, dx: 85, dy: 180, cols: 4, rows: 1 },
      side: { x: 196, y: 50, w: 83, h: 136 },
      rows: [[control('Main', { x: 305, y: 50, w: 83, h: 136 }, 'parameters', 'knob')]],
      pageControls: [control('Side', { x: 196, y: 50, w: 83, h: 136 }, 'side', 'toggle')],
    });
    const projection = projectPage(page)!;
    expect(projection.origin.x).toBe(196);
    const main = projection.occurrences.find((o) => o.oid === 'T:Main')!;
    const side = projection.occurrences.find((o) => o.oid === 'T:Side')!;
    expect(side.rect).toEqual({ x: 0, y: 0, w: 2, h: 2 }); // 196 − 196 = 0
    expect(main.rect).toEqual({ x: 3, y: 0, w: 2, h: 2 }); // round(109/42.5)=3 .. round(192/42.5)=5
    expect(projection.diagnostics).toEqual([]);
  });

  it('overflows the same page again when a rect pushes it past MAXC', () => {
    const page = makePage({
      parameters: { x: 305, y: 50, dx: 85, dy: 180, cols: 4, rows: 1 },
      side: { x: 196, y: 50, w: 83, h: 136 },
      rows: [[control('Main', { x: 305, y: 50, w: 83, h: 136 }, 'parameters', 'knob')]],
      pageControls: [
        control('Side', { x: 196, y: 50, w: 83, h: 136 }, 'side', 'toggle'),
        control('Wide', { x: 1300, y: 50, w: 83, h: 136 }, 'parameters', 'knob'),
      ],
    });
    const projection = projectPage(page)!;
    expect(projection.origin.x).toBe(305);
    expect(projection.occurrences.find((o) => o.oid === 'T:Side')!.reason).toBe('side-overflow');
    expect(projection.occurrences.find((o) => o.oid === 'T:Main')!.rect).toEqual({ x: 0, y: 0, w: 2, h: 2 });
  });

  it('measures mixer rects at the mixer scale (P11)', () => {
    // Parameters pitch 50 px (25 px/cell) and a WIDE mixer pitch 400 px (200 px/cell): the last mixer rect at
    // 983 px is 31.5 parameters-cells away from the side area (would overflow) but only 14.4 mixer-cells.
    const page = makePage({
      parameters: { x: 305, y: 50, dx: 50, dy: 180, cols: 4, rows: 1 },
      mixer: { x: 500, y: 50, dx: 400, dy: 180, cols: 2, rows: 1 },
      side: { x: 196, y: 50, w: 83, h: 136 },
      rows: [
        [control('Main', { x: 305, y: 50, w: 83, h: 136 }, 'parameters', 'knob')],
        [control('M1', { x: 500, y: 50, w: 83, h: 136 }, 'mixer', 'knob'), control('M2', { x: 900, y: 50, w: 83, h: 136 }, 'mixer', 'knob')],
      ],
      pageControls: [control('Side', { x: 196, y: 50, w: 83, h: 136 }, 'side', 'toggle')],
    });
    const projection = projectPage(page)!;
    expect(projection.origin.x).toBe(196);
    expect(projection.gx0M).toBe(12); // round((500 − 196)/25)
    // M2 at 900: 12 + round(400/200) = 14; 83 px at 200 px/cell is under half a cell → clamped to one
    expect(projection.occurrences.find((o) => o.oid === 'T:M2')!.rect).toEqual({ x: 14, y: 0, w: 1, h: 2 });
  });

  it('ignores header-owned fixed buttons when deciding whether the side area fits (P11)', () => {
    // Same fitting page as above plus the Bypass button at 1188..1262 px: the button draws in the header, so
    // it must not push a 5-cell page into side-overflow.
    const page = makePage({
      parameters: { x: 305, y: 50, dx: 85, dy: 180, cols: 4, rows: 1 },
      side: { x: 196, y: 50, w: 83, h: 136 },
      rows: [[control('Main', { x: 305, y: 50, w: 83, h: 136 }, 'parameters', 'knob')]],
      pageControls: [
        control('Side', { x: 196, y: 50, w: 83, h: 136 }, 'side', 'toggle'),
        control('Bypass', { x: 1188, y: 360, w: 74, h: 28 }, 'page', 'fixedButton'),
      ],
    });
    const projection = projectPage(page)!;
    expect(projection.origin.x).toBe(196);
    expect(projection.occurrences.find((o) => o.oid === 'T:Side')!.rect).toEqual({ x: 0, y: 0, w: 2, h: 2 });
  });

  it('draws plain labels as labelled hdivs', () => {
    const cab = load('fm3/cabinet-legacy-fw12.json');
    const { page, projection } = project(cab, 'Cab');
    const name = found(page, projection, (c) => c.rawWidget === 'labelCabName' && c.label === 'Name');
    expect(name.decoration).toEqual({ kind: 'hdiv', label: 'Name' });
    expect(name.rect).toEqual({ x: 0, y: 2, w: 5, h: 0 }); // 321,135,200,25 → y round((160 − 50)/60) = 2
  });
});

// ── view mapping ──

describe('view mapping', () => {
  it('maps every source kind per the Stage 4a table', () => {
    expect(viewOf('knob')).toBe('knob');
    expect(viewOf('toggle')).toBe('switch');
    expect(viewOf('dropdown')).toBe('select');
    expect(viewOf('slider', 'vertical')).toBe('fader');
    expect(viewOf('slider', 'horizontal')).toBe('slider');
    expect(viewOf('slider')).toBe('slider');
    expect(viewOf('meter')).toBe('meter');
    expect(viewOf('readout')).toBe('number');
    expect(viewOf('button')).toBe('button');
    expect(viewOf('fixedButton')).toBe('action');
    expect(viewOf('graph')).toBe('graph');
    expect(viewOf('sectionLabel')).toBeNull();
    expect(viewOf('separator')).toBeNull();
    expect(viewOf('label')).toBeNull();
    expect(viewOf('spacer')).toBeNull();
    expect(viewOf('unknown')).toBeNull();
  });

  it('projects the GEQ sliders as faders and the dynaCab control as unrendered', () => {
    const geq = load('fm3/geq.json');
    const { page, projection } = project(geq, 'Graphic EQ');
    expect(found(page, projection, (c) => c.paramId === 0).view).toBe('fader');
    const cab = load('fm3/cabinet-dynacab-fw12.json');
    const { page: cabPage, projection: cabProjection } = project(cab, 'Cab');
    const dyna = found(cabPage, cabProjection, byRaw('dynaCabControl'));
    expect(dyna.view).toBeNull();
    expect(dyna.reason).toBe('unknown-kind');
    expect(dyna.rect).not.toBeNull();
  });
});

// ── property: edge snapping is monotonic ──

/** Deterministic PRNG (mulberry32): the property is seeded, not random per run. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('edge-snap monotonicity', () => {
  it('never overlaps two source-disjoint rects unless a zero extent was clamped', () => {
    const rand = rng(0x5eed);
    const rects: { x: number; y: number; w: number; h: number }[] = [];
    for (let i = 0; i < 120; i++) {
      const rect = {
        x: 305 + Math.floor(rand() * 900),
        y: 50 + Math.floor(rand() * 520),
        w: 10 + Math.floor(rand() * 320),
        h: 10 + Math.floor(rand() * 320),
      };
      if (rects.some((other) => overlaps(other, rect))) continue;
      rects.push(rect);
    }
    // A few zero-width / zero-height rects deliberately exercise the clamp caveat.
    for (let i = 0; i < 6; i++) {
      const x = 305 + Math.floor(rand() * 900);
      const y = 50 + Math.floor(rand() * 520);
      rects.push({ x, y, w: i % 2 === 0 ? 0 : 40, h: i % 2 === 0 ? 40 : 0 });
    }
    const page = makePage({
      parameters: { x: 305, y: 50, dx: 85, dy: 180, cols: 11, rows: 3 },
      rows: [rects.map((rect, i) => control(`R${i}`, rect, 'parameters', 'knob'))],
    });
    const projection = projectPage(page)!;
    expect(projection.occurrences.length).toBe(rects.length);
    expect(projection.diagnostics.some((d) => d.kind === 'zero-extent')).toBe(true);

    const cells = projection.occurrences.flatMap((o) => (o.rect ? [{ o, rect: o.rect }] : []));
    let clampedPairs = 0;
    for (let i = 0; i < cells.length; i++) {
      for (let j = i + 1; j < cells.length; j++) {
        if (!overlaps(cells[i]!.rect, cells[j]!.rect)) continue;
        clampedPairs++;
        const a = cells[i]!.o;
        const b = cells[j]!.o;
        expect(a.reason === 'zero-extent' || b.reason === 'zero-extent').toBe(true);
      }
    }
    expect(clampedPairs).toBeGreaterThan(0);
  });
});

// ── brief tests 6 and 7: the origin and the neighbours are template-derived ──

describe('template origin', () => {
  const ideal = load('fm3/distort-amp-ideal-fw12.json');
  const baseline = project(ideal, 'Ideal');

  it('an added implicit-column control at a row end moves no other cell', () => {
    const page = clonePage(baseline.page);
    const row = page.rows[0]!;
    row.controls.push(
      control('Extra', { x: 1400, y: 22, w: 83, h: 136 }, 'parameters', 'knob', {
        oid: `${page.id}/p.0.99`,
        ord: 99,
        col: 9,
        row: 0,
        how: 'col',
      }),
    );
    const projection = projectPage(page)!;
    for (const before of baseline.projection.occurrences) {
      const after = projection.occurrences.find((o) => o.oid === before.oid);
      expect(after?.rect, before.oid).toEqual(before.rect);
    }
    expect(projection.occurrences.find((o) => o.oid === `${page.id}/p.0.99`)?.rect).not.toBeNull();
  });

  it('removing the left-most control changes no other cell and keeps the origin', () => {
    const page = clonePage(baseline.page);
    const row = page.rows[0]!;
    const leftMost = row.controls.reduce((a, b) => ((a.geo?.rect?.x ?? Infinity) <= (b.geo?.rect?.x ?? Infinity) ? a : b));
    row.controls = row.controls.filter((c) => c !== leftMost);
    const projection = projectPage(page)!;
    expect(projection.origin).toEqual(baseline.projection.origin);
    for (const before of baseline.projection.occurrences) {
      if (before.oid === leftMost.oid) continue;
      expect(projection.occurrences.find((o) => o.oid === before.oid)?.rect, before.oid).toEqual(before.rect);
    }
  });

  it('removing the top-most control changes no other cell and keeps the origin', () => {
    const speaker = project(ideal, 'Speaker');
    const page = clonePage(speaker.page);
    const all = controlsOf(page).filter((c) => c.geo?.rect);
    const topMost = all.reduce((a, b) => ((a.geo!.rect!.y <= b.geo!.rect!.y ? a : b)));
    for (const row of page.rows) row.controls = row.controls.filter((c) => c !== topMost);
    page.pageControls = (page.pageControls ?? []).filter((c) => c !== topMost);
    const projection = projectPage(page)!;
    expect(projection.origin).toEqual(speaker.projection.origin);
    for (const before of speaker.projection.occurrences) {
      if (before.oid === topMost.oid) continue;
      expect(projection.occurrences.find((o) => o.oid === before.oid)?.rect, before.oid).toEqual(before.rect);
    }
  });
});

// ── served-geometry parsing ──

describe('sourceGeometry', () => {
  it('exports the grid constants', () => {
    expect(UX).toBe(2);
    expect(UY).toBe(3);
    expect(PROJECTION_VERSION).toBe(4); // F5: the block meter is a Fixed item at the right of the union
  });

  it('accepts a complete fixture page and ignores unknown fields', () => {
    const ideal = load('fm3/distort-amp-ideal-fw12.json');
    const page = pageOf(ideal, 'Ideal');
    const geometry = parsePageGeometry({ ...page.geometry, future: { nested: true } });
    expect(geometry?.status).toBe('complete');
    expect(geometry?.parameters).toMatchObject({ x: 305, y: 22, dx: 85, dy: 210 });
    expect(isCompletePage(page)).toBe(true);
  });

  it('rejects unusable page geometry instead of guessing', () => {
    const ideal = load('fm3/distort-amp-ideal-fw12.json');
    const geometry = pageOf(ideal, 'Ideal').geometry!;
    expect(parsePageGeometry({ ...geometry, schema: 2 })).toBeNull();
    expect(parsePageGeometry({ ...geometry, parameters: { ...geometry.parameters, dx: 0 } })).toBeNull();
    expect(parsePageGeometry({ ...geometry, canvas: null })).toBeNull();
    expect(isCompletePage({ geometry: { ...geometry, status: 'partial' } })).toBe(false);
  });

  it('parses an occurrence geometry and rejects a bad region', () => {
    const ideal = load('fm3/distort-amp-ideal-fw12.json');
    const geo = controlsOf(pageOf(ideal, 'Ideal'))[0]!.geo!;
    expect(parseOccurrenceGeometry({ ...geo, extra: 1 })).toEqual(geo);
    expect(parseOccurrenceGeometry({ ...geo, region: 'nowhere' })).toBeNull();
    expect(parseOccurrenceGeometry({ ...geo, rect: null, how: 'exact' })?.rect).toBeNull();
  });

  it('parses the served layout provenance', () => {
    const ideal = load('fm3/distort-amp-ideal-fw12.json');
    expect(parseLayoutSource(ideal.layout?.source)?.device).toBe('fm3');
    const am4 = load('am4/amp.json');
    expect(am4.layout?.source).toBeUndefined();
    expect(parseLayoutSource(undefined)).toBeNull();
    expect(parseLayoutSource({ device: 'fm3' })).toBeNull();
  });

  it('does not project a page without complete geometry', () => {
    const am4 = load('am4/amp.json');
    expect(projectPage(am4.layout!.pages[0]!)).toBeNull();
    const ideal = load('fm3/distort-amp-ideal-fw12.json');
    const partial = clonePage(pageOf(ideal, 'Ideal'));
    partial.geometry = { ...partial.geometry!, status: 'partial' };
    expect(projectPage(partial)).toBeNull();
  });

  it('is pure: the served page is unchanged and a second pass is identical', () => {
    const ideal = load('fm3/distort-amp-ideal-fw12.json');
    const page = pageOf(ideal, 'Ideal');
    const before = JSON.stringify(page);
    const first = projectPage(page);
    expect(JSON.stringify(page)).toBe(before);
    expect(projectPage(page)).toEqual(first);
  });
});

// ── SHOULD 9 robustness: the growth pass is bounded by the grid ──

describe('robustness', () => {
  it('bounds the growth pass for a huge rect on a tiny pitch', () => {
    const page = makePage({
      parameters: { x: 305, y: 50, dx: 1, dy: 180, cols: 4, rows: 1 },
      rows: [[control('Huge', { x: 305, y: 50, w: 1_000_000_000, h: 136 }, 'parameters', 'knob')]],
    });
    const projection = projectPage(page)!;
    const huge = projection.occurrences.find((o) => o.oid === 'T:Huge')!;
    expect(huge.rect!.x).toBe(0);
    // the canvas never leaves the page; the lattice loops stay bounded (a 2e9-cell rect used to hang)
    expect(projection.canvas.cols).toBeLessThanOrEqual(24);
  });

  it('a null row / control is skipped instead of throwing', () => {
    const page = makePage({ parameters: { x: 305, y: 50, dx: 85, dy: 180, cols: 4, rows: 2 }, rows: [] });
    // the served payload is untrusted: a NaN-shaped row / hole in the list must not take the page down
    (page.rows as unknown[]).push(null, { section: 'parameters', index: 1, controls: [null, control('Ok', { x: 305, y: 50, w: 83, h: 136 }, 'parameters', 'knob')] });
    (page.pageControls as unknown[] | undefined)?.push?.(null as never);
    page.pageControls = [null as never];
    const projection = projectPage(page)!;
    expect(projection.occurrences.map((o) => o.oid)).toEqual(['T:Ok']);
  });

  it("a spacer's reserved slot carries its row offsetX (the hole moves with the nudge)", () => {
    // Knob 335,50,70,136 → x1 round(30/42.5)=1, x2 round(100/42.5)=2 → 1 cell wide, target round(70/42.5)=2:
    // it grows right into cell 2. A spacer at col 0 offsetX 85 px sits at 305+85=390 → cell round(85/42.5)=2,
    // so it blocks that growth. Without the carried offset the spacer sits at cell 0 and the knob grows.
    const knob = control('Grow', { x: 335, y: 50, w: 70, h: 136 }, 'parameters', 'knob');
    const spacer = (offsetX: number) =>
      control('hole', null, 'parameters', 'spacer', { col: 0, row: 0, how: 'cursor', placement: { col: 0, offsetX } } as never);
    const withOffset = projectPage(makePage({ parameters: { x: 305, y: 50, dx: 85, dy: 180, cols: 4, rows: 1 }, rows: [[knob, spacer(85)]] }))!;
    const withoutOffset = projectPage(makePage({ parameters: { x: 305, y: 50, dx: 85, dy: 180, cols: 4, rows: 1 }, rows: [[knob, spacer(0)]] }))!;
    expect(withOffset.occurrences.find((o) => o.oid === 'T:Grow')!.rect).toEqual({ x: 1, y: 0, w: 1, h: 2 });
    expect(withoutOffset.occurrences.find((o) => o.oid === 'T:Grow')!.rect).toEqual({ x: 1, y: 0, w: 2, h: 2 });
  });
});

// ── synthetic page helpers ──

/** A control with a pre-resolved occurrence geometry (the server's output shape). */
function control(
  label: string,
  rect: { x: number; y: number; w: number; h: number } | null,
  region: EditorOccurrenceGeometry['region'],
  kind: EditorOccurrenceGeometry['kind'],
  extra: Partial<LayoutControl> & { col?: number; row?: number; how?: EditorOccurrenceGeometry['how'] } = {},
): LayoutControl {
  const { col, row, how, ...rest } = extra;
  const widget: LayoutControl['widget'] =
    kind === 'sectionLabel' || kind === 'label' || kind === 'separator'
      ? 'label'
      : kind === 'fixedButton'
        ? 'button'
        : kind;
  return {
    label,
    paramName: label.toUpperCase(),
    paramId: 1,
    widget,
    rawWidget: kind,
    oid: `T:${label}`,
    geo: {
      rect,
      region,
      how: how ?? 'exact',
      kind,
      compact: false,
      ...(col != null ? { col } : {}),
      ...(row != null ? { row } : {}),
    },
    ...rest,
  };
}

function makePage(opts: {
  parameters: { x: number; y: number; dx: number; dy: number; cols: number; rows: number };
  mixer?: { x: number; y: number; dx: number; dy: number; cols: number; rows: number };
  side?: { x: number; y: number; w: number; h: number };
  rows: LayoutControl[][];
  pageControls?: LayoutControl[];
}): LayoutPage {
  return {
    name: 'Synthetic',
    id: 'T:synthetic',
    layoutName: 'LAYOUT_TEST',
    geometry: {
      schema: 1,
      status: 'complete',
      canvas: { x: 300, y: 18, w: 972, h: 378 },
      parameters: opts.parameters,
      ...(opts.mixer ? { mixer: opts.mixer } : {}),
      ...(opts.side ? { side: opts.side } : {}),
      issues: [],
    },
    rows: opts.rows.map((controls, index) => ({ section: 'parameters', index, controls })),
    ...(opts.pageControls ? { pageControls: opts.pageControls } : {}),
  };
}

/** Deep copy of served page data (plain JSON), so a test can mutate a clone freely. */
function clonePage(page: LayoutPage): LayoutPage {
  return JSON.parse(JSON.stringify(page)) as LayoutPage;
}
