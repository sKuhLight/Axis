import { describe, it, expect } from 'vitest';
import type { EQShape } from './eq';
import { responseDb } from './filterResponse';

// Points [Hz, dB] traced off official-editor screenshots of the FM3 Filter block at 1 kHz with the
// cuts fully open. Reading accuracy is ~0.2 dB vertically and one pixel horizontally, which on the
// steep part of a 4th-order shelf is another ~0.5 dB.
const PIXEL = 10 ** (1 / 322); // the captures are 322 px per decade
type Capture = [name: string, shape: EQShape, settings: { gain: number; q: number; order: number }, points: [number, number][]];
const CAPTURES: Capture[] = [
  ['Low-Shelf 2nd', 'lowshelf', { gain: 10, q: 2, order: 2 }, [[100, 9.8], [500, 12.4], [700, 13.6], [1000, 4.7], [1500, -4], [2000, -2.5], [4000, -0.6]]],
  ['Low-Shelf 4th', 'lowshelf', { gain: 10, q: 2, order: 4 }, [[1000, 9.4], [1500, -8], [2000, -5.1], [4000, -1.1]]],
  ['Low-Shelf 2', 'lowshelf2', { gain: 10, q: 2, order: 2 }, [[100, 9.8], [500, 11.1], [1000, 12.5], [1500, -2], [2000, -7.3], [4000, -1.2]]],
  ['High-Shelf', 'highshelf', { gain: 10, q: 2, order: 2 }, [[100, -0.1], [500, -2.6], [700, -3.9], [1000, 5.1], [1500, 13.7], [4000, 10.3]]],
  ['High-Shelf 2', 'highshelf2', { gain: 10, q: 2, order: 2 }, [[100, -0.2], [300, -1.9], [500, -7.5], [1000, 12.7], [1500, 12.2], [4000, 10.1]]],
  ['Peaking 2nd', 'bell', { gain: 10, q: 2, order: 2 }, [[300, 0.3], [500, 1.1], [700, 3.3], [1000, 9.6], [1500, 2.7], [2000, 1.1]]],
  ['Peaking 4th', 'bell', { gain: 10, q: 2, order: 4 }, [[300, 0.6], [500, 2.3], [700, 6.6], [1500, 5.4], [2000, 2.2]]],
  ['Peaking 2', 'bell2', { gain: 10, q: 2, order: 2 }, [[300, 0.4], [500, 1.4], [700, 3.8], [1000, 9.6], [1500, 3.2], [2000, 1.3]]],
  ['Tilt EQ', 'tilt', { gain: 10, q: 2, order: 2 }, [[100, -9.4], [300, -7.1], [500, -4.6], [1000, 0], [1500, 2.8], [2000, 4.6], [4000, 7.8]]],
  ['Band-Pass 2nd', 'bandpass', { gain: 0, q: 2, order: 2 }, [[300, -15.4], [500, -9.7], [1000, 0], [1500, -5.7], [4000, -17.4]]],
  ['Band-Pass 4th', 'bandpass', { gain: 0, q: 2, order: 4 }, [[700, -9.5], [1000, -0.1], [1500, -11.4]]],
  ['Notch', 'notch', { gain: 0, q: 2, order: 2 }, [[300, -0.1], [500, -0.5], [700, -1.7], [1500, -1.3], [2000, -0.5]]],
  ['High-Pass 4th', 'lowcut', { gain: 0, q: 0.707, order: 4 }, [[700, -13.9], [1000, -5.8], [1500, -1.5], [2000, -0.5]]],
  ['Null', 'flat', { gain: 10, q: 0.707, order: 4 }, [[100, 0], [1000, 0], [4000, 0]]]
];

describe('responseDb vs the official editor', () => {
  it.each(CAPTURES)('%s', (_name, shape, settings, points) => {
    for (const [hz, db] of points) {
      const errors = [hz / PIXEL, hz, hz * PIXEL].map((f) => Math.abs(responseDb(shape, f, 1000, settings) - db));
      expect(Math.min(...errors), `${hz} Hz`).toBeLessThan(0.5);
    }
  });

  // Second batch. The two Filter captures are calibrated on a −10 dB shelf's plateau, which reads
  // −9.72 dB against the gridlines (the plot is inset ~3%); the first batch above is uncalibrated.
  const near = (got: number, want: number) => expect(Math.abs(got - want)).toBeLessThan(0.5);

  it.each([[300, -1.5], [500, -4.2], [700, -8.4], [1000, -15], [2000, -4.1], [5000, -0.6]])('Peaking 2 cutting 15 dB at Q 1: %i Hz', (hz, db) => {
    near(responseDb('bell2', hz, 1000, { gain: -15, q: 1 }), db);
  });

  it.each([[200, -10.2], [500, -11.4], [700, -12.8], [1000, -12.8], [1800, 8.6], [3000, 2.5]])('Low-Shelf 2 cutting 10 dB mirrors its boost: %i Hz', (hz, db) => {
    near(responseDb('lowshelf2', hz, 1000, { gain: -10, q: 2 }), db);
  });

  it.each([[30, -16.4], [100, -6.9], [200, -3], [1000, -0.3], [5000, -3], [10000, -7.9]])('amp Input EQ / compressor cuts at 200 Hz and 5 kHz are first-order: %i Hz', (hz, db) => {
    near(responseDb('lowcut', hz, 200, { order: 1 }) + responseDb('highcut', hz, 5000, { order: 1 }), db);
  });

  it.each([[30, -16.7], [70, -9.6], [5000, -3.1], [10000, -7.1], [18000, -11.7]])('amp transformer cuts at 200 Hz and 5 kHz are analog: %i Hz', (hz, db) => {
    near(responseDb('lowcut', hz, 200, { order: 1, analog: true }) + responseDb('highcut', hz, 5000, { order: 1, analog: true }), db);
  });

  it.each([[70, -17.9], [100, -12], [136, -7.3], [200, -2.9], [300, -0.7]])('PEQ Blocking at 200 Hz, 12 dB/Oct: %i Hz', (hz, db) => {
    near(responseDb('lowcut', hz, 200), db);
  });

  it('4th-order Low-Pass at 5083 Hz with High Cut at 5088 Hz', () => {
    const db = (f: number) => responseDb('highcut', f, 5083.3, { q: 0.707, order: 4 }) + responseDb('highcut', f, 5088.2, { order: 1 });
    expect(db(5034)).toBeCloseTo(-9, 0);
    expect(db(7126)).toBeCloseTo(-20, 0); // where its curve leaves the ±20 dB plot
  });
});

describe('responseDb', () => {
  it('cuts fall 6 dB per octave per order', () => {
    for (const order of [1, 2, 4]) {
      const drop = responseDb('highcut', 1600, 100, { order }) - responseDb('highcut', 800, 100, { order });
      expect(drop / order).toBeCloseTo(-6, 0);
    }
  });

  it('a gain band is flat at 0 dB', () => {
    for (const shape of ['bell', 'bell2', 'lowshelf', 'highshelf', 'lowshelf2', 'highshelf2', 'tilt'] as const)
      for (const hz of [50, 900, 1000, 9000]) expect(responseDb(shape, hz, 1000, { gain: 0, q: 2 })).toBeCloseTo(0, 6);
  });

  it('stays finite at the centre of a notch and at the edges of the plot', () => {
    expect(Number.isFinite(responseDb('notch', 1000, 1000, { q: 2, order: 4 }))).toBe(true);
    expect(Number.isFinite(responseDb('lowcut', 20, 20000, { order: 8 }))).toBe(true);
  });
});
