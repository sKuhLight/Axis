import { describe, expect, it } from 'vitest';
import { cutDb, geqBandsFromLayout, hzFromLabel, orderFromLabel, shapeFromLabel } from './eq';
import type { DeviceLayout, LayoutControl } from '$lib/api/types';

const slider = (label: string, paramId: number): LayoutControl => ({ label, paramName: label, paramId, widget: 'slider', rawWidget: '' });
const knob = (label: string, paramId: number): LayoutControl => ({ label, paramName: label, paramId, widget: 'knob', rawWidget: '' });
const page = (name: string, rows: LayoutControl[][]) => ({ name, rows: rows.map((controls) => ({ section: 'parameters' as const, controls })) });
const lay = (pages: ReturnType<typeof page>[]): DeviceLayout => ({ family: 'AMP', pages });

describe('shapeFromLabel', () => {
  it('maps device type labels to curve shapes', () => {
    expect(shapeFromLabel('Blocking', true)).toBe('lowcut');
    expect(shapeFromLabel('Shelving', false)).toBe('highshelf');
    expect(shapeFromLabel('Peaking', true)).toBe('bell');
  });
});

describe('hzFromLabel', () => {
  it('reads plain and k-suffixed labels', () => {
    expect(hzFromLabel('100')).toBe(100);
    expect(hzFromLabel('1.6K')).toBe(1600);
    expect(hzFromLabel('8k')).toBe(8000);
    expect(hzFromLabel('Presence')).toBe(0);
  });
});

describe('geqBandsFromLayout', () => {
  it('returns [] with no layout', () => {
    expect(geqBandsFromLayout(null)).toEqual([]);
    expect(geqBandsFromLayout(lay([]))).toEqual([]);
  });

  // Verified against a live FM3: the amp's output EQ is eight sliders, ids 57..64. The param list
  // names 57..60 `Bass 2`/`Mid 2`/`Treble 2`/`Presence 2`, so only the layout gets this right.
  it('finds all eight amp output-EQ bands with the layout labels', () => {
    const layout = lay([
        page('Preamp', [[knob('Drive', 10), knob('Bass', 11), knob('Mid', 12)]]),
        page('Input EQ', [[knob('Frequency', 74), knob('Q', 73), knob('Gain', 75)]]),
        page('Output EQ', [
          [slider('62', 57), slider('125', 58), slider('250', 59), slider('500', 60),
           slider('1K', 61), slider('2K', 62), slider('4K', 63), slider('8K', 64)],
          [knob('Level', 1), knob('Balance', 2)]
        ])
    ]);
    const bands = geqBandsFromLayout(layout);
    expect(bands.map((b) => b.paramId)).toEqual([57, 58, 59, 60, 61, 62, 63, 64]);
    expect(bands.map((b) => b.label)).toEqual(['62', '125', '250', '500', '1K', '2K', '4K', '8K']);
    expect(bands.map((b) => b.hz)).toEqual([62, 125, 250, 500, 1000, 2000, 4000, 8000]);
  });

  // A live `7 Band Constant Q` GEQ: seven layout bands at 100..6400, against ten stale param names.
  it('takes the band count from the layout, not the param list', () => {
    const layout = lay([
        page('Graphic EQ', [
          [slider('100', 0), slider('200', 1), slider('400', 2), slider('800', 3),
           slider('1600', 4), slider('3200', 5), slider('6400', 6)],
          [knob('Balance', 12), knob('Level', 11)]
        ])
    ]);
    const bands = geqBandsFromLayout(layout);
    expect(bands).toHaveLength(7);
    expect(bands.map((b) => b.hz)).toEqual([100, 200, 400, 800, 1600, 3200, 6400]);
  });

  it('ignores rows of non-slider controls and word-labelled sliders', () => {
    const layout = lay([page('Amp', [
        [knob('100', 1), knob('200', 2), knob('400', 3), knob('800', 4)],
        [slider('Drive', 5), slider('Master', 6), slider('Presence', 7), slider('Depth', 8)]
      ])]);
    expect(geqBandsFromLayout(layout)).toEqual([]);
  });

  it('needs at least four bands before a row counts as a bank', () => {
    const three = lay([page('X', [[slider('100', 1), slider('200', 2), slider('400', 3)]])]);
    expect(geqBandsFromLayout(three)).toEqual([]);
    const four = lay([page('X', [[slider('100', 1), slider('200', 2), slider('400', 3), slider('800', 4)]])]);
    expect(geqBandsFromLayout(four)).toHaveLength(4);
  });

  it('takes only the frequency sliders from a mixed row', () => {
    const layout = lay([page('X', [[
        { label: '', paramName: null, paramId: null, widget: 'spacer' } as LayoutControl,
        slider('62', 57), slider('125', 58), slider('250', 59), slider('500', 60),
        knob('Level', 1)
      ]])]);
    expect(geqBandsFromLayout(layout).map((b) => b.paramId)).toEqual([57, 58, 59, 60]);
  });
});

describe('cutDb', () => {
  it('is already 3 dB down at the cutoff, for either side and order 1 or 2', () => {
    for (const shape of ['lowcut', 'highcut'] as const)
      for (const order of [1, 2]) expect(cutDb(shape, 1000, 1000, order)).toBeCloseTo(-3.01, 2);
  });

  it('falls 6 dB per octave per order', () => {
    for (const order of [1, 2, 4]) {
      const drop = cutDb('highcut', 1600, 100, order) - cutDb('highcut', 800, 100, order);
      expect(drop / order).toBeCloseTo(-6, 0);
    }
  });

  it('resonates at the cutoff when Q is high', () => {
    expect(cutDb('highcut', 1000, 1000, 2, 10)).toBeCloseTo(20, 5);
  });

  it('matches the official editor: 4th-order low-pass at 5083 Hz + High Cut at 5088 Hz', () => {
    const db = (f: number) => cutDb('highcut', f, 5083.3, 4, 0.707) + cutDb('highcut', f, 5088.2, 1);
    expect(db(1000)).toBeGreaterThan(-0.5);
    expect(db(5083)).toBeCloseTo(-9, 0);
    expect(db(7126)).toBeCloseTo(-20, 0); // where its curve leaves the ±20 dB plot
  });
});

describe('orderFromLabel', () => {
  it.each([
    ['2nd', 2],
    ['4th', 4],
    ['6 dB/OCT', 1],
    ['24 dB/oct', 4],
    ['THRU', undefined],
    [undefined, undefined]
  ])('%s → %s', (label, order) => {
    expect(orderFromLabel(label)).toBe(order);
  });
});
