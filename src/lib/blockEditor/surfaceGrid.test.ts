import { describe, expect, it } from 'vitest';
import { surfaceGridMetrics } from './surfaceGrid';

describe('surface grid geometry (B)', () => {
  it('the dots sit at every cell centre and the surface spans the cells + gaps', () => {
    expect(surfaceGridMetrics(42, 14, 4, 2)).toEqual({ st: 56, ctr: 49, width: 210, height: 98 });
    expect(surfaceGridMetrics(30, 0, 3, 3)).toEqual({ st: 30, ctr: 30, width: 90, height: 90 });
  });
  it('never goes negative', () => {
    expect(surfaceGridMetrics(-1, -2, -3, 0)).toEqual({ st: 0, ctr: 0, width: 0, height: 0 });
  });
});
