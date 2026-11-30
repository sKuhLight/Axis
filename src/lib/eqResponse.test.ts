import { describe, expect, it } from 'vitest';
import { bandResponseDb, bellDb, cutDb, estimatedBandCenters, graphicBandQ, shelfDb, tiltDb } from './eqResponse';

describe('cutDb', () => {
  it('is −3.01 dB at the corner for the Butterworth Q', () => {
    expect(cutDb('low', 1000, 1000, 12)).toBeCloseTo(-3.01, 2);
    expect(cutDb('high', 1000, 1000, 12)).toBeCloseTo(-3.01, 2);
  });

  it('follows the slope: 24 dB/oct loses ≈ 24 dB one octave into the cut', () => {
    expect(cutDb('low', 500, 1000, 24)).toBeCloseTo(-24, 0);
    expect(cutDb('high', 2000, 1000, 24)).toBeCloseTo(-24, 0);
  });

  it('a high Q peaks at the corner (Q = 2 → +6.02 dB)', () => {
    expect(cutDb('low', 1000, 1000, 12, 2)).toBeCloseTo(6.02, 1);
  });

  it('is symmetric around the corner', () => {
    expect(cutDb('low', 250, 1000, 18)).toBeCloseTo(cutDb('high', 4000, 1000, 18), 6);
  });

  it('orders the slopes (6 dB/oct attenuates less than 48 dB/oct)', () => {
    expect(cutDb('low', 250, 1000, 6)).toBeGreaterThan(cutDb('low', 250, 1000, 48));
    expect(cutDb('low', 250, 1000, 48)).toBe(-60); // two octaves into a very steep cut: the floor
  });

  it('floors at −60 dB', () => {
    expect(cutDb('low', 1, 20000, 48)).toBe(-60);
  });
});

describe('bell and shelf laws', () => {
  it('a bell peaks at its gain and falls away', () => {
    expect(bellDb(1000, 1000, 6, 1.4)).toBeCloseTo(6, 6);
    expect(Math.abs(bellDb(100, 1000, 6, 1.4))).toBeLessThan(0.1);
  });

  it('shelves reach their full gain on their side and 0 on the other', () => {
    expect(shelfDb('low', 100, 1000, 6)).toBeCloseTo(6, 1);
    expect(shelfDb('low', 10000, 1000, 6)).toBeCloseTo(0, 1);
    expect(shelfDb('high', 10000, 1000, 6)).toBeCloseTo(6, 1);
    expect(shelfDb('high', 100, 1000, 6)).toBeCloseTo(0, 1);
  });

  it('a tilt pivots at its frequency and reaches ±gain/2 far out', () => {
    expect(tiltDb(1000, 1000, 6)).toBeCloseTo(0, 6);
    expect(tiltDb(100, 1000, 6)).toBeCloseTo(-3, 0);
    expect(tiltDb(10000, 1000, 6)).toBeCloseTo(3, 0);
  });

  it('dispatches a band on its shape', () => {
    expect(bandResponseDb('lowshelf', 100, 1000, 6, 1)).toBeCloseTo(6, 1);
    expect(bandResponseDb('highcut', 2000, 1000, 0, 1)).toBeLessThan(0);
    expect(bandResponseDb('tilt', 10000, 1000, 6, 1)).toBeCloseTo(3, 0);
  });
});

describe('estimatedBandCenters', () => {
  it('spaces bands evenly from 100 Hz to 6400 Hz', () => {
    expect(estimatedBandCenters(3)).toEqual([100, 800, 6400]);
    expect(estimatedBandCenters(4)).toEqual([100, 400, 1600, 6400]);
    expect(estimatedBandCenters(5)).toEqual([100, 283, 800, 2263, 6400]);
  });

  it('handles a single band and none', () => {
    expect(estimatedBandCenters(1)).toEqual([800]);
    expect(estimatedBandCenters(0)).toEqual([]);
  });
});

describe('graphicBandQ', () => {
  it('derives the nominal Q from the neighbour spacing', () => {
    expect(graphicBandQ([100, 200, 400], 1)).toBeCloseTo(Math.SQRT2, 5); // one octave → 1.414
    expect(graphicBandQ([100, 141.421356, 200], 1)).toBeCloseTo(2.87, 1); // half an octave
    // an edge band uses its single gap
    expect(graphicBandQ([100, 200, 400], 0)).toBeCloseTo(Math.SQRT2, 5);
  });

  it('scales with Master Q and clamps the scale', () => {
    expect(graphicBandQ([100, 200, 400], 1, 2)).toBeCloseTo(2 * Math.SQRT2, 5);
    expect(graphicBandQ([100, 200, 400], 1, 100)).toBeCloseTo(10 * Math.SQRT2, 5);
  });
});
