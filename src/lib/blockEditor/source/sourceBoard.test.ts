// WP10 Stage 4b: the source board of the REAL served fixtures — classification, binding, the extras /
// overflow bands, the EQ representation, placeholders and the degraded path.
//
// Every expected cell is hand-computed from the fixture's own px rect and its page pitch (the arithmetic is
// written above the assertion), never taken from the builder under test.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { BlockParams, DeviceLayout, EditorOccurrenceGeometry, LayoutControl, LayoutPage } from '../../types';
import { parseBlockVisuals } from '../../blockVisuals';
import { eqStylesFromVisuals } from '../eqStyles';
import { buildCatalog } from '../catalog';
import { BE_SPEC, FIXED_PAGE, type BeItem } from '../boardModel';
import { hiddenLayoutControls } from '../visibility';
import { builtInSeed, sourceSeed } from '../boardSeeds';
import { PROJECTION_VERSION } from './sourceGeometry';
import { projectPage } from './sourceProjection';
import { buildSourceBoard, compileKeyInput, sourceCompileKey, type OccurrenceClass, type SourceBoardResult } from './sourceBoard';
import { sourceReport } from './sourceReport';

const FIXTURES = fileURLToPath(new URL('./__fixtures__/', import.meta.url));
const load = (rel: string): BlockParams => JSON.parse(readFileSync(join(FIXTURES, rel), 'utf8')) as BlockParams;

/** The block's catalog, built the way `BeSurface.svelte` builds it from the served params + visuals. */
function catalogFor(data: BlockParams, monitors: readonly { role: string }[] = []) {
  const visuals = parseBlockVisuals(data.visuals) ?? [];
  const eqStyles = eqStylesFromVisuals(visuals, data.named, data.enums);
  return buildCatalog({ layout: data.layout, params: data.named, enums: data.enums, eqViews: eqStyles.map((s) => s.view), visuals, monitors });
}

/** The board of a fixture, with its catalog (the options are the ones `BeSurface` derives). */
function build(
  data: BlockParams,
  extra: { hidden?: ReadonlySet<LayoutControl>; effectId?: number; monitors?: readonly { role: string }[] } = {},
): { result: SourceBoardResult; catalog: ReturnType<typeof buildCatalog> } {
  const { monitors, ...opts } = extra;
  const catalog = catalogFor(data, monitors);
  const result = buildSourceBoard(data.layout, catalog, {
    blockState: data.blockState,
    paramScope: data.paramScope,
    visuals: parseBlockVisuals(data.visuals),
    ...opts,
  });
  return { result, catalog };
}

const CLASSES: readonly OccurrenceClass[] = [
  'placed',
  'fixed',
  'represented',
  'header',
  'hidden',
  'foreign',
  'unbound',
  'unresolved-geometry',
  'duplicate',
  'overflow',
  'decoration',
  'spacer',
  'extras',
];

const pageItems = (result: SourceBoardResult, page: string): BeItem[] => result.board.boards[page] ?? [];

const itemOf = (result: SourceBoardResult, page: string, key: string) =>
  pageItems(result, page).find((it): it is Extract<BeItem, { key: string }> => 'key' in it && it.key === key);

const size = (it: BeItem | undefined): [number, number, number, number] | null => (it ? [it.x, it.y, it.w, it.h] : null);

const occ = (result: SourceBoardResult, oid: string) => result.occurrences.find((o) => o.oid === oid);

const covers = (items: readonly BeItem[], x: number, y: number): BeItem[] => items.filter((it) => it.w > 0 && it.h > 0 && it.x <= x && x < it.x + it.w && it.y <= y && y < it.y + it.h);

// ── 1. FM3 AMP: the source tabs, no More, no fixed, every active occurrence classified ─────────────

describe('FM3 AMP — pages', () => {
  const data = load('fm3/distort-amp-ideal-fw12.json');
  const { result } = build(data);

  it('keeps the 10 source tabs in source order', () => {
    expect(result.board.pageOrder).toEqual([
      'Authentic',
      'Ideal',
      'Preamp',
      'Power Amp',
      'Pwr Tubes + CF',
      'Power Supply',
      'Speaker',
      'Input EQ',
      'Output EQ',
      'Dynamics',
    ]);
    expect(result.pages.every((p) => p.mode === 'source')).toBe(true);
    expect(result.status).toBe('source');
  });

  it('creates no More page, and puts the common mixer keys in the Fixed area', () => {
    expect(result.board.pageOrder.filter((n) => /^More\b/.test(n))).toEqual([]);
    // The ten mixer pages; a key is common when it is in the mixer on >= ceil(10/2) = 5 of them (F1). Level k1
    // is on 10/10 (rel 0,0), Balance k2 on 10/10 (rel 2,0 on nine, rel 0,2 on Speaker), Input Select e21 on 9/10
    // (Speaker has no copy). Each takes its most frequent cell, relative to its page's gx0M 19:
    // Level 0,0 · Balance 2,0 · Input Select 0,3 (1094,232 with parameters y 22 and sy 70 → y round(210/70)=3).
    // Nothing collides; the right edge is 4 cells.
    expect(result.board.fixed).toMatchObject({ cols: 4 });
    expect(result.board.fixed!.items.map((it) => ('key' in it ? [it.key, it.x, it.y, it.w, it.h] : null))).toEqual([
      ['k1', 0, 0, 2, 2],
      ['k2', 2, 0, 2, 2],
      ['e21', 0, 3, 2, 1],
    ]);
  });

  it('leaves no active occurrence unclassified', () => {
    const oids = new Set(result.occurrences.map((o) => o.oid));
    for (const page of data.layout!.pages) {
      for (const ctl of [...(page.rows ?? []).flatMap((row) => row.controls ?? []), ...(page.pageControls ?? [])]) {
        if (!ctl?.oid) continue;
        const entry = occ(result, ctl.oid);
        expect(entry, `${page.name}: ${ctl.oid}`).toBeDefined();
        expect(CLASSES).toContain(entry!.cls);
        expect(oids.has(ctl.oid)).toBe(true);
      }
    }
    // the header's controls are classified, not silently dropped
    expect(result.occurrences.filter((o) => o.cls === 'header').length).toBeGreaterThan(0);
  });
});

// ── 2. Preamp: the §3 table on the BOARD ────────────────────────────────────────────────────────
// Origin 305/50, pitch 85/180 → sxP 42.5, sy 60; mixer gx0M = round((1094 − 305)/42.5) = 19.

describe('Preamp', () => {
  const data = load('fm3/distort-amp-ideal-fw12.json');
  const { result } = build(data);
  const items = pageItems(result, 'Preamp');
  const page = data.layout!.pages.find((p) => p.name === 'Preamp')!;
  const projection = projectPage(page)!;

  it('maps row 0 columns 0–8 to x 0..16, the spacer hole at 12..13', () => {
    expect(size(itemOf(result, 'Preamp', 'e42'))).toEqual([0, 0, 2, 2]); // DISTORT_BOOST, col 0 → 305
    expect(size(itemOf(result, 'Preamp', 'k12'))).toEqual([14, 0, 2, 2]); // DISTORT_HPFREQ at 900 → (900 − 305)/42.5 = 14
    expect(size(itemOf(result, 'Preamp', 'k13'))).toEqual([16, 0, 2, 2]); // 985 → 16
    // the spacer at col 6 keeps its slot: nothing covers x 12..13 in row 0
    expect(covers(items, 12, 0)).toEqual([]);
    expect(covers(items, 13, 0)).toEqual([]);
  });

  it('draws the three section labels as hdivs', () => {
    const hdiv = (label: string) => items.find((it) => 'kind' in it && it.kind === 'hdiv' && it.label === label);
    expect(hdiv('INPUT BOOST')).toMatchObject({ x: 0, y: 0, w: 6, h: 0 });
    expect(hdiv('SATURATION')).toMatchObject({ x: 6, y: 0, w: 4, h: 0 });
    expect(hdiv('TONESTACK')).toMatchObject({ x: 12, y: 3, w: 6, h: 0 });
  });

  it('moves the common mixer keys to Fixed, leaving the whole mixer column off the page', () => {
    // Level / Balance / Input Select are common (see the FM3 AMP Fixed test): 10, 10 and 9 of the 10 mixer pages
    // are all at or above the half threshold of 5. All three leave the page.
    expect(size(itemOf(result, 'Preamp', 'k1'))).toBeNull();
    expect(size(itemOf(result, 'Preamp', 'k2'))).toBeNull();
    expect(size(itemOf(result, 'Preamp', 'e21'))).toBeNull(); // no longer at 19,3
    const gx0M = projection.gx0M!;
    expect(gx0M).toBe(19);
    const parameters = items.filter((it) => 'key' in it);
    expect(Math.max(...parameters.map((it) => it.x + it.w))).toBeLessThanOrEqual(gx0M);
    expect(covers(items, 19, 3)).toEqual([]); // the Input Select cell stays free of tiles
  });
});

// ── 3. Ideal: the §3 table, keys bound ─────────────────────────────────────────────────────────
// Origin 305/22, pitch 85/210 → sxP 42.5, sy 70; mixer gx0M = 19.

describe('Ideal', () => {
  const data = load('fm3/distort-amp-ideal-fw12.json');
  const { result } = build(data);
  const at = (key: string) => size(itemOf(result, 'Ideal', key));

  it('places the row-0 knobs', () => {
    expect(at('k7')).toEqual([0, 0, 2, 2]); // Drive 305,22,83,136
    expect(at('k11')).toEqual([16, 0, 2, 2]); // Master 985 → round(680/42.5) = 16
  });

  it('places the compact toggles at y=2 and the row-1 knobs at y=3', () => {
    expect(at('e42')).toEqual([0, 2, 2, 1]); // Boost 305,162,83,55 → y round(140/70)=2 .. round(195/70)=3
    expect(at('e80')).toEqual([6, 2, 2, 1]); // Fat 560 → round(255/42.5) = 6
    expect(at('e41')).toEqual([8, 2, 2, 1]); // Bright 645 → 8
    expect(at('k49')).toEqual([0, 3, 2, 2]); // Input Trim 305,232 → y round(210/70)=3 .. 5
    expect(at('k99')).toEqual([6, 3, 2, 2]); // High Treble
    expect(at('k16')).toEqual([8, 3, 2, 2]); // Bright Cap
  });

  it('maps the exact meter to a 10-cell readout', () => {
    expect(at('k132')).toEqual([4, 5, 10, 1]); // 465,370,420,20 → x 4..14
  });

  it('moves Input Select to Fixed and leaves the header cells empty', () => {
    // k1 / k2 / e21 are common on the ten mixer pages (10, 10 and 9 of them) and are in Fixed, not on the page.
    expect(at('k1')).toBeNull();
    expect(at('k2')).toBeNull();
    expect(at('e21')).toBeNull();
    // Bypass (21,5) and Scene Ignore (19,5) are header controls: no item covers those cells
    expect(covers(pageItems(result, 'Ideal'), 19, 5)).toEqual([]);
    expect(covers(pageItems(result, 'Ideal'), 21, 5)).toEqual([]);
  });
});

// ── 4. Speaker: the §3 table, the graph slot and the meter ─────────────────────────────────────
// Origin 305/50, pitch 85/180 → sxP 42.5, sy 60; mixer gx0M = 21.

describe('Speaker', () => {
  const data = load('fm3/distort-amp-ideal-fw12.json');
  const { result } = build(data);
  const at = (key: string) => size(itemOf(result, 'Speaker', key));

  it('keeps the documented left-column heights 1/2/1/2 and the right column at x=10', () => {
    expect(at('k29')).toEqual([0, 0, 2, 1]); // Freq 305,30,80,96
    expect(at('k30')).toEqual([0, 1, 2, 2]); // Gain
    expect(at('k43')).toEqual([0, 3, 2, 1]); // Q
    expect(at('k18')).toEqual([0, 4, 2, 2]); // XF HPF
    expect(at('k45')).toEqual([10, 0, 2, 1]); // HF Freq 745 → round(440/42.5) = 10
    expect(at('k46')).toEqual([10, 1, 2, 2]);
    expect(at('k102')).toEqual([10, 3, 2, 1]);
    expect(at('k19')).toEqual([10, 4, 2, 2]);
  });

  it('places the speaker graph at 2,0,8,4 and the meter at 18,0,2,4', () => {
    expect(at('graph:speaker')).toEqual([2, 0, 8, 4]); // graph4 405,30,338,260
    expect(at('k122')).toEqual([18, 0, 2, 4]); // MD Mon 1071,25,83,266
    expect(at('e130')).toEqual([2, 4, 3, 1]); // Speaker Model 405,284,124,50
    expect(at('e142')).toEqual([2, 5, 3, 1]); // Auto Z
    expect(at('k131')).toEqual([6, 4, 2, 2]); // Cab Resonance (grown one cell, §3)
    expect(at('e138')).toEqual([8, 4, 2, 1]); // Breakup
  });

  it('keeps the separator at x=13, empties the mixer and drops its divider', () => {
    const separator = pageItems(result, 'Speaker').find((it) => 'kind' in it && it.kind === 'vdiv' && it.x === 13);
    expect(separator).toMatchObject({ x: 13, y: 0, w: 0, h: 5 }); // 860,25,2,345 → x round(555/42.5) = 13
    expect(at('k52')).toEqual([14, 0, 2, 2]);
    expect(at('k117')).toEqual([16, 0, 2, 2]);
    expect(at('k127')).toEqual([14, 2, 2, 2]);
    expect(at('k118')).toEqual([16, 2, 2, 2]);
    expect(at('k139')).toEqual([14, 4, 2, 2]);
    expect(at('e126')).toEqual([17, 4, 3, 1]); // Output Type
    // Speaker's only mixer controls are Level and Balance (Pan sits at rel 0,2 here); both are common, so the
    // mixer empties: no items and no mixer divider (the separator at x=13 is the page's own rule).
    expect(at('k1')).toBeNull();
    expect(at('k2')).toBeNull();
    expect(pageItems(result, 'Speaker').filter((it) => 'kind' in it && it.kind === 'vdiv')).toHaveLength(1);
    // the page now uses the width of its content: MD Mon 18,0,2,4 ends at 20 (not the old 23-cell canvas).
    expect(result.pages.find((p) => p.name === 'Speaker')?.canvas.cols).toBe(20);
  });
});

// ── 5. Output EQ: the source cells, the Zero All placeholder, the faders, the eq tile ───────────
// Page origin 305/50 with dx 80 / dy 180 → sxP 40, sy 60; mixer gx0M = round((1094 − 305)/40) = 20.

describe('Output EQ (EQ-alternate fixture)', () => {
  const data = load('fm3/distort-amp-eq-alternate-fw12.json');
  const { result } = build(data);
  const at = (key: string) => size(itemOf(result, 'Output EQ', key));
  const items = pageItems(result, 'Output EQ');

  it('places Type / Location / Off-On at their source cells', () => {
    expect(at('e94')).toEqual([0, 0, 3, 1]); // Type 305,50,124,65 → x 0..round(124/40)=3, y 0..round(65/60)=1
    expect(at('e112')).toEqual([0, 1, 3, 1]); // Location 305,125 → y round(75/60)=1 .. round(140/60)=2
    expect(at('e128')).toEqual([1, 4, 2, 2]); // Off/On 325,275,83,116 → x round(20/40)=1 .. round(103/40)=3
  });

  it('keeps Zero All as an unbound placeholder with a reason', () => {
    // 331,225,74,28 → x round(26/40)=1 .. round(100/40)=3, y round(175/60)=3 .. 4
    expect(result.placeholders).toEqual([{ page: 'Output EQ', sourceName: 'Output EQ', rect: { x: 1, y: 3, w: 2, h: 1 }, label: 'Zero All', reason: 'editor-action' }]);
    expect(occ(result, 'DISTORT:amp-gte-8-00~gte8-00:8-output-eq@e406cb18/pc.0.2')?.cls).toBe('unbound');
    // its cells stay reserved: no item covers them
    expect(covers(items, 1, 3)).toEqual([]);
    expect(covers(items, 2, 3)).toEqual([]);
  });

  it('draws the EQ tile over the fader union, so the sliders are represented', () => {
    // The union is drawn IN PLACE first (M3): 437 + i·80 px at 40 px per cell → x 3..17, y 0..5. The seven
    // fader controls leave the page into the tile (P8), and the synthetic slot names the SAME display.
    expect(at('eq')).toEqual([3, 0, 14, 5]);
    expect(itemOf(result, 'Output EQ', 'eq')?.view).toBe('eqOut');
    for (const [i, key] of ['k57', 'k58', 'k59', 'k60', 'k61', 'k62', 'k63'].entries()) {
      // 437 + i·80, y 50, h 320 → y 0..round(320/60)=5
      expect(itemOf(result, 'Output EQ', key)).toBeUndefined();
      expect(at(key)).toBeNull();
      expect(occ(result, `DISTORT:amp-gte-8-00~gte8-00:8-output-eq@e406cb18/p.0.${i + 1}`)).toMatchObject({ cls: 'represented', reason: 'eq-tile' });
    }
    expect(occ(result, 'DISTORT:amp-gte-8-00~gte8-00:8-output-eq@e406cb18/syn.outputEq')).toMatchObject({ cls: 'represented', reason: 'eq-tile' });
  });
});

// ── the EQ tile: a stamped slot, and the union of a solid band block ───────────────────────────

describe('EQ representation (P8)', () => {
  it('draws the tile at a stamped slot and marks its bands represented', () => {
    const data = load('fm3/distort-amp-ideal-fw12.json');
    const { result } = build(data);
    // Input EQ page: the graph4 slot 730,50,338,260 → x round(425/42.5)=10 .. round(763/42.5)=18, y 0..4.
    expect(size(itemOf(result, 'Input EQ', 'eq'))).toEqual([10, 0, 8, 4]);
    expect(itemOf(result, 'Input EQ', 'eq')?.view).toBe('eqIn');
    const oid = (suffix: string) => `DISTORT:amp-gte-8-00~gte8-00:7-input-eq/${suffix}`;
    // gain / frequency / Q of the peak band and the two cuts: the tile draws them
    for (const suffix of ['p.0.1', 'p.0.2', 'p.0.3', 'p.1.1', 'p.1.2']) expect(occ(result, oid(suffix))?.cls).toBe('represented');
    // Definition is not a band control of the served visual: it stays a knob on the page.
    expect(occ(result, oid('p.1.3'))?.cls).toBe('placed');
  });

  it('takes the union of a solid band block (GEQ)', () => {
    const data = load('fm3/geq.json');
    const { result } = build(data);
    // Ten faders, 305..1071 px at 38.5 px per cell → 0..20, y 0..5: a solid block, so the tile takes it IN
    // PLACE (M3) — not in the extras band below the canvas.
    expect(size(itemOf(result, 'Graphic EQ', 'eq'))).toEqual([0, 0, 20, 5]);
    for (let id = 0; id < 10; id++) expect(occ(result, `GEQ:0-4:x-graphic-eq/p.0.${id}`)?.cls).toBe('represented');
  });
});

// ── 12. inactive / extra catalog keys ───────────────────────────────────────────────────────────

describe('paramScope classes', () => {
  const data = load('fm3/distort-amp-ideal-fw12.json');
  const { result } = build(data);
  const scope = data.paramScope!;

  it('lists the inactive and extra ids in the catalog and on no page', () => {
    for (const id of scope.inactive) expect(result.catalog.find((c) => c.key === `k${id}` || c.key === `e${id}`)?.cls).toBe('inactive');
    for (const id of scope.extra) expect(result.catalog.find((c) => c.key === `k${id}` || c.key === `e${id}`)?.cls).toBe('extra');
    const onBoard = new Set(result.board.pageOrder.flatMap((p) => pageItems(result, p)).flatMap((it) => ('key' in it ? [it.key] : [])));
    for (const id of [...scope.inactive, ...scope.extra]) {
      expect(onBoard.has(`k${id}`)).toBe(false);
      expect(onBoard.has(`e${id}`)).toBe(false);
    }
  });

  it('classifies every catalog entry once', () => {
    const classes = new Set(['fixed', 'placed', 'represented', 'header', 'inactive', 'extra', 'library', 'hidden']);
    for (const entry of result.catalog) expect(classes).toContain(entry.cls);
    expect(result.catalog.filter((c) => c.cls === 'inactive').length).toBe(scope.inactive.length);
    expect(result.catalog.filter((c) => c.cls === 'extra').length).toBe(scope.extra.length);
  });
});

// ── 13. unbound / rect:null, and no More page ───────────────────────────────────────────────────

describe('unresolved occurrences', () => {
  it('gives a rect:null occurrence a class and a reason, and creates no More page', () => {
    const page = makePage({
      rows: [
        [
          control('Live', { x: 305, y: 50, w: 83, h: 136 }, 'knob', { paramId: 5 }),
          control('No anchor', null, 'knob', { paramId: 5, oid: 'T:none', how: 'none' }),
          control('Pseudo', { x: 305, y: 230, w: 74, h: 28 }, 'button', { paramId: 65520, rawWidget: 'btnRectangle', oid: 'T:Pseudo' }),
        ],
      ],
    });
    const catalog = buildCatalog({ params: [{ id: 5, name: 'Gain' }], enums: [] });
    const result = buildSourceBoard(layoutOf(page), catalog, {});
    expect(occ(result, 'T:none')).toMatchObject({ cls: 'unresolved-geometry', reason: 'unresolved-geometry' });
    expect(occ(result, 'T:Pseudo')).toMatchObject({ cls: 'unbound', reason: 'editor-action' });
    expect(result.placeholders.map((p) => p.reason)).toEqual(['editor-action']);
    expect(result.board.pageOrder.filter((n) => /^More\b/.test(n))).toEqual([]);
  });

  it('builds a board with no geometry degraded (legacy per-page placer)', () => {
    const am4 = load('am4/amp.json');
    const { result } = build(am4);
    expect(result.status).toBe('degraded');
    expect(result.pages.every((p) => p.mode === 'degraded')).toBe(true);
  });

  it('marks a board with one complete page source-partial', () => {
    const data = load('fm3/distort-amp-ideal-fw12.json');
    const layout: DeviceLayout = { ...data.layout!, pages: data.layout!.pages.map((pg, i) => (i === 1 ? { ...pg, geometry: { ...pg.geometry!, status: 'partial' as const } } : pg)) };
    const catalog = catalogFor(data);
    const result = buildSourceBoard(layout, catalog, { blockState: data.blockState, paramScope: data.paramScope, visuals: parseBlockVisuals(data.visuals) });
    expect(result.status).toBe('source-partial');
    expect(result.pages.find((p) => p.name === 'Ideal')?.mode).toBe('degraded');
    expect(result.pages.find((p) => p.name === 'Preamp')?.mode).toBe('source');
  });
});

// ── 14. visibleIf twins, near neighbours and the cross-block guard ─────────────────────────────

describe('visibility and the cross-block guard', () => {
  const data = load('fm3/cabinet-align-zoom-fw12.json');
  const read = (paramId: number) => (paramId === 40 ? { value: 0, label: 'OFF' } : undefined);
  const { hidden } = hiddenLayoutControls(data.layout, read);
  const { result } = build(data, { hidden });

  it('renders one of two exclusive alternatives at the same rect', () => {
    const graphs = pageItems(result, 'Align').filter((it) => 'key' in it && it.key === 'graph:cabAlign');
    expect(graphs).toHaveLength(1);
    // Cab > Align: both slots sit at 305,18,856,200; the Zoom=OFF one (p.0.3) is the visible one.
    expect(size(graphs[0])).toEqual([0, 0, 20, 3]);
    expect(occ(result, 'CABINET:0:3-align~gte6-03/p.0.4')).toMatchObject({ cls: 'hidden', reason: 'hidden' });
    expect(occ(result, 'CABINET:0:3-align~gte6-03/p.0.3')?.cls).toBe('placed');
  });

  it('keeps two nearby non-exclusive controls', () => {
    // Two knobs on adjacent source columns: both survive, one cell apart.
    const page = makePage({
      rows: [[control('A', { x: 305, y: 50, w: 83, h: 136 }, 'knob', { paramId: 5, oid: 'T:A' }), control('B', { x: 390, y: 50, w: 83, h: 136 }, 'knob', { paramId: 6, oid: 'T:B' })]],
    });
    const catalog = buildCatalog({ params: [{ id: 5, name: 'A' }, { id: 6, name: 'B' }], enums: [] });
    const built = buildSourceBoard(layoutOf(page), catalog, {});
    expect(size(built.board.boards['Synthetic']?.find((it) => 'key' in it && it.key === 'k5'))).toEqual([0, 0, 2, 2]);
    expect(size(built.board.boards['Synthetic']?.find((it) => 'key' in it && it.key === 'k6'))).toEqual([2, 0, 2, 2]);
    expect(occ(built, 'T:A')?.cls).toBe('placed');
    expect(occ(built, 'T:B')?.cls).toBe('placed');
  });

  it('marks a cross-effect id coincidence foreign', () => {
    // paramId 5 exists in the open block's catalog, but the ref names another instance (effect 99 ≠ 7).
    const page = makePage({
      rows: [[control('Borrowed', { x: 305, y: 50, w: 83, h: 136 }, 'knob', { paramId: 5, oid: 'T:X', crossBlock: { effect: 'ID_DISTORT1', effectId: 99, family: 'DISTORT', paramName: 'DISTORT_GAIN', paramId: 5 } })]],
    });
    const catalog = buildCatalog({ params: [{ id: 5, name: 'Gain' }], enums: [] });
    const built = buildSourceBoard(layoutOf(page), catalog, { effectId: 7 });
    expect(occ(built, 'T:X')).toMatchObject({ cls: 'foreign', reason: 'foreign', owner: 99 });
    // the only control is foreign: the page holds no control and is dropped
    expect(Object.values(built.board.boards).flat()).toEqual([]);
  });
});

// ── 17. FM9 and Axe-Fx III project with their own templates ────────────────────────────────────

describe('FM9 and Axe-Fx III', () => {
  it('projects the FM9 amp pages from its own geometry', () => {
    const data = load('fm9/distort.json');
    const { result } = build(data);
    expect(result.status).toBe('source');
    expect(result.board.pageOrder).toHaveLength(10);
    expect(result.pages.every((p) => p.mode === 'source')).toBe(true);
    // FM9 Ideal: origin 305/22, pitch 85/210 like the FM3's, but its own catalog keys.
    expect(size(itemOf(result, 'Ideal', 'e46'))).toEqual([0, 2, 2, 1]); // DISTORT_BOOST
    expect(size(itemOf(result, 'Ideal', 'k53'))).toEqual([0, 3, 2, 2]); // DISTORT_TRIM
  });

  it('projects the III chorus pages from its own geometry', () => {
    const data = load('axe-fx-iii/chorus.json');
    const { result } = build(data);
    expect(result.status).toBe('source');
    expect(result.board.pageOrder).toEqual(['Basic', 'Expert']);
    expect(result.pages.every((p) => p.mode === 'source')).toBe(true);
    // Basic: the first knob of its own row 0 is at the page origin.
    const first = pageItems(result, 'Basic').find((it) => 'key' in it && it.view === 'knob');
    expect(first).toMatchObject({ x: 0, y: 0 });
  });
});

// ── F1: the mixer controls common to half the pages → the Fixed area ───────────────────────────

describe('the common mixer keys become the Fixed area (F1)', () => {
  const data = load('fm3/distort-amp-ideal-fw12.json');
  const { result } = build(data);

  it('holds Level and Balance (10 of 10 pages) and Input Select (9 of 10): >= ceil(10/2) = 5', () => {
    // Level k1 sits in the mixer of 10/10 pages; Balance k2 on 10/10 (rel 2,0 on nine, rel 0,2 on Speaker);
    // Input Select e21 on 9/10 (Speaker has no e21 at all). The threshold over the ten mixer pages is
    // ceil(10/2) = 5, so all three are COMMON and no AMP page may hold one any more.
    const fixedKeys = result.board.fixed!.items.flatMap((it) => ('key' in it ? [it.key] : []));
    expect(fixedKeys).toEqual(['k1', 'k2', 'e21']);
    for (const page of result.board.pageOrder) {
      const keys = pageItems(result, page).flatMap((it) => ('key' in it ? [it.key] : []));
      for (const key of fixedKeys) expect(keys, page).not.toContain(key);
    }
    for (const o of result.occurrences.filter((o) => o.key === 'k1' || o.key === 'k2' || o.key === 'e21')) {
      expect(o.cls, `${o.page}/${o.oid}`).toBe('fixed');
      expect(o.reason).toBe('mixer-common');
    }
    expect(result.catalog.find((c) => c.key === 'k1')?.cls).toBe('fixed');
    expect(result.catalog.find((c) => c.key === 'e21')?.cls).toBe('fixed');
  });

  it('keeps a mixer key that fewer than half of the pages show on its own page', () => {
    // Three mixer pages → the threshold is ceil(3/2) = 2. Alpha and Beta place k5 and k6 (2 of 3 → common); Gamma
    // alone places k7 (1 of 3 → page-specific), so k7 STAYS on Gamma at its source cell. Its mixer origin is
    // round((1014 − 305) / 42.5) = 17 and the knob is the first mixer column at 1014 px → x 17, y 0, 2×2.
    const knob = (label: string, x: number, paramId: number) => control(label, { x, y: 50, w: 83, h: 136 }, 'knob', { paramId, oid: `T:${label}` });
    const alpha = mixerPage('Alpha', [knob('E', 305, 9), knob('A', 1014, 5), knob('B', 1099, 6)]);
    const beta = mixerPage('Beta', [knob('E', 305, 9), knob('A', 1014, 5), knob('B', 1099, 6)]);
    const gamma = mixerPage('Gamma', [knob('D', 305, 8), knob('C', 1014, 7)]);
    const catalog = buildCatalog({ params: [{ id: 5, name: 'A' }, { id: 6, name: 'B' }, { id: 7, name: 'C' }, { id: 8, name: 'D' }, { id: 9, name: 'E' }], enums: [] });
    const built = buildSourceBoard(layoutOf(alpha, [alpha, beta, gamma]), catalog, {});
    expect(built.board.fixed!.items.map((it) => ('key' in it ? [it.key, it.x, it.y, it.w, it.h] : null))).toEqual([
      ['k5', 0, 0, 2, 2],
      ['k6', 2, 0, 2, 2],
    ]);
    expect(itemOf(built, 'Gamma', 'k7')).toMatchObject({ x: 17, y: 0, w: 2, h: 2 });
    expect(occ(built, 'T:C')).toMatchObject({ cls: 'placed' });
    expect(itemOf(built, 'Alpha', 'k5')).toBeUndefined();
    // Gain on every page's parameters region is not a mixer key: it stays where it is.
    expect(itemOf(built, 'Gamma', 'k8')).toMatchObject({ x: 0, y: 0 });
  });

  it('takes a key placed in the mixer on one of TWO pages into Fixed (the half threshold is one page)', () => {
    // Authentic + Speaker: two mixer pages, so ceil(2/2) = 1 page is enough. Input Select e21 is in the mixer on
    // Authentic alone and on none of Speaker, and is still common: it leaves Authentic for the Fixed area.
    const layout: DeviceLayout = { ...data.layout!, pages: data.layout!.pages.filter((p) => p.name === 'Authentic' || p.name === 'Speaker') };
    const catalog = catalogFor(data);
    const built = buildSourceBoard(layout, catalog, { blockState: data.blockState, paramScope: data.paramScope, visuals: parseBlockVisuals(data.visuals) });
    expect(built.board.pageOrder).toEqual(['Authentic', 'Speaker']);
    const fixedKeys = built.board.fixed!.items.flatMap((it) => ('key' in it ? [it.key] : []));
    expect(fixedKeys).toEqual(['k1', 'k2', 'e21']);
    expect(itemOf(built, 'Authentic', 'e21')).toBeUndefined();
    expect(itemOf(built, 'Speaker', 'e21')).toBeUndefined();
    const onBoard = new Set(built.board.pageOrder.flatMap((p) => pageItems(built, p)).flatMap((it) => ('key' in it ? [it.key] : [])));
    expect(onBoard.has('e21')).toBe(false);
    expect(occ(built, 'DISTORT:amp-gte-8-00~gte8-00:0-authentic@939e2610/m.1.0')).toMatchObject({ cls: 'fixed', reason: 'mixer-common' });
  });
});

describe('a page whose mixer empties (F1)', () => {
  it('drops the mixer divider and shrinks the page width (GEQ)', () => {
    const data = load('fm3/geq.json');
    const { result } = build(data);
    // One mixer page: its mixer controls are common by definition.
    expect(result.board.fixed?.items.map((it) => ('key' in it ? it.key : ''))).toEqual(['k12', 'k11']);
    expect(result.board.fixed).toMatchObject({ cols: 4 });
    const items = pageItems(result, 'Graphic EQ');
    expect(items.some((it) => it.id.includes('mixdiv'))).toBe(false);
    // the eq tile still takes the fader block (0..20); the mixer column no longer widens the canvas
    expect(size(itemOf(result, 'Graphic EQ', 'eq'))).toEqual([0, 0, 20, 5]);
    expect(result.pages.find((p) => p.name === 'Graphic EQ')?.canvas.cols).toBe(20);
  });

  it('takes Spread into Fixed (DELAY: 4 of 5 mixer pages) at its most frequent cell', () => {
    const data = load('fm3/delay-variant-fw12.json');
    const { result } = build(data);
    // Five mixer pages → the threshold is ceil(5/2) = 3. Input Gain k23, Mix k0, Level k1, Balance k2 and Kill Dry
    // e86 sit in the mixer on 5/5 pages, Spread k14 on 4/5 (Time/FB's slimmer mixer drops it) — all six are
    // common. Mixer x 1014, dx 85 → 42.5 px per cell: k23 rel 0 · k0 rel 2 · k1 rel 4 (row 0), k2 rel 0 · k14
    // rel 2 (149,50 with parameters y 50 / sy 60 → y round(99/60) = 2), Kill Dry (1020,360) → rel 0, y round(310/60)
    // = 5. Nothing collides; the right edge is 6 cells. The items are ordered by the page their cell came from,
    // so Kill Dry (every page, Time/FB first) comes before Spread (first on More).
    expect(result.board.fixed?.items.map((it) => ('key' in it ? it.key : ''))).toEqual(['k23', 'k0', 'k1', 'k2', 'e86', 'k14']);
    expect(result.board.fixed).toMatchObject({ cols: 6 });
    expect(result.board.fixed!.items.map((it) => ('key' in it ? [it.key, it.x, it.y, it.w, it.h] : null))).toEqual([
      ['k23', 0, 0, 2, 2],
      ['k0', 2, 0, 2, 2],
      ['k1', 4, 0, 2, 2],
      ['k2', 0, 2, 2, 2],
      ['e86', 0, 5, 2, 1],
      ['k14', 2, 2, 2, 2],
    ]);
    for (const page of result.board.pageOrder) {
      expect(pageItems(result, page).filter((it) => it.id.includes('mixdiv')), page).toEqual([]);
    }
  });

  it('lets the earlier page win a cell tie, moves the loser, and drops the emptied dividers (CAB)', () => {
    const data = load('fm3/cabinet-dynacab-fw12.json');
    const { result } = build(data);
    // Four mixer pages → the threshold is ceil(4/2) = 2. Level k28 and Balance k29 are on 4/4 pages, Input Mode e42
    // on 2/4 (Preamp and Room/Air; the slimmer Cab / Align mixer has no room for it).
    expect(result.board.fixed?.items.map((it) => ('key' in it ? it.key : ''))).toEqual(['k28', 'k29', 'e42']);
    for (const page of ['Cab', 'Preamp', 'Room/Air', 'Align']) {
      expect(pageItems(result, page).filter((it) => it.id.includes('mixdiv')), page).toEqual([]);
    }
    // Balance's most frequent cell is a TIE: (2,0) on Preamp and Room/Air (1094,50 at 42.5/60 px per cell) and
    // (0,2) on Cab and Align (1179,185 → x 0, y round(135/60) = 2). The tie goes to the first page in source
    // order — Cab — so k29 takes (0,2), under Level. Input Mode's cell is (0,3) (1094,230 → y 3), which k29 now
    // occupies (rows 2 and 3), so the LOSER e42 moves to the first free cell scanning down the columns: (0,4).
    // The right edge is 2 cells.
    expect(result.board.fixed).toMatchObject({ cols: 2 });
    expect(result.board.fixed!.items.map((it) => ('key' in it ? [it.key, it.x, it.y, it.w, it.h] : null))).toEqual([
      ['k28', 0, 0, 2, 2],
      ['k29', 0, 2, 2, 2],
      ['e42', 0, 4, 2, 1],
    ]);
  });
});

// ── F5: the block-level level meter belongs to the Fixed area ──────────────────────────────────

describe('the block meter is a Fixed item (F5)', () => {
  /** The monitor the catalog needs for its block-level `meter` entry (BeSurface passes the served role). */
  const MONITOR = [{ role: 'level' }];
  const data = load('fm3/distort-amp-ideal-fw12.json');
  const { result } = build(data, { monitors: MONITOR });
  const fixedKeys = (r: SourceBoardResult) => r.board.fixed?.items.flatMap((it) => ('key' in it ? [it.key] : [])) ?? [];

  it('exists only while the block reports a monitor', () => {
    // No monitor → no catalog `meter` → the area is the common mixer keys alone, 4 cells wide (unchanged).
    expect(fixedKeys(build(data).result)).toEqual(['k1', 'k2', 'e21']);
    expect(build(data).result.board.fixed).toMatchObject({ cols: 4 });
    expect(fixedKeys(result)).toEqual(['k1', 'k2', 'e21', 'meter']);
  });

  it('stands in a column of its own at the RIGHT of the Fixed items, as tall as their content', () => {
    // The common mixer keys: Level 0,0 · Balance 2,0 · Input Select 0,3 — 4 cells wide and 4 rows of content
    // (Input Select ends at y 3 + 1). The meter takes the column AFTER it: x = the area's 4-cell width, y 0,
    // w = BE_SPEC.meter.w = 2, h = the content height 4 (above the meter's own minimum of 1); cols = 4 + 2 = 6.
    expect(BE_SPEC.meter).toMatchObject({ w: 2, minH: 1, h: 4 });
    expect(result.board.fixed).toMatchObject({ cols: 6 });
    expect(result.board.fixed!.items.map((it) => ('key' in it ? [it.key, it.x, it.y, it.w, it.h] : null))).toEqual([
      ['k1', 0, 0, 2, 2],
      ['k2', 2, 0, 2, 2],
      ['e21', 0, 3, 2, 1],
      ['meter', 4, 0, 2, 4],
    ]);
    expect(result.board.fixed!.items.at(-1)).toMatchObject({ id: 'f.meter', view: 'meter' });
  });

  it('is on no page, and classified fixed with the block-meter reason', () => {
    for (const page of result.board.pageOrder) {
      const keys = pageItems(result, page).flatMap((it) => ('key' in it ? [it.key] : []));
      expect(keys, page).not.toContain('meter');
    }
    expect(result.catalog.find((c) => c.key === 'meter')?.cls).toBe('fixed');
    expect(occ(result, 'block/meter')).toMatchObject({ cls: 'fixed', reason: 'block-meter', key: 'meter', page: FIXED_PAGE });
    // It fits beside the common mixer keys: nothing had to be dropped for it.
    expect(result.diagnostics.some((d) => d.kind === 'fixed-overflow')).toBe(false);
  });

  it('is listed in the report’s Fixed row', () => {
    expect(sourceReport(result, data.layout)).toContain(
      '| Fixed area (common mixer keys) | 6 cells · k1 0,0 2×2 · k2 2,0 2×2 · e21 0,3 2×1 · meter 4,0 2×4 |',
    );
  });

  it('gives a block without a mixer column a Fixed area holding only the meter (PEQ)', () => {
    const peq = load('fm3/peq.json');
    expect(build(peq).result.board.fixed).toBeUndefined(); // no mixer, no monitor: still no area
    const monitored = build(peq, { monitors: MONITOR });
    // The PEQ page is 7 rows tall, so the meter keeps its own height (4, the smaller of the two); its width is
    // the whole area.
    expect(monitored.result.pages.map((p) => p.canvas.rows)).toEqual([7]);
    expect(monitored.result.board.fixed).toEqual({
      cols: 2,
      items: [{ id: 'f.meter', key: 'meter', view: 'meter', x: 0, y: 0, w: 2, h: 4 }],
    });
    expect(monitored.result.catalog.find((c) => c.key === 'meter')?.cls).toBe('fixed');
  });

  it('never stands taller than the tallest page of a short block', () => {
    const page = makePage({ rows: [[control('A', { x: 305, y: 50, w: 83, h: 136 }, 'knob', { paramId: 5, oid: 'T:A' })]] });
    const catalog = buildCatalog({ params: [{ id: 5, name: 'A' }], enums: [], monitors: MONITOR });
    const built = buildSourceBoard(layoutOf(page), catalog, {});
    expect(built.pages.map((p) => p.canvas.rows)).toEqual([2]);
    expect(built.board.fixed).toEqual({ cols: 2, items: [{ id: 'f.meter', key: 'meter', view: 'meter', x: 0, y: 0, w: 2, h: 2 }] });
  });

  it('never drops the meter for an over-wide mixer item (the meter has priority)', () => {
    // A mixer of two knobs and one wide slider (7 cells — the page has room for it, the 6 cells left beside the
    // meter's reserved columns do not). The slider stays on its page (`fixed-overflow`), the knobs keep their
    // cells and the meter still gets its column at the right.
    const a = control('A', { x: 1014, y: 50, w: 83, h: 136 }, 'knob', { paramId: 5, oid: 'T:A' });
    const b = control('B', { x: 1099, y: 50, w: 83, h: 136 }, 'knob', { paramId: 6, oid: 'T:B' });
    const wide = control('Wide', { x: 1014, y: 230, w: 298, h: 40 }, 'slider', { paramId: 7, oid: 'T:W', orientation: 'horizontal' });
    const page = mixerPage('Mix', [a, b, wide]);
    const catalog = buildCatalog({ params: [{ id: 5, name: 'A' }, { id: 6, name: 'B' }, { id: 7, name: 'Wide' }], enums: [], monitors: MONITOR });
    const built = buildSourceBoard(layoutOf(page), catalog, {});
    expect(built.board.fixed!.items.map((it) => ('key' in it ? [it.key, it.x, it.y, it.w, it.h] : null))).toEqual([
      ['k5', 0, 0, 2, 2],
      ['k6', 2, 0, 2, 2],
      ['meter', 4, 0, 2, 2],
    ]);
    expect(built.board.fixed).toMatchObject({ cols: 6 });
    expect(built.diagnostics).toContainEqual({ kind: 'fixed-overflow', key: 'k7' });
    expect(itemOf(built, 'Mix', 'k7')).toBeDefined(); // the dropped slider stays on its own page
    expect(built.catalog.find((c) => c.key === 'k7')?.cls).toBe('placed');
  });

  it('leaves a meter a degraded page already places where it is', () => {
    // The AM4 fixture has no served geometry: its page is built by the legacy placer, which puts the catalog's
    // meter ON the page. The rule adds the meter only when no page holds it, so this board gets no area.
    const am4 = build(load('am4/amp.json'), { monitors: MONITOR });
    expect(am4.result.board.fixed).toBeUndefined();
    expect(am4.result.catalog.find((c) => c.key === 'meter')?.cls).toBe('placed');
  });
});

// ── the report ──────────────────────────────────────────────────────────────────────────────────

describe('sourceReport', () => {
  const data = load('fm3/distort-amp-ideal-fw12.json');
  const { result } = build(data);

  it('renders the identity block, a table per page and the counts', () => {
    const md = sourceReport(result, data.layout);
    expect(md).toContain('# Source board — DISTORT / Amp GTE 8.00');
    expect(md).toContain('| Compile key |');
    expect(md).toContain(result.compileKey);
    expect(md).toContain('| Device | fm3 |');
    expect(md).toContain('| Editor | FM3-Edit 1.07.15 |');
    expect(md).toContain('| Firmware | 12.0 (running) |');
    expect(md).toContain('| Selectors | DISTORT_DRIVETYPE=0');
    expect(md).toContain('| oid | label | symbol/id | owner | rawWidget | placement | src rect | grid rect | residual | class/reason |');
    // The three common mixer keys leave the page (Level, Balance, Input Select e21 — 10, 10 and 9 of the ten
    // mixer pages), so Ideal now uses the width of its own content: Master at 16..18.
    expect(md).toContain('## Ideal — 18 × 6 cells (source)');
    expect(md).toContain('| Fixed area (common mixer keys) | 4 cells · k1 0,0 2×2 · k2 2,0 2×2 · e21 0,3 2×1 |');
    expect(md).toContain('**Counts:**');
    // one row per page in source order
    expect(md.indexOf('## Authentic')).toBeLessThan(md.indexOf('## Ideal'));
    expect(md).toContain('## Catalog');
  });

  it('is stable for the same input', () => {
    expect(sourceReport(result, data.layout)).toBe(sourceReport(build(data).result, data.layout));
  });
});

// ── SHOULD 3: the variant selector is a header key (P3) ─────────────────────────────────────────

describe('variant selector (P3)', () => {
  it('classifies a selector that sits on no page as header, not library', () => {
    const data = load('fm3/delay-variant-fw12.json');
    const sel = data.layout!.variantSelector!;
    const { result } = build(data);
    const key = `e${sel.paramId}`;
    expect(result.catalog.find((c) => c.key === key)?.cls).toBe('header');
    expect(result.catalog.some((c) => c.key === key && c.cls === 'library')).toBe(false);
    expect(result.diagnostics.some((d) => d.kind === 'active-without-occurrence' && d.key === key)).toBe(false);
    const onBoard = new Set(result.board.pageOrder.flatMap((p) => pageItems(result, p)).flatMap((it) => ('key' in it ? [it.key] : [])));
    expect(onBoard.has(key)).toBe(false);
  });
});

// ── SHOULD 5: board page identity ────────────────────────────────────────────────────────────────

describe('page identity', () => {
  it('makes repeated served page names unique and carries both names on every record', () => {
    const first = makePage({ name: 'Same', rows: [[control('A', { x: 305, y: 50, w: 83, h: 136 }, 'knob', { paramId: 5, oid: 'T:A' })]] });
    const second = makePage({
      name: 'Same',
      rows: [[
        control('B', { x: 305, y: 50, w: 83, h: 136 }, 'knob', { paramId: 6, oid: 'T:B' }),
        control('B2', { x: 305, y: 50, w: 83, h: 136 }, 'knob', { paramId: 6, oid: 'T:B2' }),
        // 500,400,74,28 → x round(195/42.5)=5, y round(350/180)=2
        control('Pseudo', { x: 500, y: 400, w: 74, h: 28 }, 'button', { paramId: 65520, rawWidget: 'btnRectangle', oid: 'T:Pseudo' }),
      ]],
    });
    second.id = 'T:second';
    const catalog = buildCatalog({ params: [{ id: 5, name: 'A' }, { id: 6, name: 'B' }], enums: [] });
    const result = buildSourceBoard(layoutOf(first, [first, second]), catalog, {});
    expect(result.board.pageOrder).toEqual(['Same', 'Same 2']);
    expect(occ(result, 'T:A')).toMatchObject({ page: 'Same', sourceName: 'Same' });
    expect(occ(result, 'T:B')).toMatchObject({ page: 'Same 2', sourceName: 'Same' });
    // a repeated key is a `duplicate`, not an unresolved geometry
    expect(occ(result, 'T:B2')).toMatchObject({ page: 'Same 2', sourceName: 'Same', cls: 'duplicate', reason: 'duplicate-key' });
    expect(result.diagnostics.find((d) => d.kind === 'duplicate-key' && d.oid === 'T:B2')).toMatchObject({ page: 'Same 2', sourceName: 'Same' });
    // 500,400,74,28 → x round(195/42.5)=5, y round(350/60)=6, its footprint grows to 2 cells wide
    expect(result.placeholders).toEqual([{ page: 'Same 2', sourceName: 'Same', rect: { x: 5, y: 6, w: 2, h: 1 }, label: 'Pseudo', reason: 'editor-action' }]);
    expect(sourceReport(result, layoutOf(first, [first, second]))).toContain('## Same 2 — ');
  });
});

// ── SHOULD 1: the bands start below the FINAL (post-clamp) rects ────────────────────────────────

describe('extras band', () => {
  it('starts below the final clamped rects, not the pre-clamp canvas', () => {
    // A vertical fader 73×40 px projects one cell tall; the live fader minimum is 3, so it GROWS to 3 cells.
    // A synthetic graph slot (no cell) goes to the extras band, which must start at row 4, below the fader.
    const fader = control('Fader', { x: 305, y: 50, w: 73, h: 40 }, 'slider', { paramId: 5, oid: 'T:F', orientation: 'vertical' });
    const page = makePage({ rows: [[fader]] });
    page.pageControls = [{ label: 'Cab', paramName: 'CAB_ALIGN', paramId: null, widget: 'graph', rawWidget: 'graph_cab', graphKey: 'cabAlign' }];
    const visuals = [{ key: 'cabAlign', kind: 'cabAlign' as const, title: 'Cab Align', roles: {} }];
    const catalog = buildCatalog({ layout: layoutOf(page), params: [{ id: 5, name: 'Fader' }], enums: [], visuals });
    const result = buildSourceBoard(layoutOf(page), catalog, { visuals });
    expect(itemOf(result, 'Synthetic', 'k5')).toMatchObject({ view: 'fader', y: 0, h: 3 });
    expect(itemOf(result, 'Synthetic', 'graph:cabAlign')).toMatchObject({ y: 4 });
  });
});

// ── SHOULD 6/7: degraded boards and degraded pages ──────────────────────────────────────────────

describe('degraded path', () => {
  const foreign = (): LayoutControl =>
    control('Borrowed', { x: 305, y: 50, w: 83, h: 136 }, 'knob', {
      paramId: 5,
      oid: 'T:X',
      crossBlock: { effect: 'ID_DISTORT1', effectId: 99, family: 'DISTORT', paramName: 'DISTORT_GAIN', paramId: 5 },
    });

  it('reports degraded when nothing binds, so builtInSeed uses the FULL legacy builder', () => {
    const page = makePage({ rows: [[foreign()]] });
    const catalog = buildCatalog({ params: [{ id: 5, name: 'Gain' }], enums: [] });
    const layout = layoutOf(page);
    const paramScope = { inactive: [], extra: [] };
    const result = buildSourceBoard(layout, catalog, { effectId: 7, paramScope });
    expect(result.status).toBe('degraded');
    expect(result.board.pageOrder).toEqual(['Page 1']); // every page dropped: nothing bound
    const base = { layout, catalog, blockState: null, mainParamIds: new Set([5]), paramScope };
    expect(builtInSeed({ ...base, sourceGeometry: true })).toEqual(builtInSeed(base));
  });

  it('a fully partial board also falls back to the legacy builder', () => {
    const data = load('fm3/distort-amp-ideal-fw12.json');
    const layout: DeviceLayout = { ...data.layout!, pages: data.layout!.pages.map((pg) => ({ ...pg, geometry: { ...pg.geometry!, status: 'partial' as const } })) };
    const catalog = catalogFor(data);
    const base = { layout, catalog, blockState: data.blockState, paramScope: data.paramScope, mainParamIds: new Set(data.named.flatMap((p) => (p.id == null ? [] : [p.id]))), visuals: parseBlockVisuals(data.visuals) };
    const result = buildSourceBoard(layout, catalog, { blockState: data.blockState, paramScope: data.paramScope, visuals: base.visuals });
    expect(result.status).toBe('degraded');
    expect(builtInSeed({ ...base, sourceGeometry: true })).toEqual(builtInSeed(base));
  });

  it('a source-partial board keeps a REAL, minimal page for the degraded one', () => {
    const data = load('fm3/distort-amp-ideal-fw12.json');
    const layout: DeviceLayout = { ...data.layout!, pages: data.layout!.pages.map((pg, i) => (i === 1 ? { ...pg, geometry: { ...pg.geometry!, status: 'partial' as const } } : pg)) };
    const catalog = catalogFor(data);
    const result = buildSourceBoard(layout, catalog, { blockState: data.blockState, paramScope: data.paramScope, visuals: parseBlockVisuals(data.visuals) });
    expect(result.status).toBe('source-partial');
    const ideal = result.pages.find((p) => p.name === 'Ideal')!;
    expect(ideal.mode).toBe('degraded');
    // the minimal legacy placement still holds the page's real controls (no empty tab); the board-wide Fixed
    // area comes from the PROJECTED pages and is still built.
    const keys = pageItems(result, 'Ideal').flatMap((it) => ('key' in it ? [it.key] : []));
    expect(keys).toContain('k7'); // Drive
    expect(result.board.fixed?.items.map((it) => ('key' in it ? it.key : ''))).toEqual(['k1', 'k2', 'e21']);
  });
});

// ── SHOULD 8: hidden twins never collide ────────────────────────────────────────────────────────

describe('hidden twins', () => {
  it('a hidden twin whose rect rounds one cell off never blocks the visible control', () => {
    const visible = control('A', { x: 305, y: 50, w: 83, h: 136 }, 'knob', { paramId: 5, oid: 'T:A' });
    // 330 → x1 round(25/42.5)=1, x2 round(108/42.5)=3: it OVERLAPS A but is not the exact same rect
    const hiddenCtl = control('B', { x: 330, y: 50, w: 83, h: 136 }, 'knob', { paramId: 6, oid: 'T:B' });
    const page = makePage({ rows: [[visible, hiddenCtl]] });
    const catalog = buildCatalog({ params: [{ id: 5, name: 'A' }, { id: 6, name: 'B' }], enums: [] });
    const result = buildSourceBoard(layoutOf(page), catalog, { hidden: new Set([hiddenCtl]) });
    expect(occ(result, 'T:A')?.cls).toBe('placed');
    expect(occ(result, 'T:B')).toMatchObject({ cls: 'hidden', reason: 'hidden' });
    expect(result.occurrences.some((o) => o.cls === 'overflow')).toBe(false);
  });
});

// ── SHOULD 9: robustness ───────────────────────────────────────────────────────────────────────

describe('robustness', () => {
  it('skips null rows and controls instead of throwing', () => {
    const page = makePage({ rows: [] });
    (page.rows as unknown[]).push(null, { section: 'parameters', index: 1, controls: [null, control('Ok', { x: 305, y: 50, w: 83, h: 136 }, 'knob', { paramId: 5, oid: 'T:Ok' })] });
    page.pageControls = [null as never];
    const catalog = buildCatalog({ params: [{ id: 5, name: 'Ok' }], enums: [] });
    const result = buildSourceBoard(layoutOf(page), catalog, {});
    expect(occ(result, 'T:Ok')?.cls).toBe('placed');
    expect(pageItems(result, 'Synthetic')).toHaveLength(1);
  });

  it('falls back to null (and the legacy builder) when the source build throws', () => {
    const data = load('fm3/distort-amp-ideal-fw12.json');
    // A page whose geometry blows up: the source gate reaches it, the frozen legacy builder never reads it.
    const page = { ...data.layout!.pages[0]!, get geometry(): never { throw new Error('boom'); } };
    const broken: DeviceLayout = { ...data.layout!, pages: [page] };
    const catalog = catalogFor(data);
    const input = { layout: broken, catalog, paramScope: data.paramScope, sourceGeometry: true, blockState: data.blockState, mainParamIds: new Set(data.named.flatMap((p) => (p.id == null ? [] : [p.id]))), visuals: parseBlockVisuals(data.visuals) };
    expect(sourceSeed(input)).toBeNull();
    // the same inputs with the source path OFF build the very same (legacy) board
    expect(builtInSeed(input)).toEqual(builtInSeed({ ...input, sourceGeometry: false }));
  });
});

// ── NIT: the occurrence grid is the FINAL (clamped) rect ───────────────────────────────────────

describe('occurrence grid', () => {
  it('is the clamped rect of the placed item', () => {
    const data = load('fm3/cabinet-dynacab-fw12.json');
    const { result } = build(data);
    // 517,37,28,28 → 1 cell wide; the switch's min width (2) widens it, and the report must say so
    const o = occ(result, 'CABINET:1:0-cab~gte6-03/p.0.4')!;
    const item = itemOf(result, 'Cab', 'e24')!;
    expect(o.grid).toEqual({ x: item.x, y: item.y, w: item.w, h: item.h });
    expect(o.grid).toMatchObject({ w: 2 });
  });
});

// ── SHOULD 10 / NIT: the compile key ───────────────────────────────────────────────────────────

describe('compile key', () => {
  const data = load('fm3/distort-amp-ideal-fw12.json');
  const catalog = catalogFor(data);
  const visuals = parseBlockVisuals(data.visuals);
  const base = { blockState: data.blockState, paramScope: data.paramScope, visuals };
  const key = (extra: Record<string, unknown> = {}, layout = data.layout) => sourceCompileKey(layout, catalog, { ...base, ...extra });
  const k = key();

  it('is exactly 16 lowercase hex characters', () => {
    expect(k).toMatch(/^[0-9a-f]{16}$/);
    expect(compileKeyInput(data.layout, catalog, base)).toContain(`projection:${PROJECTION_VERSION}`);
  });

  it('changes on revision, effectId, scope, header, hidden and the visuals', () => {
    expect(key({}, { ...data.layout!, revision: 'other' })).not.toBe(k);
    expect(key({ effectId: 7 })).not.toBe(k);
    const scope = data.paramScope!;
    expect(key({ paramScope: { inactive: [...scope.inactive, 7], extra: scope.extra } })).not.toBe(k);
    const firstParam = data.named[0]!.id;
    expect(key({ blockState: { sceneIgnore: { paramId: firstParam }, bypassMode: null } })).not.toBe(k);
    const hidden = new Set([data.layout!.pages[0]!.rows[0]!.controls[0]!]);
    expect(key({ hidden })).not.toBe(k);
    expect(key({ visuals: [...(visuals ?? []), { key: 'extra-lfo', kind: 'lfo', title: 'LFO', roles: {} }] })).not.toBe(k);
  });

  it('ignores irrelevant input (captions and live values are never part of the key)', () => {
    expect(key({ visuals: (visuals ?? []).map((v) => ({ ...v, title: `${v.title} (renamed)` })) })).toBe(k);
    const renamed: DeviceLayout = { ...data.layout!, variantName: 'renamed' };
    expect(sourceCompileKey(renamed, catalog, base)).toBe(k);
  });
});

// ── synthetic page helpers (the served shape, without px arithmetic of a fixture) ───────────────

function control(
  label: string,
  rect: { x: number; y: number; w: number; h: number } | null,
  kind: EditorOccurrenceGeometry['kind'],
  extra: Partial<LayoutControl> & { how?: EditorOccurrenceGeometry['how']; orientation?: EditorOccurrenceGeometry['orientation'] } = {},
): LayoutControl {
  const { how, orientation, ...rest } = extra;
  const widget: LayoutControl['widget'] = kind === 'button' ? 'button' : kind === 'knob' ? 'knob' : 'knob';
  return {
    label,
    paramName: label.toUpperCase(),
    paramId: 5,
    widget,
    rawWidget: kind,
    geo: { rect, region: 'parameters', how: how ?? 'exact', kind, compact: false, ...(orientation ? { orientation } : {}) },
    ...rest,
  } as LayoutControl;
}

/** A synthetic page with a mixer column (x 1014, 85 px per cell → gx0M = round((1014 − 305)/42.5) = 17). */
function mixerPage(name: string, controls: LayoutControl[]): LayoutPage {
  const page = makePage({ name, rows: [controls] });
  page.geometry!.mixer = { x: 1014, y: 50, dx: 85, dy: 180, cols: 3, rows: 2 };
  return page;
}

function makePage(opts: { rows: LayoutControl[][]; name?: string }): LayoutPage {
  return {
    name: opts.name ?? 'Synthetic',
    id: 'T:synthetic',
    layoutName: 'LAYOUT_TEST',
    geometry: {
      schema: 1,
      status: 'complete',
      canvas: { x: 300, y: 18, w: 972, h: 378 },
      parameters: { x: 305, y: 50, dx: 85, dy: 180, cols: 4, rows: 2 },
      issues: [],
    },
    rows: opts.rows.map((controls, index) => ({ section: 'parameters', index, controls })),
  };
}

function layoutOf(page: LayoutPage, pages: LayoutPage[] = [page]): DeviceLayout {
  return { editorName: 'Test', family: 'TEST', pages, variantName: 'Test', variantValue: null } as DeviceLayout;
}
