import { describe, expect, it } from 'vitest';
import { graphCatalogKey, isGraphKey, parseBlockVisuals } from './blockVisuals';

describe('parseBlockVisuals', () => {
  it('absent or not a list → undefined (no graphs)', () => {
    expect(parseBlockVisuals(undefined)).toBeUndefined();
    expect(parseBlockVisuals(null)).toBeUndefined();
    expect(parseBlockVisuals({ key: 'dynamics' })).toBeUndefined();
  });

  it('keeps well-formed entries with their roles and mode', () => {
    const v = parseBlockVisuals([
      { key: 'dynamics', kind: 'dynamics', title: 'Compressor curve', mode: 'compressor', roles: { threshold: 0, ratio: 1, gainReduction: 25 } }
    ]);
    expect(v).toEqual([{ key: 'dynamics', kind: 'dynamics', title: 'Compressor curve', mode: 'compressor', roles: { threshold: 0, ratio: 1, gainReduction: 25 } }]);
  });

  it('drops malformed entries and roles, keeps the first of a repeated key', () => {
    const v = parseBlockVisuals([
      { key: 'lfo', kind: 'lfo', title: 'LFO', roles: { rate: 2, shape: -1, depth: 1.5, phase: '3' } },
      { key: 'lfo', kind: 'lfo', title: 'second', roles: {} },
      { key: 'x', kind: 'nope', roles: {} },
      { key: 'bad key', kind: 'decay', roles: {} },
      { kind: 'decay', roles: {} },
      { key: 'decay', kind: 'decay', roles: null },
      'junk'
    ]);
    expect(v).toEqual([{ key: 'lfo', kind: 'lfo', title: 'LFO', roles: { rate: 2 } }]);
  });

  it('a missing title falls back to the key', () => {
    expect(parseBlockVisuals([{ key: 'echo', kind: 'echo', roles: { time: 8 } }])![0]!.title).toBe('echo');
  });
});

describe('EQ band / visual fields (WP4 contract)', () => {
  const band = (extra: Record<string, unknown>) => ({ key: 'b1', gain: 1, freq: 2, ...extra });
  const visual = (raw: Record<string, unknown>) => ({ key: 'eq', kind: 'eq', title: 'EQ', roles: {}, bands: [band(raw)], ...raw });

  it('keeps every valid shape / slope / centre field', () => {
    const v = parseBlockVisuals([
      {
        key: 'eq',
        kind: 'eq',
        title: 'EQ',
        mode: 'parametric',
        roles: {},
        bands: [
          band({
            q: 2,
            type: 3,
            label: 'Low Cut',
            shape: 'tilt',
            shapes: ['lowshelf', 'bogus', null, 'bell'],
            side: 'low',
            slope: 4,
            slopeDbPerOct: [12, -1, 0, 'x', 24],
            centerHz: 100,
            centerEstimated: true
          })
        ],
        enable: { param: 7, off: [0, 'x', -1] },
        qScale: 16
      }
    ]);
    expect(v![0]!.bands![0]).toEqual({
      key: 'b1',
      gain: 1,
      freq: 2,
      q: 2,
      type: 3,
      label: 'Low Cut',
      shape: 'tilt',
      shapes: ['lowshelf', null, null, 'bell'],
      side: 'low',
      slope: 4,
      slopeDbPerOct: [12, null, null, null, 24],
      centerHz: 100,
      centerEstimated: true
    });
    expect(v![0]!.enable).toEqual({ param: 7, off: [0] });
    expect(v![0]!.qScale).toBe(16);
  });

  it('drops a field that does not validate', () => {
    const v = parseBlockVisuals([
      visual({
        shape: 'wobble',
        shapes: ['nope', null],
        side: 'middle',
        slope: 1.5,
        slopeDbPerOct: [0, -2, 'x'],
        centerEstimated: false,
        enable: { param: 1, off: ['x', -1] },
        qScale: 1.5
      })
    ]);
    const b = v![0]!.bands![0]!;
    expect(b.shape).toBeUndefined();
    expect(b.shapes).toBeUndefined();
    expect(b.side).toBeUndefined();
    expect(b.slope).toBeUndefined();
    expect(b.slopeDbPerOct).toBeUndefined();
    expect(b.centerEstimated).toBeUndefined();
    expect(v![0]!.enable).toBeUndefined();
    expect(v![0]!.qScale).toBeUndefined();
  });
});

describe('graph keys', () => {
  it('prefix and predicate', () => {
    expect(graphCatalogKey('lfo1')).toBe('graph:lfo1');
    expect(isGraphKey('graph:lfo1')).toBe(true);
    expect(isGraphKey('graph:')).toBe(false);
    expect(isGraphKey('k4')).toBe(false);
  });
});
