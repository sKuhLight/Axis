import { describe, expect, it } from 'vitest';
import type { BlockVisual, EnumParam, NamedParam } from '../types';
import { graphicBandQ } from '../eqResponse';
import { MAXC, normalizeBoard, type BeBoard, type BeView } from './boardModel';
import { EQ_STYLE_VIEW, eqBandsFromVisual, eqStyleForVisual, eqStyleOfView, eqStylesFromVisuals, eqViewForKey } from './eqStyles';

const param = (id: number, name: string, value = 0, unit?: string): NamedParam => ({ id, name, value, unit, norm: 0.5 });
const typeEnum = (id: number, labels: string[]): EnumParam => ({
  id,
  name: 'Type',
  value: 0,
  options: labels.map((label, value) => ({ value, label }))
});

const visual = (extra: Partial<BlockVisual> = {}): BlockVisual => ({
  key: 'inputEq',
  kind: 'eq',
  title: 'Input EQ',
  mode: 'parametric',
  roles: {},
  bands: [
    { key: 'low', gain: 10, freq: 1, q: 2, type: 15 },
    { key: 'mid', gain: 11, freq: 3, q: 4, type: 16 },
    { key: 'high', gain: 12, freq: 5, q: 6, type: 17 }
  ],
  ...extra
});

const params = [1, 2, 3, 4, 5, 6, 10, 11, 12].map((id) => param(id, `P${id}`));
const enums = [typeEnum(15, ['Blocking (Low Cut)']), typeEnum(16, ['Peaking']), typeEnum(17, ['Shelving (High Shelf)'])];

describe('eq styles', () => {
  it('names the style of every served EQ visual, and leaves non-EQ visuals alone', () => {
    expect(eqStyleForVisual(visual({ key: 'eq' }))).toBe('own');
    expect(eqStyleForVisual(visual({ key: 'inputEq' }))).toBe('input');
    expect(eqStyleForVisual(visual({ key: 'outputEq', mode: 'graphic' }))).toBe('output');
    expect(eqStyleForVisual(visual({ key: 'peq' }))).toBe('peq');
    expect(eqStyleForVisual(visual({ key: 'paramEq' }))).toBe('peq');
    // M10 H: a graphic EQ (the GEQ block, a Drive's Graphic EQ page) gets the band view
    expect(eqStyleForVisual(visual({ key: 'graphicEq', mode: 'graphic' }))).toBe('peq');
    expect(eqStyleForVisual(visual({ key: 'geq', mode: 'graphic' }))).toBe('peq');
    // the reverb's / delay's own EQ is a served eq visual like any other: it is a style too
    expect(eqStyleForVisual(visual({ key: 'reverbEq' }))).toBe('peq');
    expect(eqStyleForVisual(visual({ key: 'delayEq' }))).toBe('peq');
    expect(eqStyleForVisual({ key: 'outputEq', kind: 'dynamics', title: 'x', roles: {} })).toBeNull();
  });

  it('maps the views back to their styles, and the graph slot keys to the view they anchor', () => {
    expect(eqStyleOfView('eqIn')).toBe('input');
    expect(eqStyleOfView('eqOut')).toBe('output');
    expect(eqStyleOfView('eqPeq')).toBe('peq');
    expect(eqStyleOfView('eq')).toBe('own');
    expect(eqStyleOfView('knob')).toBeNull();
    expect(eqViewForKey('eq')).toBe('eq');
    expect(eqViewForKey('inputEq')).toBe('eqIn');
    expect(eqViewForKey('outputEq')).toBe('eqOut');
    expect(eqViewForKey('peq')).toBe('eqPeq');
    expect(eqViewForKey('reverbEq')).toBe('eqPeq');
    expect(eqViewForKey('delayEq')).toBe('eqPeq');
    // another visual's display stays a read-only graph
    expect(eqViewForKey('dynamics')).toBeNull();
    expect(eqViewForKey('lfo')).toBeNull();
    expect(eqViewForKey(null)).toBeNull();
  });

  it('reads a parametric visual into editable bands with their curve shapes', () => {
    const bands = eqBandsFromVisual(visual(), params, enums);
    expect(bands.map((b) => b.key)).toEqual(['low', 'mid', 'high']);
    expect(bands.map((b) => b.shape)).toEqual(['lowcut', 'bell', 'highshelf']);
    expect(bands[0]!.gain?.id).toBe(10);
    expect(bands[0]!.freq?.id).toBe(1);
    expect(bands[0]!.q?.id).toBe(2);
    // the third band's type is a high shelf (a low-side index does not matter once the label says shelf)
    expect(bands[2]!.gain?.name).toBe('P12');
  });

  it('keeps a graphic EQ’s fixed centres and draws every band as a bell', () => {
    const bands = eqBandsFromVisual(
      visual({
        key: 'outputEq',
        mode: 'graphic',
        bands: [
          { key: 'b0', gain: 10, centerHz: 31 },
          { key: 'b1', gain: 11, centerHz: 62 }
        ]
      }),
      params,
      enums
    );
    expect(bands.map((b) => [b.key, b.centerHz, b.shape])).toEqual([
      ['b0', 31, 'bell'],
      ['b1', 62, 'bell']
    ]);
  });

  it('drops a band whose roles resolve to nothing', () => {
    const bands = eqBandsFromVisual(visual({ bands: [{ key: 'ghost', gain: 99 }, { key: 'kept', gain: 10 }] }), params, enums);
    expect(bands.map((b) => b.key)).toEqual(['kept']);
  });

  it('builds one style per served EQ family, in the server’s order, with its own range', () => {
    const styles = eqStylesFromVisuals(
      [
        // a Drive / GEQ / PEQ: the block's own plain `eq` view (graphic, ±12 dB)
        visual({ key: 'eq', title: 'EQ', mode: 'graphic', bands: [{ key: 'b0', gain: 10, centerHz: 100 }, { key: 'b1', gain: 11, centerHz: 160 }] }),
        // the amp: input (parametric, ±20 dB) and output (graphic, ±12 dB) as their own views
        visual({ key: 'inputEq', title: 'Input EQ' }),
        visual({ key: 'outputEq', title: 'Output EQ', mode: 'graphic', bands: [{ key: 'a', gain: 10, centerHz: 100 }] }),
        // a reverb / delay EQ: a served eq visual, drawn on the same tile
        visual({ key: 'reverbEq', title: 'Reverb EQ', bands: [{ key: 'r', gain: 10, freq: 1, q: 2 }] }),
        // a repeated view with the SAME bands is not drawn twice: the earlier one keeps the slot
        visual({ key: 'outputEq', title: 'Output EQ again', mode: 'graphic', bands: [{ key: 'a', gain: 10, centerHz: 100 }] })
      ],
      params,
      enums
    );
    expect(styles.map((s) => [s.style, s.view, s.title, s.gainRange])).toEqual([
      ['own', 'eq', 'EQ', 12],
      ['input', 'eqIn', 'Input EQ', 20],
      ['output', 'eqOut', 'Output EQ', 12],
      ['peq', 'eqPeq', 'Reverb EQ', 20]
    ]);
    expect(styles[0]!.bands).toHaveLength(2);
    expect(styles[1]!.bands).toHaveLength(3);
    expect(styles[2]!.bands).toHaveLength(1);
    expect(styles[3]!.bands).toHaveLength(1);
  });

  it('a reverb / delay serving both eq and reverbEq keeps the RICHER eqPeq style, in the earlier slot', () => {
    const styles = eqStylesFromVisuals(
      [
        visual({ key: 'eq', title: 'EQ', mode: 'graphic', bands: [{ key: 'b0', gain: 10, centerHz: 100 }] }),
        // two visuals claim eqPeq: the poorer one comes first …
        visual({ key: 'reverbEq', title: 'Reverb EQ', bands: [{ key: 'r', gain: 10, freq: 1 }] }),
        // … the richer one second: more bands wins, and it takes the earlier slot
        visual({ key: 'delayEq', title: 'Delay EQ', bands: [{ key: 'd0', gain: 10, freq: 1 }, { key: 'd1', gain: 11, freq: 3 }] })
      ],
      params,
      enums
    );
    expect(styles.map((s) => [s.view, s.title])).toEqual([
      ['eq', 'EQ'],
      ['eqPeq', 'Delay EQ']
    ]);
    expect(styles[1]!.bands.map((b) => b.key)).toEqual(['d0', 'd1']);
    // the same band count is a tie: the earlier visual keeps the slot (deterministic)
    const tie = eqStylesFromVisuals(
      [visual({ key: 'reverbEq', title: 'First' }), visual({ key: 'delayEq', title: 'Second' })],
      params,
      enums
    );
    expect(tie.map((s) => s.title)).toEqual(['First']);
  });

  it('ignores non-EQ visuals and eq visuals without usable bands', () => {
    expect(eqStylesFromVisuals(undefined, params, enums)).toEqual([]);
    expect(eqStylesFromVisuals([{ key: 'dynamics', kind: 'dynamics', title: 'Comp', roles: {} }], params, enums)).toEqual([]);
    expect(eqStylesFromVisuals([visual({ bands: [] })], params, enums)).toEqual([]);
  });

  it('exposes the four views as the same footprint names', () => {
    expect(EQ_STYLE_VIEW).toEqual({ own: 'eq', input: 'eqIn', output: 'eqOut', peq: 'eqPeq' });
  });
});

describe('codec contract (FM3 real ids)', () => {
  const freqIds = [0, 1, 2, 3, 4];
  const qIds = [5, 6, 7, 8, 9];
  const gainIds = [10, 11, 12, 13, 14];
  const peqParams = [
    ...freqIds.map((id) => param(id, `Freq ${id + 1}`)),
    ...qIds.map((id) => param(id, `Q ${id - 4}`)),
    ...gainIds.map((id) => param(id, `Gain ${id - 9}`))
  ];
  const parse = (labels: string[]) => labels.map((label, value) => ({ value, label }));
  const slopeLabels = ['6 dB/OCT', '12 dB/OCT', '18 dB/OCT', '24 dB/OCT', '30 dB/OCT', '36 dB/OCT'];
  const peqEnums: EnumParam[] = [
    { id: 15, name: 'Type 1', value: 2, options: parse(['Shelving', 'Peaking', 'Blocking', 'Shelving 2', 'Peaking 2']) },
    { id: 16, name: 'Type 2', value: 0, options: parse(['Peaking', 'Shelving', 'Shelving 2', 'Peaking 2']) },
    { id: 17, name: 'Type 3', value: 0, options: parse(['Peaking', 'Peaking 2']) },
    { id: 18, name: 'Type 4', value: 0, options: parse(['Peaking', 'Shelving', 'Shelving 2', 'Peaking 2']) },
    { id: 19, name: 'Type 5', value: 0, options: parse(['Shelving', 'Peaking', 'Blocking', 'Shelving 2', 'Peaking 2']) },
    { id: 30, name: 'Slope 1', value: 3, options: parse(slopeLabels) },
    { id: 31, name: 'Slope 5', value: 1, options: parse(slopeLabels) }
  ];
  const shapes1 = ['lowshelf', 'bell', 'lowcut', 'lowshelf', 'bell'] as const;
  const shapes5 = ['highshelf', 'bell', 'highcut', 'highshelf', 'bell'] as const;
  const peqBands: BlockVisual['bands'] = [
    { key: 'b1', freq: 0, gain: 10, q: 5, type: 15, side: 'low', shapes: [...shapes1], slope: 30, slopeDbPerOct: [6, 12, 18, 24, 30, 36] },
    { key: 'b2', freq: 1, gain: 11, q: 6, type: 16, side: 'low', shapes: ['bell', 'lowshelf', 'lowshelf', 'bell'] },
    { key: 'b3', freq: 2, gain: 12, q: 7, type: 17, shapes: ['bell', 'bell'] },
    { key: 'b4', freq: 3, gain: 13, q: 8, type: 18, side: 'high', shapes: ['bell', 'highshelf', 'highshelf', 'bell'] },
    { key: 'b5', freq: 4, gain: 14, q: 9, type: 19, side: 'high', shapes: [...shapes5], slope: 31, slopeDbPerOct: [6, 12, 18, 24, 30, 36] }
  ];
  const peq = (bands: BlockVisual['bands']): BlockVisual => ({ key: 'eq', kind: 'eq', title: 'EQ', mode: 'parametric', roles: {}, bands });

  it('reads the PEQ shape table by TYPE ordinal, with each band’s slope', () => {
    const out = eqBandsFromVisual(peq(peqBands), peqParams, peqEnums);
    expect(out.map((b) => b.shape)).toEqual(['lowcut', 'bell', 'bell', 'bell', 'highshelf']);
    expect(out.map((b) => b.slopeDbPerOct)).toEqual([24, undefined, undefined, undefined, 12]);
  });

  it('without `shapes` (an older server) the TYPE label gives the same shapes', () => {
    const labelled = peqBands.map((band) => ({ ...band, shapes: undefined }));
    const out = eqBandsFromVisual(peq(labelled), peqParams, peqEnums);
    expect(out.map((b) => b.shape)).toEqual(['lowcut', 'bell', 'bell', 'bell', 'highshelf']);
  });

  it('draws the amp input EQ’s TILT EQ as a tilt', () => {
    const tiltEnum: EnumParam = { id: 104, name: 'Input EQ Type', value: 3, options: parse(['LOWSHELF', 'PEAKING', 'HIGHSHELF', 'TILT EQ']) };
    const out = eqBandsFromVisual(
      { key: 'inputEq', kind: 'eq', title: 'Input EQ', mode: 'parametric', roles: {}, bands: [
        { key: 'peak', freq: 0, gain: 10, type: 104, shapes: ['lowshelf', 'bell', 'highshelf', 'tilt'] }
      ] },
      peqParams,
      [tiltEnum]
    );
    expect(out[0]!.shape).toBe('tilt');
  });

  it('dims an EQ whose served on/off enum is off', () => {
    const visual: BlockVisual = {
      key: 'outputEq', kind: 'eq', title: 'Output EQ', mode: 'graphic', roles: {},
      bands: [{ key: 'b', gain: 10, centerHz: 100 }],
      enable: { param: 128, off: [0] }
    };
    const off: EnumParam = { id: 128, name: 'EQ', value: 0, options: parse(['OFF', 'ON']) };
    const on: EnumParam = { id: 128, name: 'EQ', value: 1, options: parse(['OFF', 'ON']) };
    expect(eqStylesFromVisuals([visual], peqParams, [off])[0]!.enabled).toBe(false);
    expect(eqStylesFromVisuals([visual], peqParams, [on])[0]!.enabled).toBe(true);
  });

  it('estimates the centres and nominal Q of a named graphic bank (an older server)', () => {
    const labels = ['Low', 'Low Mid', 'Mid', 'High Mid', 'High'];
    const visual: BlockVisual = {
      key: 'eq', kind: 'eq', title: 'EQ', mode: 'graphic', roles: {}, qScale: 16,
      bands: labels.map((label, i) => ({ key: `b${i}`, gain: 10 + i, label }))
    };
    const out = eqBandsFromVisual(visual, [...peqParams, param(16, 'Master Q', 1)]);
    expect(out.map((b) => b.centerHz)).toEqual([100, 283, 800, 2263, 6400]);
    expect(out.every((b) => b.centerEstimated === true)).toBe(true);
    expect(out.every((b) => (b.qValue ?? 0) > 0)).toBe(true);
  });

  it('scales a graphic band’s Q by the Master Q LIVE position, not its last-read value', () => {
    const visual: BlockVisual = {
      key: 'eq', kind: 'eq', title: 'EQ', mode: 'graphic', roles: {}, qScale: 16,
      bands: [
        { key: 'b0', gain: 10, label: 'Low' },
        { key: 'b1', gain: 11, label: 'Mid' },
        { key: 'b2', gain: 12, label: 'High' }
      ]
    };
    // value 1 is the last read; the knob now sits at 2 (min 0 … max 4 at norm 0.5)
    const master: NamedParam = { id: 16, name: 'Master Q', value: 1, norm: 0.5, min: 0, max: 4 };
    const out = eqBandsFromVisual(visual, [param(10, 'B0'), param(11, 'B1'), param(12, 'B2'), master]);
    const centers = [100, 800, 6400];
    expect(out.map((b) => b.qValue)).toEqual(centers.map((_, i) => graphicBandQ(centers, i, 2)));
    expect(out[1]!.qValue).not.toBe(graphicBandQ(centers, 1, 1));
  });
});

describe('eq style views on a stored board', () => {
  const board = (view: string): BeBoard => ({
    v: 2,
    pageOrder: ['EQ'],
    page: 'EQ',
    boards: { EQ: [{ id: 'x', key: 'eq', view: view as BeView, x: 0, y: 0, w: 8, h: 4 }] }
  });
  const allowed = new Map<string, BeView[]>([['eq', ['eqIn', 'eqOut']]]);

  it('keeps a style the block serves, with its size', () => {
    const b = normalizeBoard(board('eqOut'), ['eq'], { viewsByKey: allowed });
    expect(b.boards.EQ![0]).toMatchObject({ view: 'eqOut', w: 8, h: 4 });
  });

  it('falls back a stored style the block no longer serves to the first one it does', () => {
    const b = normalizeBoard(board('eqPeq'), ['eq'], { viewsByKey: allowed });
    expect(b.boards.EQ![0]).toMatchObject({ view: 'eqIn', x: 0, y: 0 });
    // the footprint is the eq tile's: a stored huge width is clamped, a tiny one raised
    const huge = normalizeBoard({ ...board('eqOut'), boards: { EQ: [{ id: 'x', key: 'eq', view: 'eqOut', x: 0, y: 0, w: 40, h: 99 }] } }, ['eq'], { viewsByKey: allowed });
    expect(huge.boards.EQ![0]).toMatchObject({ view: 'eqOut', w: MAXC, h: 8 });
    const tiny = normalizeBoard({ ...board('eqOut'), boards: { EQ: [{ id: 'x', key: 'eq', view: 'eqOut', x: 0, y: 0, w: 1, h: 1 }] } }, ['eq'], { viewsByKey: allowed });
    expect(tiny.boards.EQ![0]).toMatchObject({ view: 'eqOut', w: 6, h: 2 }); // WP10: the eq floor is 2 cells tall
  });
});
