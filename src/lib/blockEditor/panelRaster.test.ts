import { describe, expect, it } from 'vitest';
import { FIXED_DEFAULT, FIXED_MAX, panelColumnsForWidth, panelRowsForHeight } from './boardMetrics';

describe('panel raster from the measured dock (B fix)', () => {
  it('a wide dock shows more columns (up to the panel maximum)', () => {
    // cell 42, gap 14 -> pitch 56
    expect(panelColumnsForWidth(616, 42, 14)).toBe(FIXED_MAX); // 11 computed -> clamped 8
    expect(panelColumnsForWidth(400, 42, 14)).toBe(7); // (400 + 14) / 56 = 7
    expect(panelColumnsForWidth(296, 42, 14)).toBe(5); // 310 / 56 = 5
  });

  it('never drops below the panel default on a narrow dock', () => {
    expect(panelColumnsForWidth(216, 42, 14)).toBe(FIXED_DEFAULT); // 230 / 56 = 4
    expect(panelColumnsForWidth(120, 42, 14)).toBe(FIXED_DEFAULT);
    expect(panelColumnsForWidth(0, 42, 14)).toBe(FIXED_DEFAULT);
    expect(FIXED_DEFAULT).toBe(4);
  });

  it('fills the panel height, down to one row', () => {
    expect(panelRowsForHeight(460, 20, 42, 14)).toBe(7); // (460 - 20) / 56 = 7
    expect(panelRowsForHeight(120, 20, 42, 14)).toBe(1); // 100 / 56 = 1
    expect(panelRowsForHeight(10, 20, 42, 14)).toBe(1);
  });
});
