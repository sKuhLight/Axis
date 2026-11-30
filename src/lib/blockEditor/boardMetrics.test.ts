import { describe, expect, it } from 'vitest';
import { CONTROL_CELLS, FIXED_DEFAULT, FIXED_MAX, FIXED_MIN, MAXC, SLOT, dividerBand, labelFontPx, panelDividerBand } from './boardMetrics';
import { BE_SPEC, FIXED_DEFAULT_COLS, FIXED_MAX_COLS, FIXED_MIN_COLS, MAXC as BOARD_MAXC } from './boardModel';
import { labelPx } from './boardView';
import { SLOT as LAYOUT_SLOT } from './layoutPlacement';

describe('shared board metrics', () => {
  it('equal the previous literals on every consumer (no accidental drift)', () => {
    expect(SLOT).toBe(2);
    expect(MAXC).toBe(24);
    expect(CONTROL_CELLS).toEqual({ w: 2, h: 2 });
    expect([FIXED_MIN, FIXED_DEFAULT, FIXED_MAX]).toEqual([2, 4, 8]);
    // the Block Editor's own exports still carry exactly those values
    expect(BOARD_MAXC).toBe(MAXC);
    expect(LAYOUT_SLOT).toBe(SLOT);
    expect([FIXED_MIN_COLS, FIXED_DEFAULT_COLS, FIXED_MAX_COLS]).toEqual([FIXED_MIN, FIXED_DEFAULT, FIXED_MAX]);
    expect(BE_SPEC.knob.w).toBe(CONTROL_CELLS.w);
    expect(BE_SPEC.knob.h).toBe(CONTROL_CELLS.h);
    // the panel raster
    // the panel's own metrics (customPanelBoard was retired in M11 B2: the panel is a real board now)
    expect([CONTROL_CELLS.w, CONTROL_CELLS.h, FIXED_DEFAULT, FIXED_MAX]).toEqual([2, 2, 4, 8]);
  });

  it('the Block Editor band is max(10, gap); its label font is the label size minus 1.5 px', () => {
    expect([dividerBand(8), dividerBand(10), dividerBand(16), dividerBand(0)]).toEqual([10, 10, 16, 10]);
    expect(labelFontPx(40)).toBe(9.5); // label 11 (round 11.2)
    expect(labelFontPx(24)).toBe(8.5); // label clamped to 10
    expect(labelFontPx(80)).toBe(10.5); // label clamped to 12
    expect(labelPx(40)).toBe(11); // the editor's own label size is unchanged
    expect(labelPx(24)).toBe(10);
    expect(labelPx(80)).toBe(12);
  });

  it('the panel band is never under the editor band, and a label always clears the control below', () => {
    for (const cell of [24, 28, 32, 40, 64, 96, 160]) {
      for (const gap of [0, 8, 10, 14, 20, 24]) {
        const band = panelDividerBand(gap, cell);
        expect(band).toBeGreaterThanOrEqual(dividerBand(gap));
        expect(band - labelFontPx(cell)).toBeGreaterThanOrEqual(2); // one-line label + the 2 px gap
      }
    }
    // the worst case: the smallest panel cell with the smallest gap and a one-line (untruncated) label
    expect(panelDividerBand(0, 24) - labelFontPx(24)).toBeGreaterThanOrEqual(2);
    expect(panelDividerBand(0, 24)).toBeGreaterThanOrEqual(dividerBand(0));
  });
});
