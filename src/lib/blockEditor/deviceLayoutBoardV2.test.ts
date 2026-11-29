import { describe, it, expect } from 'vitest';
import { buildCuratedBoardV2, buildDeviceLayoutBoardV2, GAP_CELLS, hasDeviceLayoutBoard, type DeviceLayoutBoardOptions } from './deviceLayoutBoardV2';
import { headerKeys } from './headerControls';
import { buildCatalog } from './catalog';
import { hiddenLayoutControls } from './visibility';
import { bbox, MAXC, normalizeBoard, pageItems, phoneWrap, regions, type BeBoard, type BeItem } from './boardModel';
import { layoutVariantSig } from '../deviceLayoutBoard';
import type { BlockVisual, DeviceLayout, LayoutControl, LayoutWidget } from '../types';

const opts = (n: number) => Array.from({ length: n }, (_, i) => ({ value: i, label: `o${i}` }));
const ctl = (widget: LayoutWidget, paramId: number | null, label = '', extra: Partial<LayoutControl> = {}): LayoutControl => ({
  label,
  paramName: label || null,
  paramId,
  widget,
  ...extra
});
const layout = (pages: DeviceLayout['pages'], extra: Partial<DeviceLayout> = {}): DeviceLayout => ({ family: 'INPUT', pages, ...extra });
const find = (list: BeItem[], key: string) => list.find((i) => 'key' in i && i.key === key)!;

const catalog = buildCatalog({
  params: [{ id: 0, name: 'Threshold' }, { id: 1, name: 'Ratio' }, { id: 5, name: 'Level' }],
  enums: [
    { id: 4, name: 'Impedance', options: opts(3) },
    { id: 9, name: 'Mode', options: opts(2) }
  ],
  monitors: [{ role: 'vu' }]
});

describe('buildDeviceLayoutBoardV2', () => {
  const lay = layout([
    {
      name: 'Gate',
      rows: [
        { controls: [ctl('knob', 0, 'Threshold'), ctl('knob', 1, 'Ratio'), ctl('spacer', null), ctl('meter', 8, 'Gain', { rawWidget: 'meterGainVert' })] },
        { controls: [ctl('dropdown', 4, 'Impedance'), ctl('toggle', 9, 'Mode'), ctl('slider', 5, 'Level')] },
        { controls: [ctl('button', 6, 'Bypass', { rawWidget: 'btnBypass' })] }
      ]
    }
  ]);

  it('lays rows out in cells with view sizes and source rows', () => {
    const b = buildDeviceLayoutBoardV2(lay, catalog)!;
    expect(b.v).toBe(2);
    expect(b.pageOrder).toEqual(['Gate']);
    expect(b.page).toBe('Gate');
    const G = b.boards.Gate!;
    expect(find(G, 'k0')).toMatchObject({ id: 'w0.k0', view: 'knob', x: 0, y: 0, w: 2, h: 2, row: 0 });
    expect(find(G, 'k1')).toMatchObject({ x: 2, y: 0, row: 0 });
    // The meter spans both rows and moves right to clear the slider.
    expect(find(G, 'meter')).toMatchObject({ view: 'meter', x: 10, y: 0, w: 2, h: 4, row: 0 });
    expect(find(G, 'e4')).toMatchObject({ view: 'select', x: 0, y: 2, row: 1 });
    expect(find(G, 'e9')).toMatchObject({ view: 'switch', x: 2, y: 2, row: 1 });
    expect(find(G, 'k5')).toMatchObject({ view: 'slider', x: 4, y: 2, w: 6, h: 1, row: 1 });
    expect(G.some((i) => 'key' in i && i.key === 'bypass')).toBe(false); // the header shows it
    expect(b.variantSig).toBe(layoutVariantSig(lay));
    // as before the fixed area: the bypass button on its row
    expect(find(buildDeviceLayoutBoardV2(lay, catalog, { withoutFixed: true })!.boards.Gate!, 'bypass')).toMatchObject({ view: 'action', x: 0, y: 6, w: 2, h: 1, row: 2 });
  });

  it('wraps a row wider than 24 cells onto a new line of the same row', () => {
    const params = Array.from({ length: 14 }, (_, i) => ({ id: 100 + i, name: `P${i}` }));
    const cat = buildCatalog({ params, enums: [] });
    const b = buildDeviceLayoutBoardV2(
      layout([{ name: 'Wide', rows: [{ controls: params.map((p) => ctl('knob', p.id)) }, { controls: [ctl('knob', 100)] }] }]),
      cat
    )!;
    const W = b.boards.Wide!;
    expect(bbox(W).C).toBeLessThanOrEqual(MAXC);
    expect(find(W, 'k111')).toMatchObject({ x: 22, y: 0, row: 0 });
    expect(find(W, 'k112')).toMatchObject({ x: 0, y: 2, row: 0 });
    // the duplicate in row 1 is skipped (a key appears once per page)
    expect(W.filter((i) => 'key' in i && i.key === 'k100')).toHaveLength(1);
  });

  it('puts unreferenced catalog entries on a trailing More page (no paramScope)', () => {
    const b = buildDeviceLayoutBoardV2(layout([{ name: 'P', rows: [{ controls: [ctl('knob', 0)] }] }]), catalog)!;
    expect(b.pageOrder).toEqual(['P', 'More']);
    const more = b.boards.More!;
    expect(more.map((i) => ('key' in i ? i.key : ''))).toEqual(['k1', 'k5', 'e4', 'e9', 'meter']);
    expect(find(more, 'k1')).toMatchObject({ x: 0, y: 0, w: 2, h: 2 });
    expect(find(more, 'meter')).toMatchObject({ x: 8, y: 0, w: 2, h: 4 });
  });

  it('keeps overflow controls reachable in additional two-row pages (no paramScope)', () => {
    const params = Array.from({ length: 30 }, (_, id) => ({ id, name: `P${id}` }));
    const l = layout([{ name: 'P', rows: [{ controls: [ctl('knob', 0)] }] }]);
    const b = buildDeviceLayoutBoardV2(l, buildCatalog({ params, enums: [] }))!;
    expect(b.pageOrder).toEqual(['P', 'More', 'More 2']);
    expect(bbox(b.boards.More!).R).toBe(4);
    expect(bbox(b.boards['More 2']!).R).toBe(2);
    expect([...b.boards.More!, ...b.boards['More 2']!].map((c) => 'key' in c && c.key)).toEqual(params.slice(1).map(({ id }) => `k${id}`));
  });

  it('uses the graphic EQ controls for the live gains once and keeps unrelated page choices', () => {
    const eqPage = { name: 'Output EQ', rows: [{ controls: [ctl('slider', 0), ctl('slider', 1)] }],
      pageControls: [ctl('dropdown', 4, 'Type'), ctl('graph', null, 'Output EQ', { graphKey: 'outputEq' })] };
    const c = buildCatalog({
      params: [{ id: 0, name: '120 Hz' }, { id: 1, name: '240 Hz' }], enums: [{ id: 4, name: 'Type', options: opts(4) }],
      eqBandCount: 5,
      visuals: [{ key: 'outputEq', title: 'Output EQ', kind: 'eq', mode: 'graphic', roles: {}, bands: [
        { key: 'low', centerHz: 120, gain: 0 }, { key: 'high', centerHz: 240, gain: 1 }
      ] }]
    });
    const b = buildDeviceLayoutBoardV2(layout([eqPage]), c)!;
    expect(b.pageOrder).toEqual(['Output EQ']);
    // the stamped output-EQ slot is the editable eq tile, first at full width; the page's own Type choice
    // (not a served band TYPE) follows below it
    expect(b.boards['Output EQ']!.flatMap((it) => 'key' in it ? [it.key] : [])).toEqual(['eq', 'e4']);
    expect(find(b.boards['Output EQ']!, 'eq')).toMatchObject({ view: 'eq', x: 0, y: 0, w: 24, h: 4 });
    expect(find(b.boards['Output EQ']!, 'e4')).toMatchObject({ x: 0, y: 4 });
    expect(bbox(b.boards['Output EQ']!).R).toBe(6);
  });

  it('puts the EQ tile in the place of a graphic EQ’s faders so it never falls onto More', () => {
    const c = buildCatalog({
      params: [{ id: 0, name: '31 Hz' }, { id: 1, name: '62 Hz' }],
      enums: [],
      eqBandCount: 10,
      visuals: [{ key: 'geq', title: 'Graphic EQ', kind: 'eq', mode: 'graphic', roles: {}, bands: [
        { key: 'low', centerHz: 31, gain: 0 }, { key: 'high', centerHz: 62, gain: 1 }
      ] }]
    });
    const eqPage = { name: 'Graphic EQ', rows: [{ controls: [ctl('slider', 0, '31 Hz'), ctl('slider', 1, '62 Hz')] }] };
    const b = buildDeviceLayoutBoardV2(layout([eqPage]), c)!;

    expect(b.pageOrder).toEqual(['Graphic EQ']);
    const page = b.boards['Graphic EQ']!;
    expect(find(page, 'eq')).toMatchObject({ view: 'eq', x: 0, y: 0 });
    // the gains are drawn by the tile: neither a fader nor a second control stays on the page
    expect(page.filter((it) => 'key' in it).map((it) => (it as { key: string }).key)).toEqual(['eq']);
    // and no `eq` entry reaches a More page
    expect(b.pageOrder.some((name) => name.startsWith('More'))).toBe(false);
  });

  it('injects the fader’s own EQ style into the tile that replaces it', () => {
    const c = buildCatalog({
      params: [{ id: 0, name: '31 Hz' }, { id: 1, name: '62 Hz' }],
      enums: [],
      eqViews: ['eqIn', 'eqOut'],
      visuals: [{ key: 'outputEq', title: 'Output EQ', kind: 'eq', mode: 'graphic', roles: {}, bands: [
        { key: 'low', centerHz: 31, gain: 0 }, { key: 'high', centerHz: 62, gain: 1 }
      ] }]
    });
    const eqPage = { name: 'Output EQ', rows: [{ controls: [ctl('slider', 0), ctl('slider', 1)] }] };
    const b = buildDeviceLayoutBoardV2(layout([eqPage]), c)!;
    expect(find(b.boards['Output EQ']!, 'eq')).toMatchObject({ view: 'eqOut', x: 0, y: 0 });
  });

  it('keeps a PEQ page’s five band-type enums in place and drops only gain / frequency / Q', () => {
    const bands = [0, 1, 2, 3, 4].map((i) => ({ key: `b${i}`, freq: i, gain: 20 + i, q: 10 + i, type: 30 + i }));
    const c = buildCatalog({
      params: [
        ...[0, 1, 2, 3, 4].map((i) => ({ id: i, name: `Freq ${i}` })),
        ...[10, 11, 12, 13, 14].map((i) => ({ id: i, name: `Q ${i}` })),
        ...[20, 21, 22, 23, 24].map((i) => ({ id: i, name: `Gain ${i}` }))
      ],
      enums: [30, 31, 32, 33, 34].map((id) => ({ id, name: `Type ${id}`, options: opts(3) })),
      eqViews: ['eqPeq'],
      visuals: [{ key: 'peq', title: 'Parametric EQ', kind: 'eq', mode: 'parametric', roles: {}, bands }]
    });
    const rows = bands.map((b) => ({
      controls: [ctl('knob', b.freq, `Freq ${b.freq}`), ctl('knob', b.gain, `Gain ${b.gain}`), ctl('knob', b.q, `Q ${b.q}`), ctl('dropdown', b.type, `Type ${b.type}`)]
    }));
    const b = buildDeviceLayoutBoardV2(layout([{ name: 'Parametric EQ', rows }]), c)!;
    const page = b.boards['Parametric EQ']!;
    // the band type enums stay (the tile cannot change them); no gain / freq / Q knob remains
    expect(page.filter((it) => 'key' in it).map((it) => (it as { key: string }).key)).toEqual(['eq', 'e30', 'e31', 'e32', 'e33', 'e34']);
    expect(page.some((it) => 'key' in it && /^k(?:[0-4]|1[0-4]|2[0-4])$/.test(it.key))).toBe(false);
    expect(find(page, 'eq')).toMatchObject({ view: 'eqPeq' });
    expect(find(page, 'e30')).toMatchObject({ view: 'select' });
  });

  it('a Q shared by several bands of one EQ stays a knob; a single-band Q is represented', () => {
    const params = [
      { id: 0, name: 'P1 Freq' },
      { id: 1, name: 'P1 Gain' },
      { id: 2, name: 'P2 Freq' },
      { id: 3, name: 'P2 Gain' },
      { id: 9, name: 'Filter Q' }
    ];
    const rows = [{
      name: 'EQ',
      rows: [{
        controls: [
          ctl('knob', 0, 'P1 Freq'), ctl('knob', 1, 'P1 Gain'), ctl('knob', 2, 'P2 Freq'), ctl('knob', 3, 'P2 Gain'), ctl('knob', 9, 'Filter Q')
        ]
      }]
    }];
    const eqVisual = (bands: NonNullable<BlockVisual['bands']>): BlockVisual => ({ key: 'delayEq', title: 'Delay EQ', kind: 'eq', mode: 'parametric', roles: {}, bands });

    // DELAY_FILTERQ is one Q for both cuts: the tile does not draw it, so the page keeps the knob
    const shared = buildCatalog({ params, enums: [], eqViews: ['eqPeq'], visuals: [eqVisual([{ key: 'p1', freq: 0, gain: 1, q: 9 }, { key: 'p2', freq: 2, gain: 3, q: 9 }])] });
    const a = buildDeviceLayoutBoardV2(layout(rows), shared)!;
    expect(find(a.boards.EQ!, 'eq')).toMatchObject({ view: 'eqPeq' });
    expect(a.boards.EQ!.some((i) => 'key' in i && i.key === 'k9')).toBe(true);
    expect(a.boards.EQ!.some((i) => 'key' in i && i.key === 'k0')).toBe(false);

    // a band's OWN Q is drawn by the tile: no knob left
    const single = buildCatalog({ params, enums: [], eqViews: ['eqPeq'], visuals: [eqVisual([{ key: 'p1', freq: 0, gain: 1, q: 9 }])] });
    const b = buildDeviceLayoutBoardV2(layout(rows), single)!;
    expect(b.boards.EQ!.some((i) => 'key' in i && i.key === 'k9')).toBe(false);
  });

  it('the swapped eq tile keeps the eq footprint: a band control’s declared size never shrinks it', () => {
    const gains = [100, 160, 250, 400, 640, 1000, 1600, 2500, 4000, 6400];
    const c = buildCatalog({
      params: gains.map((hz, i) => ({ id: i, name: `${hz} Hz` })),
      enums: [],
      eqViews: ['eq'],
      visuals: [{ key: 'eq', title: 'EQ', kind: 'eq', mode: 'graphic', roles: {}, bands: gains.map((hz, i) => ({ key: `FUZZ_EQ${i + 1}`, centerHz: hz, gain: i })) }]
    });
    // The real Drive's page: sliders declaring one slot wide by two tall (3×2 cells as a slider). Six of the
    // ten make a strict majority of the visual; they fit one line, so the page is two rows tall.
    const band = (i: number, extra: Partial<LayoutControl> = {}) => ctl('slider', i, '', { size: { w: 1, h: 2 }, ...extra });
    const eqPage = { name: 'Graphic EQ', rows: [{ controls: gains.slice(0, 6).map((_, i) => band(i)) }] };

    // rows path (the page takes no positions)
    const modes: string[] = [];
    const rows = buildDeviceLayoutBoardV2(layout([eqPage]), c, { onPage: (_p, mode) => modes.push(mode) })!;
    expect(modes).not.toEqual(['rows-only']); // the entries path, not the fallback rung
    expect(find(rows.boards['Graphic EQ']!, 'eq')).toMatchObject({ view: 'eq', x: 0, y: 0, w: 24, h: 4 });

    // the rows-only rung (a nudge pushes the rows placement past the budget); before WP9 the page had no
    // EQ recipe, so that rung is reached
    const nudged = { ...eqPage, rows: eqPage.rows.map((r) => ({ controls: r.controls.map((x) => ({ ...x, placement: { offsetY: 120 } })) })) };
    const modesOnly: string[] = [];
    const rowsOnly = buildDeviceLayoutBoardV2(layout([nudged]), c, { onPage: (_p, mode) => modesOnly.push(mode), legacyPreWp9: true })!;
    expect(modesOnly).toEqual(['rows-only']);
    expect(find(rowsOnly.boards['Graphic EQ']!, 'eq')).toMatchObject({ view: 'eq', w: 8, h: 4 });
  });

  it('a stamped eq slot also takes the eq footprint, not the graph slot’s declared size', () => {
    const c = buildCatalog({
      params: [{ id: 0, name: 'A' }, { id: 1, name: 'B' }],
      enums: [],
      eqViews: ['eq'],
      visuals: [{ key: 'eq', title: 'EQ', kind: 'eq', mode: 'graphic', roles: {}, bands: [{ key: 'b0', centerHz: 100, gain: 0 }, { key: 'b1', centerHz: 160, gain: 1 }] }]
    });
    const at = (x: number) => ({ placement: { positionExact: `${x},50` } });
    const page = {
      name: 'Graphic EQ',
      rows: [{ controls: [ctl('knob', 0, 'A', at(305)), ctl('knob', 1, 'B', at(400))] }],
      // a real graph slot declares a smaller size (one slot wide, two tall): the tile is 8×4 regardless
      pageControls: [ctl('graph', null, 'EQ', { graphKey: 'eq', size: { w: 1, h: 2 }, ...at(600) })]
    };
    const modes: string[] = [];
    const b = buildDeviceLayoutBoardV2(layout([page]), c, { onPage: (_p, mode) => modes.push(mode) })!;
    expect(modes).toHaveLength(1); // one page: the stamped slot is its tile
    expect(find(b.boards['Graphic EQ']!, 'eq')).toMatchObject({ view: 'eq', x: 0, y: 0, w: 24, h: 4 });
  });

  it('a band param shared with another page stays a knob there (the amp Preamp HPF is the Input EQ low cut)', () => {
    const c = buildCatalog({
      params: [
        { id: 0, name: 'Low Cut' }, { id: 1, name: 'Peak Freq' }, { id: 2, name: 'Peak Gain' },
        { id: 3, name: 'Peak Q' }, { id: 4, name: 'High Cut' }, { id: 12, name: 'HPF' }, { id: 13, name: 'LPF' }
      ],
      enums: [{ id: 104, name: 'Input EQ Type', options: opts(3) }],
      eqViews: ['eqIn'],
      visuals: [{ key: 'inputEq', title: 'Input EQ', kind: 'eq', mode: 'parametric', roles: {}, bands: [
        { key: 'peak', freq: 1, gain: 2, q: 3, type: 104 },
        { key: 'lowCut', freq: 12, shape: 'lowcut' },
        { key: 'highCut', freq: 4, shape: 'highcut' }
      ] }]
    });
    const preamp = { name: 'Preamp', rows: [{ controls: [ctl('knob', 12, 'HPF'), ctl('knob', 13, 'LPF')] }] };
    const input = {
      name: 'Input EQ',
      rows: [{ controls: [ctl('dropdown', 104, 'Input EQ Type'), ctl('knob', 1, 'Peak Freq'), ctl('knob', 2, 'Peak Gain'), ctl('knob', 3, 'Peak Q'), ctl('graph', null, 'Input EQ', { graphKey: 'inputEq' })] }]
    };
    const b = buildDeviceLayoutBoardV2(layout([preamp, input]), c)!;
    // one shared band knob does not make the Preamp page an EQ page: it keeps HPF/LPF and gets no tile
    const pre = b.boards.Preamp!.filter((it) => 'key' in it).map((it) => (it as { key: string }).key);
    expect(pre).toEqual(['k12', 'k13']);
    expect(pre).not.toContain('eq');
    // the Input EQ page is: its type enum stays (under the band it shapes), the band controls leave, and
    // the stamped slot is the tile, first at full width
    const eqPage = b.boards['Input EQ']!;
    expect(eqPage.filter((it) => 'key' in it).map((it) => (it as { key: string }).key)).toEqual(['eq', 'e104']);
    expect(find(eqPage, 'eq')).toMatchObject({ view: 'eqIn', x: 0, y: 0, w: 24, h: 4 });
    expect(find(eqPage, 'e104')).toMatchObject({ x: 0, y: 4 });
  });

  it('a page is an EQ page only with a STRICT majority of the visual’s band controls', () => {
    const c = buildCatalog({
      params: [
        { id: 1, name: 'Peak Freq' }, { id: 2, name: 'Peak Gain' }, { id: 3, name: 'Peak Q' },
        { id: 12, name: 'HPF' }
      ],
      enums: [],
      eqViews: ['eqIn'],
      visuals: [{ key: 'inputEq', title: 'Input EQ', kind: 'eq', mode: 'parametric', roles: {}, bands: [
        { key: 'peak', freq: 1, gain: 2, q: 3 },
        { key: 'lowCut', freq: 12, shape: 'lowcut' }
      ] }]
    });
    // four band keys; two shared knobs on one page are exactly half — NOT an EQ page (no tile, knobs stay)
    const half = { name: 'Shared', rows: [{ controls: [ctl('knob', 1, 'Peak Freq'), ctl('knob', 12, 'HPF')] }] };
    const b = buildDeviceLayoutBoardV2(layout([half]), c)!;
    const keys = (list: BeItem[]) => list.filter((it) => 'key' in it).map((it) => (it as { key: string }).key);
    expect(keys(b.boards.Shared!)).toEqual(['k1', 'k12']);
    expect(b.boards.Shared!.some((it) => 'key' in it && it.key === 'eq')).toBe(false);
    // three of the four keys is a strict majority: the tile takes the page
    const most = { name: 'Most', rows: [{ controls: [ctl('knob', 1, 'Peak Freq'), ctl('knob', 2, 'Peak Gain'), ctl('knob', 3, 'Peak Q')] }] };
    const p = buildDeviceLayoutBoardV2(layout([most]), c)!;
    expect(find(p.boards.Most!, 'eq')).toMatchObject({ view: 'eqIn' });
  });

  it('draws a parametric EQ with the tile: its bands leave the page and the Input EQ view takes their place', () => {
    const c = buildCatalog({
      params: [
        { id: 0, name: 'Low Cut' }, { id: 1, name: 'Peak Freq' }, { id: 2, name: 'Peak Gain' },
        { id: 3, name: 'Peak Q' }, { id: 4, name: 'High Cut' }
      ],
      enums: [{ id: 5, name: 'Peak Type', options: opts(3) }],
      eqViews: ['eqIn'],
      visuals: [{ key: 'inputEq', title: 'Input EQ', kind: 'eq', mode: 'parametric', roles: {}, bands: [
        { key: 'peak', freq: 1, gain: 2, q: 3, type: 5 },
        { key: 'lowCut', freq: 0, shape: 'lowcut' },
        { key: 'highCut', freq: 4, shape: 'highcut' }
      ] }]
    });
    const inputPage = {
      name: 'Input EQ',
      rows: [
        { controls: [ctl('knob', 1, 'Peak Freq'), ctl('knob', 2, 'Peak Gain'), ctl('knob', 3, 'Peak Q'), ctl('dropdown', 5, 'Peak Type')] },
        { controls: [ctl('knob', 0, 'Low Cut'), ctl('knob', 4, 'High Cut')] }
      ]
    };
    const b = buildDeviceLayoutBoardV2(layout([inputPage]), c)!;
    const page = b.boards['Input EQ']!;
    // gain / freq / Q and both cuts are drawn by the tile; the band TYPE enum stays where the layout put it
    expect(page.filter((it) => 'key' in it).map((it) => (it as { key: string }).key)).toEqual(['eq', 'e5']);
    expect(find(page, 'eq')).toMatchObject({ view: 'eqIn' });
    expect(find(page, 'e5')).toMatchObject({ view: 'select' });
  });

  it('gives the amp’s Input EQ and Output EQ one editable tile each, in their own style on their own page', () => {
    const gains = [62, 125, 250, 500, 1000, 2000, 4000, 8000];
    const c = buildCatalog({
      params: [
        { id: 0, name: 'Low Cut' }, { id: 1, name: 'Peak Freq' }, { id: 2, name: 'Peak Gain' },
        { id: 3, name: 'Peak Q' }, { id: 4, name: 'High Cut' },
        ...gains.map((hz, i) => ({ id: 10 + i, name: `${hz} Hz` }))
      ],
      enums: [{ id: 5, name: 'Peak Type', options: opts(3) }],
      eqViews: ['eqIn', 'eqOut'],
      visuals: [
        { key: 'inputEq', title: 'Input EQ', kind: 'eq', mode: 'parametric', roles: {}, bands: [
          { key: 'peak', freq: 1, gain: 2, q: 3, type: 5 },
          { key: 'lowCut', freq: 0, shape: 'lowcut' },
          { key: 'highCut', freq: 4, shape: 'highcut' }
        ] },
        { key: 'outputEq', title: 'Output EQ', kind: 'eq', mode: 'graphic', roles: {}, bands: gains.map((hz, i) => ({ key: `b${i}`, centerHz: hz, gain: 10 + i })) }
      ]
    });
    // the input page has its bands but no graph slot; the output page carries the stamped graph slot
    const inputPage = {
      name: 'Input EQ',
      rows: [{ controls: [ctl('knob', 1, 'Peak Freq'), ctl('knob', 2, 'Peak Gain'), ctl('knob', 3, 'Peak Q'), ctl('dropdown', 5, 'Peak Type'), ctl('knob', 0, 'Low Cut'), ctl('knob', 4, 'High Cut')] }]
    };
    const outputPage = {
      name: 'Output EQ',
      rows: [{ controls: gains.map((_, i) => ctl('slider', 10 + i)) }],
      pageControls: [ctl('graph', null, 'Output EQ', { graphKey: 'outputEq' })]
    };
    const b = buildDeviceLayoutBoardV2(layout([inputPage, outputPage]), c)!;

    expect(b.pageOrder).toEqual(['Input EQ', 'Output EQ']);
    const input = b.boards['Input EQ']!;
    const output = b.boards['Output EQ']!;
    // the Input EQ keeps its band-type enum (the tile only reads the shape); the Output EQ's own controls too
    expect(input.filter((it) => 'key' in it).map((it) => (it as { key: string }).key)).toEqual(['eq', 'e5']);
    expect(output.filter((it) => 'key' in it).map((it) => (it as { key: string }).key)).toEqual(['eq']);
    expect(find(input, 'eq')).toMatchObject({ view: 'eqIn' });
    expect(find(output, 'eq')).toMatchObject({ view: 'eqOut' });
    expect(find(input, 'e5')).toMatchObject({ view: 'select' });
    // both are views of ONE tile: no read-only graph twin of either EQ is in the catalog
    expect(c.find((x) => x.key === 'eq')?.views).toEqual(['eqIn', 'eqOut']);
    expect(c.some((x) => x.kind === 'graph')).toBe(false);
    expect(b.pageOrder.some((name) => name.startsWith('More'))).toBe(false);
  });

  it('draws a Drive’s plain eq visual with one tile where its ten faders were', () => {
    const gains = [100, 160, 250, 400, 640, 1000, 1600, 2500, 4000, 6400];
    const c = buildCatalog({
      params: [...gains.map((hz, i) => ({ id: i, name: `${hz} Hz` })), { id: 30, name: 'Level' }],
      enums: [],
      eqViews: ['eq'],
      visuals: [{ key: 'eq', title: 'EQ', kind: 'eq', mode: 'graphic', roles: {}, bands: gains.map((hz, i) => ({ key: `FUZZ_EQ${i + 1}`, centerHz: hz, gain: i, shape: 'bell' })) }]
    });
    const page = { name: 'Graphic EQ', rows: [{ controls: gains.map((_, i) => ctl('slider', i)) }, { controls: [ctl('knob', 30, 'Level')] }] };
    const b = buildDeviceLayoutBoardV2(layout([page]), c)!;
    expect(b.pageOrder).toEqual(['Graphic EQ']);
    const g = b.boards['Graphic EQ']!;
    // the ten faders are gone; the eq tile and the page's own Level knob remain
    expect(new Set(g.filter((it) => 'key' in it).map((it) => (it as { key: string }).key))).toEqual(new Set(['eq', 'k30']));
    expect(find(g, 'eq')).toMatchObject({ view: 'eq' });
  });

  it('makes repeated page names unique and skips empty pages', () => {
    const b = buildDeviceLayoutBoardV2(
      layout([
        { name: 'Gate', rows: [{ controls: [ctl('knob', 0)] }] },
        { name: 'Nothing', rows: [{ controls: [ctl('label', null, 'Title')] }] },
        { name: 'Gate', rows: [{ controls: [ctl('knob', 1)] }] }
      ]),
      catalog
    )!;
    expect(b.pageOrder.slice(0, 2)).toEqual(['Gate', 'Gate 2']);
  });

  it('returns null without renderable controls', () => {
    expect(buildDeviceLayoutBoardV2(null, catalog)).toBeNull();
    expect(buildDeviceLayoutBoardV2(layout([]), catalog)).toBeNull();
    expect(buildDeviceLayoutBoardV2(layout([{ name: 'X', rows: [{ controls: [ctl('spacer', null)] }] }]), catalog)).toBeNull();
  });

  it('gives a key used on two pages page-qualified, deterministic ids', () => {
    const twoPages = layout([
      { name: 'A', rows: [{ controls: [ctl('knob', 0), ctl('knob', 1)] }] },
      { name: 'B', rows: [{ controls: [ctl('knob', 0)] }] }
    ]);
    const keys = catalog.map((c) => c.key);
    const first = normalizeBoard(buildDeviceLayoutBoardV2(twoPages, catalog)!, keys);
    const second = normalizeBoard(buildDeviceLayoutBoardV2(twoPages, catalog)!, keys);
    expect(find(first.boards.A!, 'k0').id).toBe('w0.k0');
    expect(find(first.boards.B!, 'k0').id).toBe('w1.k0');
    expect(find(first.boards.More!, 'k5').id).toBe('w2.k5');
    expect(second).toEqual(first);
    const ids = first.pageOrder.flatMap((p) => first.boards[p]!.map((i) => i.id));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('is already normal (normalizeBoard changes nothing)', () => {
    const b = buildDeviceLayoutBoardV2(lay, catalog)!;
    expect(normalizeBoard(b, catalog.map((c) => c.key))).toEqual(b);
  });

  // a page with exact positions (pixels, top-left), a section title and a mixer section without positions
  const at = (x: number, y: number) => ({ placement: { positionExact: `${x},${y}` } });
  const ampPage = {
    name: 'Amp',
    rows: [
      {
        section: 'parameters',
        controls: [
          ctl('label', null, 'GAIN', { rawWidget: 'sectionLabel', ...at(305, 29) }),
          ctl('knob', 0, 'Threshold', at(305, 50)),
          ctl('knob', 1, 'Ratio', at(397, 50)),
          ctl('toggle', 9, 'Mode', at(305, 210)),
          ctl('knob', 5, 'Level', at(397, 210))
        ]
      },
      { section: 'mixer', controls: [ctl('dropdown', 4, 'Impedance'), ctl('button', 6, 'Bypass', { rawWidget: 'btnBypass' })] }
    ]
  };
  // a page of four single-control rows: 8 rows high by rows, so the block's height budget is 8
  const tallPage = { name: 'Tall', rows: [0, 1, 5].map((id) => ({ controls: [ctl('knob', id, 'K')] })).concat([{ controls: [ctl('dropdown', 4, 'Impedance')] }]) };
  const positioned = layout([ampPage, tallPage]);

  it('as before the fixed area — exact positions: knob slot = 2 cells, a title line above, the mixer section below a divider', () => {
    const modes: string[] = [];
    const b = buildDeviceLayoutBoardV2(positioned, catalog, { withoutFixed: true, onPage: (p, m) => modes.push(`${p}:${m}`) })!;
    expect(b.fixed).toBeUndefined();
    expect(modes).toEqual(['Amp:positioned', 'Tall:rows']);
    expect(b.pageOrder).toEqual(['Amp', 'Tall', 'More']);
    const A = b.boards.Amp!;
    expect(A.find((i) => 'kind' in i && i.kind === 'hdiv' && i.label === 'GAIN')).toMatchObject({ x: 0, y: 0, w: 4 });
    expect(find(A, 'k0')).toMatchObject({ x: 0, y: 0 });
    expect(find(A, 'k1')).toMatchObject({ x: 2, y: 0 });
    expect(find(A, 'e9')).toMatchObject({ x: 0, y: 2, view: 'switch' });
    expect(find(A, 'k5')).toMatchObject({ x: 2, y: 2 });
    expect(A.find((i) => 'kind' in i && i.label === 'Mixer')).toMatchObject({ kind: 'hdiv', x: 0, y: 4, h: 0 });
    expect(find(A, 'e4')).toMatchObject({ x: 0, y: 4, view: 'select' });
    expect(find(A, 'bypass')).toMatchObject({ x: 2, y: 4, view: 'action' });
    expect(b.boards.More!.map((i) => ('key' in i ? i.key : ''))).toEqual(['meter']);
    expect(b.variantSig).toBe(layoutVariantSig(positioned));
    const keys = catalog.map((c) => c.key);
    expect(normalizeBoard(b, keys)).toEqual(b);
    expect(buildDeviceLayoutBoardV2(positioned, catalog, { withoutFixed: true })).toEqual(b);
  });

  it('the default: the repeated mixer control is in the fixed area, the rest keeps its positions and its title line', () => {
    const modes: string[] = [];
    const b = buildDeviceLayoutBoardV2(positioned, catalog, { onPage: (p, m) => modes.push(`${p}:${m}`) })!;
    expect(modes).toEqual(['Amp:positioned', 'Tall:rows']);
    const A = b.boards.Amp!;
    expect(find(A, 'k0')).toMatchObject({ x: 0, y: 0 });
    expect(find(A, 'k5')).toMatchObject({ x: 2, y: 2 });
    // the GAIN title stays: a two-row re-flow that dropped it would not be the device layout
    expect(A.find((i) => 'kind' in i && i.label === 'GAIN')).toMatchObject({ kind: 'hdiv', x: 0, y: 0 });
    // the mixer row is gone: no divider for it, nothing under the knobs
    expect(A.some((i) => 'kind' in i && i.label === 'Mixer')).toBe(false);
    expect(bbox(A).R).toBe(4);
    // the shared parameter controls (k0, k1, k5) would leave "Tall" empty: they stay, only the mixer's moves
    expect(b.fixed).toEqual({ cols: 2, items: [{ id: 'wf.e4', key: 'e4', view: 'select', x: 0, y: 0, w: 2, h: 2 }] });
    expect(b.boards.Tall!.map((i) => ('key' in i ? i.key : ''))).toEqual(['k0', 'k1', 'k5']);
    const keys = catalog.map((c) => c.key);
    expect(normalizeBoard(b, keys)).toEqual(b);
    expect(buildDeviceLayoutBoardV2(positioned, catalog)).toEqual(b);
  });

  it('height budget: what remains by rows only plus the title lines, never taller than rows only with everything', () => {
    const tallest = (b: ReturnType<typeof buildDeviceLayoutBoardV2>) => Math.max(...b!.pageOrder.map((p) => bbox(b!.boards[p]!).R));
    const alone = layout([ampPage]);
    const modes = (o: DeviceLayoutBoardOptions) => {
      const out: string[] = [];
      buildDeviceLayoutBoardV2(alone, catalog, { ...o, onPage: (p, m) => out.push(`${p}:${m}`) });
      return out;
    };
    // before: rows only with everything is 4 high (the Amp page and the meter on "More"), and the positioned
    // page (7 rows with its title line and divider, 6 / 6 without) gave way to plain rows
    expect(tallest(buildDeviceLayoutBoardV2(alone, catalog, { rowFlowOnly: true }))).toBe(4);
    expect(modes({ withoutFixed: true })).toEqual(['Amp:rows']);
    // now the mixer is off the page: its positions fit the same height (the title line would be a fifth row).
    // This page has no titles to lose, so the two-row re-flow applies.
    expect(modes({})).toEqual(['Amp:positioned']);
    expect(tallest(buildDeviceLayoutBoardV2(alone, catalog))).toBeLessThanOrEqual(4);
    // Amp keeps its title row. Tall needs six cells and retains its layout.
    const both = buildDeviceLayoutBoardV2(positioned, catalog)!;
    expect(bbox(both.boards.Amp!).R).toBe(4);
    expect(tallest(both)).toBe(6);
    expect(tallest(buildDeviceLayoutBoardV2(positioned, catalog, { withoutFixed: true }))).toBe(8);
  });

  it('height budget: removed mixer rows cannot leave an arbitrarily tall positioned page', () => {
    const c = buildCatalog({ params: Array.from({ length: 10 }, (_, id) => ({ id, name: `P${id}` })), enums: [] });
    const l = layout([{ name: 'Basic', rows: [
      { section: 'parameters', controls: [ctl('knob', 0, 'P0', at(305, 50)), ctl('knob', 1, 'P1', at(397, 50)), ctl('knob', 2, 'P2', at(397, 142)), ctl('knob', 3, 'P3', at(397, 234))] },
      ...[4, 5, 6, 7, 8, 9].map((id) => ({ section: 'mixer', controls: [ctl('knob', id)] }))
    ] }]);
    const previous = buildDeviceLayoutBoardV2(l, c, { rowFlowOnly: true })!;
    expect(bbox(previous.boards.Basic!).R).toBe(14);
    const board = buildDeviceLayoutBoardV2(l, c)!;
    expect(bbox(board.boards.Basic!).R).toBeLessThanOrEqual(4);
  });

  it('height budget: newly served page-level controls may make the rows-only floor taller', () => {
    const c = buildCatalog({ params: [0, 1].map((id) => ({ id, name: `P${id}` })), enums: [] });
    const l = layout([{ name: 'Main', rows: [{ section: 'parameters', controls: [ctl('knob', 0, 'P0', at(305, 50))] }], pageControls: [ctl('knob', 1, 'P1', at(305, 141))] }]);
    const modes: string[] = [];
    const board = buildDeviceLayoutBoardV2(l, c, { onPage: (_p, mode) => modes.push(mode) })!;
    expect(bbox(buildDeviceLayoutBoardV2(l, c, { rowFlowOnly: true })!.boards.Main!).R).toBe(2);
    expect(bbox(board.boards.Main!).R).toBe(4);
    expect(modes).toEqual(['positioned']);
  });

  it('rowFlowOnly builds the previous default: rows only, no positions, no dividers', () => {
    const b = buildDeviceLayoutBoardV2(positioned, catalog, { rowFlowOnly: true })!;
    const A = b.boards.Amp!;
    expect(A.some((i) => 'kind' in i)).toBe(false);
    expect(find(A, 'k0')).toMatchObject({ x: GAP_CELLS, y: 0, row: 0 }); // the title was a gap
    expect(find(A, 'e4')).toMatchObject({ x: 0, y: 2, row: 1 });
    // without placement data and sections both previous builds agree
    expect(buildDeviceLayoutBoardV2(lay, catalog, { rowFlowOnly: true })).toEqual(buildDeviceLayoutBoardV2(lay, catalog, { withoutFixed: true }));
  });

  it('hasDeviceLayoutBoard: a layout with a control the catalog shows', () => {
    expect(hasDeviceLayoutBoard(positioned, catalog)).toBe(true);
    expect(hasDeviceLayoutBoard(layout([{ name: 'X', rows: [{ controls: [ctl('spacer', null), ctl('knob', 77, 'Gone')] }] }]), catalog)).toBe(false);
    expect(hasDeviceLayoutBoard(null, catalog)).toBe(false);
  });

  // ── controls of another block (AXIS-93): never seeded onto the open block's same-numbered params ──
  describe('cross-block refs', () => {
    const xref = (paramId: number, label: string, effectId?: number): LayoutControl =>
      ctl('knob', paramId, label, {
        crossBlock: { effect: 'ID_GLOBAL', family: 'GLOBAL', paramName: `GLOBAL_${label.toUpperCase()}`, paramId, ...(effectId != null ? { effectId } : {}) }
      });
    // pid 0 / 5 are ALSO params of the open block (Threshold / Level): the ref must not bind to them
    const mixed = layout([
      { name: 'Main', rows: [{ controls: [ctl('knob', 1, 'Ratio'), xref(0, 'Metronome'), ctl('knob', 5, 'Level')] }] },
      { name: 'Global', rows: [{ controls: [xref(0, 'Metronome'), xref(5, 'Volume')] }] }
    ]);

    it('a ref stays a gap (keeps its slot) in the positioned and the rows-only default', () => {
      for (const b of [buildDeviceLayoutBoardV2(mixed, catalog)!, buildDeviceLayoutBoardV2(mixed, catalog, { rowFlowOnly: true })!]) {
        const M = b.boards.Main!;
        expect(find(M, 'k1')).toMatchObject({ x: 0 });
        expect(find(M, 'k5')).toMatchObject({ x: 2 + GAP_CELLS }); // the ref left its slot empty
        expect(M.some((i) => 'key' in i && i.key === 'k0')).toBe(false);
        // a page of refs only has nothing to show (k0 ends up on More with the other unplaced entries)
        expect(b.pageOrder).not.toContain('Global');
        expect(b.boards.More!.some((i) => 'key' in i && i.key === 'k0')).toBe(true);
      }
    });

    it('the open block’s effect id alone does not bind a ref without one', () => {
      expect(buildDeviceLayoutBoardV2(mixed, catalog, { effectId: 46 })!.boards.Main!.some((i) => 'key' in i && i.key === 'k0')).toBe(false);
    });

    it('a ref naming the open block by effect id binds', () => {
      const own = layout([{ name: 'Main', rows: [{ controls: [ctl('knob', 1, 'Ratio'), xref(0, 'Threshold', 46)] }] }]);
      expect(find(buildDeviceLayoutBoardV2(own, catalog, { effectId: 46 })!.boards.Main!, 'k0')).toMatchObject({ x: 2 });
      expect(buildDeviceLayoutBoardV2(own, catalog, { effectId: 47 })!.boards.Main!.some((i) => 'key' in i && i.key === 'k0')).toBe(false);
    });

    it('hasDeviceLayoutBoard ignores refs', () => {
      const refsOnly = layout([{ name: 'Global', rows: [{ controls: [xref(0, 'Metronome'), xref(5, 'Volume')] }] }]);
      expect(hasDeviceLayoutBoard(refsOnly, catalog)).toBe(false);
      expect(buildDeviceLayoutBoardV2(refsOnly, catalog)).toBeNull();
    });

    it('legacyUnguarded rebuilds a previous default exactly as before the guard (rows only and positioned)', () => {
      for (const legacy of [
        buildDeviceLayoutBoardV2(mixed, catalog, { rowFlowOnly: true, legacyUnguarded: true })!,
        buildDeviceLayoutBoardV2(mixed, catalog, { legacyUnguarded: true })!
      ]) {
        expect(find(legacy.boards.Main!, 'k0')).toMatchObject({ x: 2 });
        expect(legacy.pageOrder).toContain('Global');
      }
      // the served layout is untouched: the default board stays guarded
      expect(buildDeviceLayoutBoardV2(mixed, catalog)!.boards.Main!.some((i) => 'key' in i && i.key === 'k0')).toBe(false);
    });

    // fix round: the Foot Controller screen tags every one of its own params with ID_FOOTCONTROLLER (family FC)
    it('a layout whose controls are same-family single-instance refs (FC) builds a device-layout board', () => {
      const fcRef = (paramId: number, effect = 'ID_FOOTCONTROLLER', family = 'INPUT'): LayoutControl =>
        ctl('knob', paramId, `P${paramId}`, { crossBlock: { effect, family, paramName: `INPUT_P${paramId}`, paramId } });
      const fc = layout([{ name: 'Switch', rows: [{ controls: [fcRef(0), fcRef(1), fcRef(5, 'ID_OUTPUT1'), fcRef(9, 'ID_FOOTCONTROLLER', 'GLOBAL')] }] }]);
      expect(hasDeviceLayoutBoard(fc, catalog)).toBe(true);
      const S = buildDeviceLayoutBoardV2(fc, catalog, { effectId: 199 })!.boards.Switch!;
      expect(find(S, 'k0')).toBeTruthy();
      expect(find(S, 'k1')).toBeTruthy();
      expect(S.some((i) => 'key' in i && (i.key === 'k5' || i.key === 'e9'))).toBe(false); // multi-instance + foreign family: gaps
    });
  });
});

describe('scoped default (paramScope)', () => {
  const scopedCatalog = buildCatalog({
    params: [{ id: 0, name: 'Whammy' }, { id: 1, name: 'Detune' }, { id: 5, name: 'Level' }],
    enums: [{ id: 4, name: 'Impedance', options: opts(3) }, { id: 9, name: 'Mode', options: opts(2) }],
    monitors: [{ role: 'vu' }]
  });
  const page = { name: 'P', rows: [{ controls: [ctl('knob', 0, 'Whammy')] }] };
  const base = layout([page]);
  const keys = (b: BeBoard, name: string) => b.boards[name]!.flatMap((i) => ('key' in i ? [i.key] : []));

  it('hides the inactive and never-in-editor params: no More page is needed', () => {
    const b = buildDeviceLayoutBoardV2(base, scopedCatalog, { paramScope: { inactive: [1, 4], extra: [5, 9] } })!;
    expect(b.pageOrder).toEqual(['P']);
    expect(keys(b, 'P')).toEqual(['k0']);
  });

  it('keeps the active leftovers on More, and nothing else', () => {
    const b = buildDeviceLayoutBoardV2(base, scopedCatalog, { paramScope: { inactive: [1], extra: [] } })!;
    expect(b.pageOrder).toEqual(['P', 'More']);
    expect(keys(b, 'More')).toEqual(['k5', 'e4', 'e9']);
  });

  it('a parameter knob on every page stays on its pages; only the mixer moves into Fixed (FILTER-like)', () => {
    const cat = buildCatalog({ params: [10, 11, 12, 13].map((id) => ({ id, name: `P${id}` })), enums: [] });
    const p = (name: string, ids: number[]) => ({
      name,
      rows: [
        { section: 'parameters', controls: ids.map((id) => ctl('knob', id, `P${id}`)) },
        { section: 'mixer', controls: [ctl('knob', 13, 'Level')] }
      ]
    });
    const lay = layout([p('F1', [10, 11]), p('F2', [10, 12])]);
    const scoped = buildDeviceLayoutBoardV2(lay, cat, { paramScope: { inactive: [], extra: [] } })!;
    const legacy = buildDeviceLayoutBoardV2(lay, cat)!;
    expect(scoped.fixed!.items.map((i) => ('key' in i ? i.key : ''))).toEqual(['k13']);
    expect(keys(scoped, 'F1')).toContain('k10');
    expect(keys(scoped, 'F2')).toContain('k10');
    expect(legacy.fixed!.items.map((i) => ('key' in i ? i.key : ''))).toContain('k10');
  });

  it('puts a variant selector that sits on no page at the top of Fixed (D8); unscoped it is on More', () => {
    const cat = buildCatalog({ params: [{ id: 0, name: 'Whammy' }], enums: [{ id: 9, name: 'Mode', options: opts(2) }] });
    const lay = layout([{ name: 'P', rows: [{ controls: [ctl('knob', 0, 'Whammy')] }] }], {
      variantSelector: { paramName: 'PITCH_TYPE', paramId: 9 }
    });
    const scoped = buildDeviceLayoutBoardV2(lay, cat, { paramScope: { inactive: [], extra: [] } })!;
    const first = scoped.fixed?.items[0];
    expect(first && 'key' in first ? first.key : '').toBe('e9');
    const legacy = buildDeviceLayoutBoardV2(lay, cat)!;
    expect(legacy.boards.More!.some((i) => 'key' in i && i.key === 'e9')).toBe(true);
  });
});

describe('buildCuratedBoardV2', () => {
  it('splits Main / Advanced and fills first-free', () => {
    const cat = buildCatalog({
      params: [{ id: 1, name: 'Gain' }, { id: 2, name: 'Bass' }],
      enums: [{ id: 4, name: 'Mode', options: opts(4) }],
      eqBandCount: 5
    });
    const b = buildCuratedBoardV2(cat, new Set([1]));
    expect(b.pageOrder).toEqual(['Main', 'Advanced']);
    expect(b.boards.Main!.map((i) => ('key' in i ? i.key : ''))).toEqual(['eq', 'k1']);
    expect(find(b.boards.Main!, 'k1')).toMatchObject({ x: 8, y: 0 });
    expect(b.boards.Advanced!.map((i) => ('key' in i ? i.key : ''))).toEqual(['k2', 'e4']);
    expect(b.fixed).toBeUndefined(); // no fixed area
    // as before: the bypass at the end of Main (for recognising a stored one)
    const old = buildCuratedBoardV2(cat, new Set([1]), { withHeader: true });
    expect(old.boards.Main!.map((i) => ('key' in i ? i.key : ''))).toEqual(['eq', 'k1', 'bypass']);
    expect(find(old.boards.Main!, 'bypass')).toMatchObject({ x: 10, y: 0, w: 2, h: 1 });
  });

  it('leaves the header controls out (tagged, or by label) and keeps every other one', () => {
    const cat = buildCatalog({
      params: [{ id: 1, name: 'Gain' }],
      enums: [
        { id: 3, name: 'Bypass Mode', options: opts(4) },
        { id: 4, name: 'Scene Ignore', options: opts(2) },
        { id: 5, name: 'Cab Bypass', options: opts(2) },
        { id: 6, name: 'Keep It', options: opts(2) }
      ]
    });
    const keys = (b: BeBoard) => regions(b).flatMap((p) => pageItems(b, p).flatMap((i) => ('key' in i ? [i.key] : [])));
    expect(keys(buildCuratedBoardV2(cat, new Set([1])))).toEqual(['k1', 'e5', 'e6']);
    // the server tags another param as Scene Ignore: that one is the header's too
    expect(keys(buildCuratedBoardV2(cat, new Set([1]), { blockState: { sceneIgnore: { paramId: 6 }, bypassMode: { paramId: 3 } } }))).toEqual(['k1', 'e5']);
  });

  it('nothing musician-facing left for Main: everything goes there, no empty page', () => {
    const cat = buildCatalog({ params: [{ id: 1, name: 'Odd' }], enums: [] });
    const b = buildCuratedBoardV2(cat, new Set());
    expect(b.pageOrder).toEqual(['Main']);
    expect(b.boards.Main!.map((i) => ('key' in i ? i.key : ''))).toEqual(['k1']);
  });
});

// ── the fixed area, the header's controls and page-level controls (AXIS-94) ──
describe('the default board with a fixed area', () => {
  const cat = buildCatalog({
    params: [0, 1, 2, 3, 10, 11, 12, 20].map((id) => ({ id, name: { 10: 'Mix', 11: 'Level', 12: 'Balance', 20: 'Tracking Mode Amount' }[id as 10] ?? `P${id}` })),
    enums: [
      { id: 30, name: 'Bypass Mode', options: opts(4) },
      { id: 31, name: 'Scene Ignore', options: opts(2) },
      { id: 32, name: 'Tracking Mode', options: opts(4) },
      { id: 33, name: 'Cab Bypass', options: opts(2) }
    ],
    monitors: [{ role: 'vu' }]
  });
  const keysOf = (list: readonly BeItem[]) => list.flatMap((i) => ('key' in i ? [i.key] : []));
  const allKeys = (b: BeBoard) => regions(b).flatMap((p) => keysOf(pageItems(b, p)));
  const mixer = { section: 'mixer', controls: [ctl('knob', 10, 'Mix'), ctl('knob', 11, 'Level'), ctl('knob', 12, 'Balance'), ctl('dropdown', 30, 'Bypass\nMode', { paramName: 'X_BYPASSMODE' }), ctl('button', 99, 'Bypass', { rawWidget: 'btnBypass', paramName: 'X_BYPASS' }), ctl('button', 31, 'Scene\nIgnore', { rawWidget: 'btnIgnoreScene', paramName: 'X_SCENEIGNORE' })] };
  const page = (name: string, ids: number[], extra: object = {}) => ({ name, rows: [{ section: 'parameters', controls: ids.map((id) => ctl('knob', id, `P${id}`)) }, mixer], ...extra });
  const three = layout([page('Voice 1', [0, 1]), page('Voice 2', [2]), page('Voice 3', [3])]);

  it('the repeated mixer moves once, in editor order, two knobs a row; the pages keep their own controls only', () => {
    const b = buildDeviceLayoutBoardV2(three, cat)!;
    expect(b.fixed!.cols).toBe(4);
    expect(b.fixed!.items).toEqual([
      { id: 'wf.k10', key: 'k10', view: 'knob', x: 0, y: 0, w: 2, h: 2 },
      { id: 'wf.k11', key: 'k11', view: 'knob', x: 2, y: 0, w: 2, h: 2 },
      { id: 'wf.k12', key: 'k12', view: 'knob', x: 0, y: 2, w: 2, h: 2 }
    ]);
    expect(keysOf(b.boards['Voice 1']!)).toEqual(['k0', 'k1']);
    expect(keysOf(b.boards['Voice 2']!)).toEqual(['k2']);
    expect(b.pageOrder).toEqual(['Voice 1', 'Voice 2', 'Voice 3', 'More']);
    expect(keysOf(b.boards.More!)).toEqual(['k20', 'e32', 'e33', 'meter']); // not the header's, not the fixed ones
    expect(normalizeBoard(b, cat.map((c) => c.key))).toEqual(b);
    expect(buildDeviceLayoutBoardV2(three, cat)).toEqual(b); // deterministic
  });

  it('every non-graph control outside the expected header keys is on the board', () => {
    const withGraph = buildCatalog({ params: cat.filter((c) => c.kind === 'cont').map((c) => ({ id: c.id, name: c.label })), enums: [{ id: 30, name: 'Bypass Mode', options: opts(4) }], visuals: [{ key: 'lfo', kind: 'lfo', title: 'LFO', roles: {} } as never] });
    for (const [c, l, header] of [
      [cat, three, ['bypass', 'e30', 'e31']],
      [withGraph, three, ['bypass', 'e30']],
      [cat, layout([page('Only', [0, 1])]), ['bypass', 'e30', 'e31']],
      [cat, positionedWithPageControls(), ['bypass', 'e30', 'e31']]
    ] as const) {
      const b = buildDeviceLayoutBoardV2(l, c)!;
      expect(headerKeys(c, { layout: l })).toEqual(new Set(header));
      const excluded = new Set<string>(header);
      expect(new Set(allKeys(b))).toEqual(new Set(c.filter((x) => x.kind !== 'graph' && !excluded.has(x.key)).map((x) => x.key)));
      const fixedKeys = keysOf(b.fixed?.items ?? []);
      for (const p of b.pageOrder) expect(keysOf(b.boards[p]!).filter((k) => fixedKeys.includes(k))).toEqual([]);
    }
  });

  it('keeps a misfiled MultiDelay control on its pages and keeps Amp Section as a regular select', () => {
    const c = buildCatalog({
      params: [{ id: 0, name: 'Rate' }, { id: 1, name: 'Depth' }, { id: 2, name: 'Mix' }],
      enums: [{ id: 3, name: 'Tempo 1', options: opts(4) }, { id: 4, name: 'Amp Section', options: opts(4) }]
    });
    const tempo = ctl('button', 3, 'Tempo 1', { paramName: 'DeLaY_BYPASS', rawWidget: 'btnBypass' });
    const blend = ctl('knob', 2, 'Mix', { paramName: 'MULTITAP_MIX' });
    const multi = layout([0, 1].map((id) => ({ name: `Tap ${id + 1}`, rows: [{ controls: [ctl('knob', id), tempo] }, { section: 'mixer', controls: [blend] }] })), { family: 'MULTITAP' });
    const b = buildDeviceLayoutBoardV2(multi, c)!;
    expect(headerKeys(c, { layout: multi })).toEqual(new Set(['bypass']));
    expect(keysOf(b.fixed!.items)).toEqual(['k2']);
    expect(keysOf(b.boards['Tap 1']!)).toEqual(['k0', 'e3']);
    expect(keysOf(b.boards['Tap 2']!)).toEqual(['k1', 'e3']);
    const amp = layout([{ name: 'Amp', rows: [{ controls: [ctl('dropdown', 4, 'Amp Section', { paramName: 'DISTORT_BYPASS', rawWidget: 'dropdown1' })] }] }], { family: 'DISTORT' });
    expect(headerKeys(c, { layout: amp })).toEqual(new Set(['bypass']));
    expect(find(buildDeviceLayoutBoardV2(amp, c)!.boards.Amp!, 'e4')).toMatchObject({ view: 'select' });
  });

  it('uses served block-state ids even when their labels and widgets give no role', () => {
    const tagged = { blockState: { sceneIgnore: { paramId: 0 }, bypassMode: { paramId: 20 } } };
    expect(hasDeviceLayoutBoard(layout([{ name: 'A', rows: [{ controls: [ctl('knob', 0)] }] }]), cat, tagged)).toBe(false);
    const b = buildDeviceLayoutBoardV2(three, cat, tagged)!;
    expect(allKeys(b)).not.toContain('k0');
    expect(allKeys(b)).not.toContain('k20');
  });

  it('packs twelve knobs into a row of More beside Fixed', () => {
    const c = buildCatalog({ params: Array.from({ length: 14 }, (_, id) => ({ id, name: `P${id}` })), enums: [] });
    const l = layout([{ name: 'Main', rows: [{ controls: [ctl('knob', 0)] }, { section: 'mixer', controls: [ctl('knob', 1)] }] }]);
    const b = buildDeviceLayoutBoardV2(l, c)!;
    expect(b.fixed?.cols).toBe(2);
    expect(bbox(b.boards.More!)).toMatchObject({ C: 24, R: 2 });
    expect(find(b.boards.More!, 'k13')).toMatchObject({ x: 22, y: 0 });
  });

  it('a page of header controls only goes away; a part’s own bypass stays in the layout', () => {
    const l = layout([
      { name: 'Main', rows: [{ section: 'parameters', controls: [ctl('knob', 0, 'P0'), ctl('toggle', 33, 'Cab Bypass', { paramName: 'X_EQ_BYPASS' })] }] },
      { name: 'State', rows: [{ section: 'mixer', controls: mixer.controls.slice(3) }] }
    ]);
    const b = buildDeviceLayoutBoardV2(l, cat)!;
    expect(b.pageOrder).toEqual(['Main', 'More']);
    expect(keysOf(b.boards.Main!)).toEqual(['k0', 'e33']);
    expect(b.fixed).toBeUndefined(); // only one page shows controls, and none of them is a mixer's
    expect(allKeys(b)).not.toContain('bypass');
    // nothing but header controls: no device board at all
    const only = layout([{ name: 'State', rows: [{ section: 'mixer', controls: mixer.controls.slice(3) }] }]);
    expect(buildDeviceLayoutBoardV2(only, cat)).toBeNull();
    expect(hasDeviceLayoutBoard(only, cat)).toBe(false);
    expect(buildDeviceLayoutBoardV2(only, cat, { withoutFixed: true })).not.toBeNull();
  });

  it('a header control in the middle of a row leaves no hole', () => {
    const l = layout([{ name: 'A', rows: [{ section: 'parameters', controls: [ctl('button', 31, 'Scene Ignore', { rawWidget: 'btnIgnoreScene' }), ctl('spacer', null), ctl('knob', 0, 'P0'), ctl('dropdown', 30, 'Bypass Mode'), ctl('knob', 1, 'P1')] }] }]);
    const A = buildDeviceLayoutBoardV2(l, cat)!.boards.A!;
    expect(find(A, 'k0')).toMatchObject({ x: 0, y: 0 });
    expect(find(A, 'k1')).toMatchObject({ x: 2, y: 0 });
  });

  it('rows-only fallback drops removed slots and leading gaps while preserving internal gaps', () => {
    const c = buildCatalog({ params: [{ id: 0, name: 'A' }, { id: 1, name: 'B' }], enums: [{ id: 2, name: 'Bypass Mode', options: opts(4) }] });
    const nudged = { placement: { offsetY: 120 } };
    const l = layout([{ name: 'A', rows: [{ controls: [
      ctl('dropdown', 2), ctl('spacer', null), ctl('knob', 0, 'A', nudged), ctl('spacer', null), ctl('knob', 1, 'B', nudged)
    ] }] }]);
    const modes: string[] = [];
    const board = buildDeviceLayoutBoardV2(l, c, { onPage: (_p, mode) => modes.push(mode) })!;
    expect(modes).toEqual(['rows-only']);
    expect(find(board.boards.A!, 'k0')).toMatchObject({ x: 0, y: 0 });
    expect(find(board.boards.A!, 'k1')).toMatchObject({ x: 4, y: 0 });
  });

  it('exactly one page: its mixer moves, unless that would leave the page empty', () => {
    const one = buildDeviceLayoutBoardV2(layout([page('Only', [0, 1])]), cat)!;
    expect(keysOf(one.fixed!.items)).toEqual(['k10', 'k11', 'k12']);
    expect(keysOf(one.boards.Only!)).toEqual(['k0', 'k1']);
    const mixerOnly = buildDeviceLayoutBoardV2(layout([{ name: 'Only', rows: [mixer] }]), cat)!;
    expect(mixerOnly.fixed).toBeUndefined();
    expect(keysOf(mixerOnly.boards.Only!)).toEqual(['k10', 'k11', 'k12']);
  });

  it('nothing on every page: no fixed area, the mixer of two of three pages stays where it is', () => {
    const l = layout([page('A', [0]), page('B', [1]), { name: 'C', rows: [{ section: 'parameters', controls: [ctl('knob', 2, 'P2')] }] }]);
    const b = buildDeviceLayoutBoardV2(l, cat)!;
    expect(b.fixed).toBeUndefined();
    expect(keysOf(b.boards.A!)).toEqual(['k0', 'k10', 'k11', 'k12']);
    expect(keysOf(b.boards.B!)).toEqual(['k1', 'k10', 'k11', 'k12']);
    expect(keysOf(b.boards.C!)).toEqual(['k2']);
  });

  // ── page-level controls (pageControls) ──
  const at = (x: number, y: number) => ({ placement: { positionExact: `${x},${y}` } });
  const tracking = ctl('dropdown', 32, 'Tracking Mode', { paramName: 'X_TRACKING', ...at(120, 200) });
  const deco = [ctl('label', null, 'VOICE', { rawWidget: 'sectionLabel', ...at(305, 10) }), ctl('label', null, '', { rawWidget: 'labelSeperator', ...at(200, 10) })];
  function positionedWithPageControls(): DeviceLayout {
    const pos = (ids: number[]) => ({ section: 'parameters', controls: ids.map((id, i) => ctl('knob', id, `P${id}`, at(305 + 92 * i, 50))) });
    return layout([
      { name: 'Voice 1', rows: [pos([0, 1]), mixer], pageControls: [...deco, tracking] },
      { name: 'Voice 2', rows: [pos([2, 3]), mixer], pageControls: [tracking, ctl('knob', 20, 'Own', at(305 + 92 * 2, 50))] }
    ], { family: 'X' });
  }

  it('a page-level control on every page leads the fixed area (a long select label takes two knob columns)', () => {
    const b = buildDeviceLayoutBoardV2(positionedWithPageControls(), cat)!;
    // 4 wide: 2 (select) + 2 + 2 = 6 rows > max(2, 4) → 6 wide: the select, then Mix beside it, Level / Balance below
    expect(b.fixed).toEqual({
      cols: 6,
      items: [
        { id: 'wf.e32', key: 'e32', view: 'select', x: 0, y: 0, w: 4, h: 2 },
        { id: 'wf.k10', key: 'k10', view: 'knob', x: 4, y: 0, w: 2, h: 2 },
        { id: 'wf.k11', key: 'k11', view: 'knob', x: 0, y: 2, w: 2, h: 2 },
        { id: 'wf.k12', key: 'k12', view: 'knob', x: 2, y: 2, w: 2, h: 2 }
      ]
    });
    // section titles and separators of the page level are not used
    expect(b.boards['Voice 1']!.some((i) => 'kind' in i)).toBe(false);
  });

  it('a page-level control of one page takes its exact position there', () => {
    const b = buildDeviceLayoutBoardV2(positionedWithPageControls(), cat)!;
    expect(find(b.boards['Voice 2']!, 'k20')).toMatchObject({ x: 4, y: 0, view: 'knob' });
    expect(b.pageOrder).toEqual(['Voice 1', 'Voice 2', 'More']); // k20 is on its page, not on More
    expect(keysOf(b.boards.More!)).not.toContain('k20');
  });

  it('without usable positions page-level controls flow below the parameters and a local mixer can fit beside them', () => {
    const l = layout([
      { name: 'A', rows: [{ section: 'parameters', controls: [ctl('knob', 0, 'P0'), ctl('knob', 1, 'P1'), ctl('knob', 2, 'P2')] }, { section: 'mixer', controls: [ctl('knob', 10, 'Mix')] }], pageControls: [ctl('knob', 20, 'Own', at(10, 10)), ctl('knob', 77, 'Unknown', at(20, 10)), ctl('knob', 0, 'Again', at(30, 10)), ctl('knob', 10, 'Mix', at(40, 10))] },
      { name: 'B', rows: [{ section: 'parameters', controls: [ctl('knob', 3, 'P3')] }] }
    ]);
    const A = buildDeviceLayoutBoardV2(l, cat)!.boards.A!;
    expect(keysOf(A)).toEqual(['k0', 'k1', 'k2', 'k20', 'k10']);
    expect(find(A, 'k20')).toMatchObject({ x: 0, y: 2 });
    expect(find(A, 'k10')).toMatchObject({ x: 7, y: 0 });
    expect(A).toContainEqual(expect.objectContaining({ kind: 'vdiv', label: 'Mixer', x: 6 }));
  });

  it('the cross-block guard holds for page-level controls; a page of page-level controls only is a page', () => {
    const foreign = ctl('knob', 0, 'P0', { crossBlock: { effect: 'ID_GLOBAL', family: 'GLOBAL', paramName: 'GLOBAL_X', paramId: 0 } as never });
    const l = layout([
      { name: 'A', rows: [{ section: 'parameters', controls: [ctl('knob', 1, 'P1')] }], pageControls: [foreign] },
      { name: 'B', rows: [], pageControls: [ctl('knob', 2, 'P2', at(10, 10))] }
    ]);
    const b = buildDeviceLayoutBoardV2(l, cat)!;
    expect(keysOf(b.boards.A!)).toEqual(['k1']);
    expect(keysOf(b.boards.B!)).toEqual(['k2']);
    expect(hasDeviceLayoutBoard(layout([l.pages[1]!]), cat)).toBe(true);
  });

  it('servers without pageControls build the same board as with an empty list; the variant signature ignores them', () => {
    const bare = positionedWithPageControls();
    const without: DeviceLayout = { ...bare, pages: bare.pages.map(({ pageControls: _pc, ...p }) => p) };
    const empty: DeviceLayout = { ...bare, pages: bare.pages.map((p) => ({ ...p, pageControls: [] })) };
    expect(buildDeviceLayoutBoardV2(empty, cat)).toEqual(buildDeviceLayoutBoardV2(without, cat));
    expect(layoutVariantSig(bare)).toBe(layoutVariantSig(without)); // a newer server never drops a user's board
    // the previous defaults never saw them
    expect(buildDeviceLayoutBoardV2(bare, cat, { withoutFixed: true })).toEqual(buildDeviceLayoutBoardV2(without, cat, { withoutFixed: true }));
  });
});

describe('conditional layout controls (M4b, F-03)', () => {
  const at = (x: number, y: number) => ({ placement: { positionExact: `${x},${y}` } });
  // The served Cab > Align shape: one graph slot per Zoom state, at the same device position, plus the
  // Zoom toggle left of the grid origin.
  const cabSlot = (raw: string, anyValue: number[]) =>
    ctl('graph', null, '', {
      rawWidget: raw,
      graphKey: 'cabAlign',
      size: { w: 10, h: 1 },
      visibleIf: { paramId: 40, anyValue },
      ...at(305, 18)
    });
  const servable: DeviceLayout = layout([
    {
      name: 'Align',
      template: { name: 'LAYOUT_MIXER1', parameters: { x: 305, y: 50, dx: 85, dy: 180 } },
      rows: [
        {
          section: 'parameters',
          controls: [
            cabSlot('graph_cab', [0]),
            ctl('toggle', 40, 'Zoom', { rawWidget: 'toggle', ...at(196, 230) }),
            cabSlot('graph_cabZoom', [1]),
            ctl('knob', 0, 'Threshold', { ...at(305, 223) }),
            ctl('knob', 1, 'Ratio', { ...at(390, 223) })
          ]
        }
      ]
    }
  ], { family: 'CABINET' });
  const cab = buildCatalog({
    params: [{ id: 0, name: 'Threshold' }, { id: 1, name: 'Ratio' }],
    enums: [{ id: 40, name: 'Zoom', options: opts(2) }],
    visuals: [{ key: 'cabAlign', kind: 'cabAlign', title: 'Cab Align', roles: {} }]
  });
  const atZoom = (value: number) => {
    const { hidden, suffix } = hiddenLayoutControls(servable, (id) => (id === 40 ? { value } : undefined));
    return { board: buildDeviceLayoutBoardV2(servable, cab, { hidden, variantSuffix: suffix })!, hidden, suffix };
  };
  const graphs = (b: BeBoard) => pageItems(b, 'Align').filter((it) => 'key' in it && it.key === 'graph:cabAlign');

  it('Zoom 0 and Zoom 1 each pick their own slot; neither matching shows none', () => {
    const z0 = atZoom(0);
    const z1 = atZoom(1);
    expect(graphs(z0.board)).toHaveLength(1);
    expect(graphs(z1.board)).toHaveLength(1);
    expect(graphs(atZoom(2).board)).toHaveLength(0);
    // the hidden set is the OTHER slot: Zoom 0 hides the anyValue [1] control
    expect(z0.hidden.size).toBe(1);
    expect(z0.hidden.has(servable.pages![0]!.rows![0]!.controls![2]!)).toBe(true);
    expect(z1.hidden.has(servable.pages![0]!.rows![0]!.controls![0]!)).toBe(true);
  });

  it('a flipped condition changes the variant fingerprint, so a Default board re-seeds', () => {
    expect(atZoom(0).suffix).not.toBe(atZoom(1).suffix);
    expect(atZoom(0).board.variantSig).toBe(layoutVariantSig(servable) + '|hide:2');
    expect(atZoom(1).board.variantSig).toBe(layoutVariantSig(servable) + '|hide:0');
  });

  it('the deployed cab graph carries its declared size, its condition-independent neighbour stays', () => {
    const z0 = atZoom(0);
    expect(graphs(z0.board)[0]).toMatchObject({ h: 4 }); // frozen pre-WP10 graph floor (two slots); width clamped to the page
    expect(pageItems(z0.board, 'Align').some((it) => 'key' in it && it.key === 'e40')).toBe(true);
  });

  it('a hidden repeated mixer control never reaches the fixed rail (F-03)', () => {
    const page = (name: string) => ({
      name,
      rows: [
        { section: 'parameters', controls: [ctl('knob', 0, 'Threshold')] },
        { section: 'mixer', controls: [ctl('knob', 1, 'Ratio', { placement: { col: 0 }, visibleIf: { paramId: 40, anyValue: [1] } })] }
      ]
    });
    const l = layout([page('A'), page('B')]);
    const shown = buildDeviceLayoutBoardV2(l, cab)!;
    expect(shown.fixed!.items.some((i) => 'key' in i && i.key === 'k1')).toBe(true); // control: lifted to the rail
    const { hidden, suffix } = hiddenLayoutControls(l, (id) => (id === 40 ? { value: 0 } : undefined));
    const hiddenBoard = buildDeviceLayoutBoardV2(l, cab, { hidden, variantSuffix: suffix })!;
    expect(hiddenBoard.fixed?.items.some((i) => 'key' in i && i.key === 'k1') ?? false).toBe(false);
    // and never reappears on "More": the condition, not the page, hides it
    expect(regions(hiddenBoard).some((pg) => pageItems(hiddenBoard, pg).some((i) => 'key' in i && i.key === 'k1'))).toBe(false);
  });

  it('the rows-only rung honours a hidden unique-key control (no gap)', () => {
    const l = layout([{ name: 'Rows', rows: [{ section: 'parameters', controls: [ctl('knob', 0, 'Threshold', { visibleIf: { paramId: 40, anyValue: [1] } }), ctl('knob', 1, 'Ratio')] }] }]);
    const { hidden, suffix } = hiddenLayoutControls(l, (id) => (id === 40 ? { value: 0 } : undefined));
    // the rows-only rung (previous-default recognition / a page that cannot fit its placements)
    const rowsOnly = buildDeviceLayoutBoardV2(l, cab, { rowFlowOnly: true, hidden, variantSuffix: suffix })!;
    expect(rowsOnly.boards.Rows!.map((i) => ('key' in i ? `${i.key}@${i.x}` : ''))).toEqual(['k1@0']);
    // a normal rows page behaves the same
    const rows = buildDeviceLayoutBoardV2(l, cab, { hidden, variantSuffix: suffix })!;
    expect(rows.boards.Rows!.map((i) => ('key' in i ? `${i.key}@${i.x}` : ''))).toEqual(['k1@0']);
  });
});

describe('Cab page recipe (WS-3)', () => {
  const at = (x: number, y: number) => ({ placement: { positionExact: `${x},${y}` } });
  const knob = (id: number, name: string) => ({ label: name, paramName: name, paramId: id, widget: 'knob' as const, rawWidget: 'knob' });
  const sel = (id: number, name: string) => ({ label: name, paramName: name, paramId: id, widget: 'dropdown' as const, rawWidget: 'dropdown1' });
  const col = (n: 1 | 2) => [
    sel(100 + n, `CABINET_BANK${n}`), sel(110 + n, `CABINET_TYPE${n}`), sel(120 + n, `CABINET_LENGTH${n}`),
    knob(130 + n, `CABINET_PROXIMITY${n}`), knob(140 + n, `CABINET_PAN${n}`), sel(150 + n, `CABINET_LOSLOPE${n}`),
    sel(160 + n, `CABINET_HISLOPE${n}`), knob(170 + n, `CABINET_LEVEL${n}`), knob(180 + n, `CABINET_LOCUT${n}`), knob(190 + n, `CABINET_HICUT${n}`)
  ];
  const mixer = { section: 'mixer', controls: [knob(200, 'CABINET_LEVEL'), knob(201, 'CABINET_PAN'), { label: 'Bypass', paramName: 'CABINET_BYPASS', paramId: 202, widget: 'button' as const, rawWidget: 'btnBypass' }] };
  const servable: DeviceLayout = layout([
    { name: 'Cab', rows: [{ section: 'parameters', controls: [...col(1), ...col(2)] }, mixer] },
    // Align repeats BANK 1/2 (it must NOT take the recipe) and the mixer (fixed rail)
    { name: 'Align', rows: [{ section: 'parameters', controls: [sel(100, 'CABINET_BANK1'), sel(101, 'CABINET_BANK2'), knob(80, 'CABINET_DELAY1'), knob(81, 'CABINET_DELAY2')] }, mixer] }
  ], { family: 'CABINET' });
  const catalog = buildCatalog({
    layout: servable,
    params: [1, 2, 3].flatMap((n) => [100 + n, 110 + n, 120 + n, 130 + n, 140 + n, 150 + n, 160 + n, 170 + n, 180 + n, 190 + n]).concat([80, 81, 200, 201, 202]).map((id) => ({ id, name: `P${id}` })),
    enums: []
  });
  const build = () => {
    const modes: Record<string, string> = {};
    const b = buildDeviceLayoutBoardV2(servable, catalog, { onPage: (name, mode) => (modes[name] = mode) })!;
    return { b, modes };
  };

  it('the recipe wins only for the Cab page (Align keeps its served placement)', () => {
    const { modes } = build();
    expect(modes.Cab).toBe('recipe');
    expect(modes.Align).not.toBe('recipe');
  });

  it('lays the Cab page out in two columns in slot order', () => {
    const { b } = build();
    const cab = b.boards.Cab!;
    const item = (id: number) => cab.find((i) => 'key' in i && i.key === `k${id}`) as Extract<BeItem, { key: string }>;
    expect(item(111)).toMatchObject({ x: 2, y: 0 }); // TYPE 1 (BANK 1 is in the fixed rail: repeated on Align)
    expect(item(112)).toMatchObject({ x: 14, y: 0 }); // TYPE 2
    expect(item(121)).toMatchObject({ x: 2, y: 4 }); // LENGTH 1 (lower row)
    expect(item(122)).toMatchObject({ x: 14, y: 4 }); // LENGTH 2
    expect(cab.find((i) => 'key' in i && i.key === 'picker1')).toMatchObject({ y: 0, view: 'action' });
    expect(cab.find((i) => 'key' in i && i.key === 'picker2')!.x).toBeGreaterThanOrEqual(12);
  });

  it('every control of the Cab page appears exactly once there or in the fixed rail, and the mixer tail is fixed', () => {
    const { b } = build();
    const cab = b.boards.Cab!;
    const cabKeys = cab.flatMap((i) => ('key' in i ? [i.key] : []));
    const fixedKeys = (b.fixed?.items ?? []).flatMap((i) => ('key' in i ? [i.key] : []));
    const served = new Set<string>();
    const cabPage = servable.pages[0]!;
    // the column controls only: the mixer tail is the fixed rail's (checked below)
    const columnRows = (cabPage.rows ?? []).filter((r) => r.section !== 'mixer');
    for (const c of [...columnRows.flatMap((r) => r.controls ?? []), ...(cabPage.pageControls ?? [])]) {
      if (c.paramId == null) continue;
      const k = catalog.some((e) => e.key === `k${c.paramId}`) ? `k${c.paramId}` : catalog.some((e) => e.key === `e${c.paramId}`) ? `e${c.paramId}` : null;
      if (k) served.add(k);
    }
    expect(served.size).toBeGreaterThan(0);
    for (const k of served) expect(cabKeys.filter((x) => x === k).length + fixedKeys.filter((x) => x === k).length).toBe(1);
    for (const k of ['k200', 'k201']) expect(fixedKeys).toContain(k);
    for (const k of ['k200', 'k201']) expect(cabKeys).not.toContain(k);
  });
});

describe('Cab recipe on the served DynaCab page shape (WS-3 fixture)', () => {
  // 36 controls derived from the FM3 CABINET variant 1 "Cab" page: two columns of
  // [label · type · mic · M · S] + [mic graphic – the recipe's slot] + [PAN, LOSLOPE, HISLOPE] +
  // [LEVEL, POSITION, DISTANCE, LOCUT, HICUT], the mixer tail and the input-mode page control.
  const column = (n: 1 | 2) => {
    const one = n === 1;
    return [
      { label: 'CAB', paramName: `CABINET_LABEL${n}`, paramId: one ? 65284 : 65285, widget: 'label' as const, rawWidget: 'label' },
      { label: '', paramName: null, paramId: null, widget: 'label' as const, rawWidget: 'label' },
      { label: '', paramName: null, paramId: null, widget: 'label' as const, rawWidget: 'labelSeperator' },
      { label: 'Type', paramName: `CABINET_DYNACAB_TYPE${n}`, paramId: one ? 85 : 86, widget: 'dropdown' as const, rawWidget: 'dropdown1' },
      { label: 'Mic', paramName: `CABINET_DYNACAB_MIC${n}`, paramId: one ? 89 : 90, widget: 'dropdown' as const, rawWidget: 'dropdown1' },
      { label: 'M', paramName: `CABINET_BTN_MUTE${n}`, paramId: one ? 65286 : 65287, widget: 'button' as const, rawWidget: 'btnMute', boundParamId: one ? 24 : 25 },
      { label: 'S', paramName: `CABINET_BTN_SOLO${n}`, paramId: one ? 65288 : 65289, widget: 'button' as const, rawWidget: 'btnSolo' },
      { label: 'Pos', paramName: `CABINET_DYNACAB_R${n}`, paramId: one ? 93 : 94, widget: 'unknown' as const, rawWidget: 'dynaCabControl' },
      { label: 'PAN', paramName: `CABINET_PAN${n}`, paramId: one ? 12 : 13, widget: 'knob' as const, rawWidget: 'knob' },
      { label: 'Lo', paramName: `CABINET_LOSLOPE${n}`, paramId: one ? 74 : 75, widget: 'dropdown' as const, rawWidget: 'dropdown1' },
      { label: 'Hi', paramName: `CABINET_HISLOPE${n}`, paramId: one ? 78 : 79, widget: 'dropdown' as const, rawWidget: 'dropdown1' },
      { label: 'Lvl', paramName: `CABINET_LEVEL${n}`, paramId: one ? 8 : 9, widget: 'knob' as const, rawWidget: 'knob' },
      { label: 'Pos', paramName: `CABINET_DYNACAB_R${n}`, paramId: one ? 93 : 94, widget: 'knob' as const, rawWidget: 'knob' },
      { label: 'Dist', paramName: `CABINET_DYNACAB_Z${n}`, paramId: one ? 97 : 98, widget: 'knob' as const, rawWidget: 'knob' },
      { label: 'Lo', paramName: `CABINET_LOCUT${n}`, paramId: one ? 62 : 63, widget: 'knob' as const, rawWidget: 'knob' },
      { label: 'Hi', paramName: `CABINET_HICUT${n}`, paramId: one ? 66 : 67, widget: 'knob' as const, rawWidget: 'knob' }
    ];
  };
  const mixer = { section: 'mixer', controls: [
    { label: 'Level', paramName: 'CABINET_LEVEL', paramId: 28, widget: 'knob' as const, rawWidget: 'knob' },
    { label: 'Pan', paramName: 'CABINET_PAN', paramId: 29, widget: 'knob' as const, rawWidget: 'knob' },
    { label: 'Bypass', paramName: 'CABINET_BYPASS', paramId: 32, widget: 'button' as const, rawWidget: 'btnBypass' }
  ] };
  const inputMode = { label: 'Input', paramName: 'CABINET_INPUTSEL', paramId: 42, widget: 'dropdown' as const, rawWidget: 'dropdown1Tight' };
  const served: DeviceLayout = layout([{ name: 'Cab', rows: [{ section: 'parameters', controls: [...column(1), ...column(2)] }, mixer], pageControls: [inputMode] }], { family: 'CABINET' });
  const catalog = buildCatalog({
    layout: served,
    params: [65284, 65285, 85, 86, 89, 90, 24, 25, 93, 94, 12, 13, 74, 75, 78, 79, 8, 9, 97, 98, 62, 63, 66, 67, 28, 29, 32, 42].map((id) => ({ id, name: `P${id}` })),
    enums: [],
    visuals: [
      { key: 'dynaCab', kind: 'dynaCab', title: 'DynaCab mic', roles: { position: 93, distance: 97, cabType: 85, mic: 89 } },
      { key: 'dynaCab2', kind: 'dynaCab', title: 'DynaCab mic 2', roles: { position: 94, distance: 98, cabType: 86, mic: 90 } }
    ]
  });

  it('every served control appears exactly once (page + fixed rail); the pickers are actions and never on More', () => {
    const all = [...served.pages[0]!.rows!.flatMap((r) => r.controls), ...(served.pages[0]!.pageControls ?? [])];
    expect(all).toHaveLength(36);
    const b = buildDeviceLayoutBoardV2(served, catalog)!;
    const cab = b.boards.Cab!;
    const cabKeys = cab.flatMap((i) => ('key' in i ? [i.key] : []));
    const fixedKeys = (b.fixed?.items ?? []).flatMap((i) => ('key' in i ? [i.key] : []));
    const servedKeys = new Set<string>();
    for (const c of all) {
      if (c.rawWidget === 'btnBypass') continue; // the header's bypass, not a page control
      const pid = c.boundParamId ?? c.paramId;
      if (pid == null) continue;
      const k = catalog.some((e) => e.key === `k${pid}`) ? `k${pid}` : catalog.some((e) => e.key === `e${pid}`) ? `e${pid}` : null;
      if (k) servedKeys.add(k);
    }
    expect(servedKeys.size).toBeGreaterThan(20);
    for (const k of servedKeys) expect(cabKeys.filter((x) => x === k).length + fixedKeys.filter((x) => x === k).length).toBe(1);
    // the two pickers are action tiles, one per column
    const pickers = cab.filter((i) => 'key' in i && /^picker[12]$/.test(i.key)) as Extract<BeItem, { key: string }>[];
    expect(pickers.map((i) => `${i.key}:${i.view}`).sort()).toEqual(['picker1:action', 'picker2:action']);
    expect(pickers.find((i) => i.key === 'picker1')!.x).toBeLessThan(12);
    expect(pickers.find((i) => i.key === 'picker2')!.x).toBeGreaterThanOrEqual(12);
    // and never on a trailing More page
    for (const p of b.pageOrder.filter((n) => /^more/i.test(n))) expect(b.boards[p]!.some((i) => 'key' in i && /^picker/.test(i.key))).toBe(false);
  });
});

describe('EQ page recipe (WP9)', () => {
  const at = (x: number, y: number) => ({ placement: { positionExact: `${x},${y}` } });
  const bandX = (i: number) => 100 + 92 * i;
  // A hand-transcribed FM3 PEQ page: five bands in columns (TYPE, FREQ, GAIN, Q), the slopes of bands 1 and 5
  // sitting exactly on the removed GAIN anchors, Solo S1–S5, the device's own PEQ graph slot, and a Level knob
  // far to the right on a band line (it used to cap the graph's height).
  const peqLayout: DeviceLayout = layout(
    [
      {
        name: 'Parametric EQ',
        rows: [
          { section: 'parameters', controls: [0, 1, 2, 3, 4].map((i) => ctl('dropdown', 50 + i, `Type ${i + 1}`, at(bandX(i), 20))) },
          { section: 'parameters', controls: [0, 1, 2, 3, 4].map((i) => ctl('knob', i, `Freq ${i + 1}`, at(bandX(i), 100))) },
          { section: 'parameters', controls: [0, 1, 2, 3, 4].map((i) => ctl('knob', 10 + i, `Gain ${i + 1}`, at(bandX(i), 190))) },
          { section: 'parameters', controls: [0, 1, 2, 3, 4].map((i) => ctl('knob', 20 + i, `Q ${i + 1}`, at(bandX(i), 280))) },
          {
            section: 'parameters',
            controls: [
              ctl('dropdown', 55, 'Slope 1', at(bandX(0), 190)),
              ctl('dropdown', 56, 'Slope 5', at(bandX(4), 190)),
              ...[0, 1, 2, 3, 4].map((i) => ctl('dropdown', 30 + i, `Solo ${i + 1}`, at(bandX(i), 370))),
              ctl('knob', 60, 'Level', at(1225, 190))
            ]
          }
        ],
        pageControls: [ctl('graph', null, 'PEQ', { graphKey: 'peq', ...at(bandX(0), 460) })]
      }
    ],
    { family: 'FILTER' }
  );
  const peqCatalog = buildCatalog({
    layout: peqLayout,
    params: [0, 1, 2, 3, 4, 10, 11, 12, 13, 14, 20, 21, 22, 23, 24, 60].map((id) => ({ id, name: `P${id}` })),
    enums: [...[50, 51, 52, 53, 54, 55, 56].map((id) => ({ id, name: `E${id}`, options: opts(3) })), ...[30, 31, 32, 33, 34].map((id) => ({ id, name: `S${id}`, options: opts(2) }))],
    eqViews: ['eqPeq'],
    visuals: [
      {
        key: 'peq',
        kind: 'eq',
        title: 'PEQ',
        mode: 'parametric',
        roles: {},
        bands: [
          { key: 'b1', freq: 0, gain: 10, q: 20, type: 50, slope: 55 },
          { key: 'b2', freq: 1, gain: 11, q: 21, type: 51 },
          { key: 'b3', freq: 2, gain: 12, q: 22, type: 52 },
          { key: 'b4', freq: 3, gain: 13, q: 23, type: 53 },
          { key: 'b5', freq: 4, gain: 14, q: 24, type: 54, slope: 56 }
        ]
      }
    ]
  });
  const build = (extra: Partial<DeviceLayoutBoardOptions> = {}) => {
    const modes: Record<string, string> = {};
    const b = buildDeviceLayoutBoardV2(peqLayout, peqCatalog, { onPage: (name, mode) => (modes[name] = mode), ...extra })!;
    return { b, page: b.boards['Parametric EQ']!, modes };
  };

  it('the tile takes the page at full width; one column per band holds TYPE, SLOPE (bands 1 / 5) and Solo', () => {
    const { page, modes } = build();
    expect(modes['Parametric EQ']).toBe('recipe');
    const tile = find(page, 'eq');
    expect(tile).toMatchObject({ x: 0, y: 0, w: 24, h: 4, view: 'eqPeq' });
    // band columns in order, hard left
    expect([0, 1, 2, 3, 4].map((i) => find(page, `e${50 + i}`).x)).toEqual([0, 2, 4, 6, 8]);
    expect([0, 1, 2, 3, 4].map((i) => find(page, `e${50 + i}`).y)).toEqual([4, 4, 4, 4, 4]);
    // bands 1 and 5 put their SLOPE on the column's second line …
    expect(find(page, 'e55')).toMatchObject({ x: 0, y: 6 });
    expect(find(page, 'e56')).toMatchObject({ x: 8, y: 6 });
    // … and Solo under it; the middle bands have no slope, so their Solo follows the TYPE at once
    expect([30, 31, 32, 33, 34].map((id) => find(page, `e${id}`).y)).toEqual([8, 6, 6, 6, 8]);
    expect([0, 1, 2, 3, 4].map((i) => find(page, `e${30 + i}`).x)).toEqual([0, 2, 4, 6, 8]);
    // the far-right Level knob is no band control: it follows the columns in source order
    expect(find(page, 'k60')).toMatchObject({ x: 10, y: 4 });
  });

  it('no empty hole: every band column is packed top-down from under the tile', () => {
    const { page } = build();
    for (let i = 0; i < 5; i++) {
      const column = page
        .filter((it): it is Extract<BeItem, { key: string }> => 'key' in it && (it.key === `e${50 + i}` || it.key === `e${30 + i}` || it.key === (i === 0 ? 'e55' : i === 4 ? 'e56' : '')))
        .sort((a, b) => a.y - b.y);
      expect(column[0]!.y).toBe(4);
      for (let k = 1; k < column.length; k++) expect(column[k]!.y).toBe(column[k - 1]!.y + column[k - 1]!.h);
    }
  });

  it('before WP9 the page keeps the placed graph tile (no recipe)', () => {
    const { page, modes } = build({ legacyPreWp9: true });
    expect(modes['Parametric EQ']).not.toBe('recipe');
    expect(find(page, 'eq').w).toBeLessThan(24);
  });

  it('amp Input EQ: the tile first, the peak’s TYPE under its own band (band 2 of 3)', () => {
    const ampLayout = layout(
      [
        {
          name: 'Input EQ',
          rows: [
            { section: 'parameters', controls: [ctl('knob', 40, 'Peak Freq', at(100, 100)), ctl('knob', 41, 'Peak Gain', at(192, 100)), ctl('knob', 42, 'Peak Q', at(284, 100)), ctl('dropdown', 45, 'Peak Type', at(376, 100))] },
            { section: 'parameters', controls: [ctl('knob', 43, 'Low Cut', at(100, 190)), ctl('knob', 44, 'High Cut', at(192, 190))] }
          ]
        }
      ],
      { family: 'AMP' }
    );
    const ampCatalog = buildCatalog({
      layout: ampLayout,
      params: [40, 41, 42, 43, 44].map((id) => ({ id, name: `P${id}` })),
      enums: [{ id: 45, name: 'Peak Type', options: opts(3) }],
      eqViews: ['eqIn'],
      visuals: [
        {
          key: 'inputEq',
          kind: 'eq',
          title: 'Input EQ',
          mode: 'parametric',
          roles: {},
          bands: [
            { key: 'lowCut', freq: 43, shape: 'lowcut' },
            { key: 'peak', freq: 40, gain: 41, q: 42, type: 45 },
            { key: 'highCut', freq: 44, shape: 'highcut' }
          ]
        }
      ]
    });
    const b = buildDeviceLayoutBoardV2(ampLayout, ampCatalog)!;
    const page = b.boards['Input EQ']!;
    expect(find(page, 'eq')).toMatchObject({ x: 0, y: 0, w: 24, h: 4, view: 'eqIn' });
    // the peak is band 2: its TYPE starts the second band column
    expect(find(page, 'e45')).toMatchObject({ x: 2, y: 4, view: 'select' });
  });
});

describe('speaker impedance tile size (M5a fix)', () => {
  it('the Speaker tile is at least 4 cells tall, and the phone keeps that height', () => {
    const slot = { label: '', paramName: null, paramId: null, widget: 'graph' as const, rawWidget: 'graph4', graphKey: 'speaker', size: { w: 4, h: 1 }, placement: { positionExact: '305,18' } };
    const l = layout([{ name: 'Speaker', rows: [{ section: 'parameters', controls: [slot, ctl('knob', 1, 'Low Freq', { placement: { col: 0 } }), ctl('knob', 2, 'HF', { placement: { col: 1 } })] }] }], { family: 'DISTORT' });
    const cat = buildCatalog({
      layout: l,
      params: [{ id: 1, name: 'Low Freq' }, { id: 2, name: 'High Freq' }],
      enums: [],
      visuals: [{ key: 'speaker', kind: 'response', mode: 'impedance', title: 'Speaker impedance', roles: { lowFreq: 1, lowReso: 2 } }]
    });
    const b = buildDeviceLayoutBoardV2(l, cat)!;
    const tile = b.boards.Speaker!.find((i) => 'key' in i && i.key === 'graph:speaker') as Extract<BeItem, { key: string }>;
    expect(tile).toMatchObject({ w: 8, h: 4 });
    const { pos } = phoneWrap([...b.boards.Speaker!]);
    expect(pos[tile.id]).toMatchObject({ w: 8, h: 4 }); // one phone row, still 4 cells — no taller than a page
  });
});
