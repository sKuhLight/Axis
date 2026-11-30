import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_EQ_TILE_STYLE,
  EQ_TILE_STYLES,
  EQ_TILE_STYLE_NAME,
  eqBandCaption,
  eqStyleChoices,
  eqStyleOf,
  eqStyleRows,
  isEqTileStyle,
  normalizeEqTileStyle
} from './eqTileStyle';

describe('eq tile styles (M10 H)', () => {
  it('offers exactly the four styles, the curve first as the default', () => {
    expect(EQ_TILE_STYLES).toEqual(['curve', 'curve+faders', 'faders', 'knobs']);
    expect(DEFAULT_EQ_TILE_STYLE).toBe('curve');
    expect(Object.keys(EQ_TILE_STYLE_NAME)).toEqual([...EQ_TILE_STYLES]);
  });

  it('accepts only the four names', () => {
    for (const style of EQ_TILE_STYLES) expect(isEqTileStyle(style)).toBe(true);
    expect(isEqTileStyle('bars')).toBe(false);
    expect(isEqTileStyle(undefined)).toBe(false);
    expect(isEqTileStyle(3)).toBe(false);
  });

  it('an absent or unknown stored style renders the curve (old boards load unchanged)', () => {
    expect(eqStyleOf(undefined)).toBe('curve');
    expect(eqStyleOf('nope')).toBe('curve');
    expect(eqStyleOf('knobs')).toBe('knobs');
  });

  it('persists the curve as no field and an unknown value as no field', () => {
    expect(normalizeEqTileStyle('curve')).toBeUndefined();
    expect(normalizeEqTileStyle('junk')).toBeUndefined();
    expect(normalizeEqTileStyle(undefined)).toBeUndefined();
    for (const style of ['curve+faders', 'faders', 'knobs'] as const) expect(normalizeEqTileStyle(style)).toBe(style);
  });

  it('the View menu gets a Style header plus one radio row per style, only the current checked', () => {
    const pick = vi.fn();
    const c = (id: string) => `x x-${id}`;
    const rows = eqStyleRows('faders', pick, c);
    expect(rows.map((r) => [r.id, r.kind, r.label, r.checked])).toEqual([
      ['view.style', 'header', 'Style', undefined],
      ['view.style.curve', 'radio', 'Curve', false],
      ['view.style.curve+faders', 'radio', 'Curve + faders', false],
      ['view.style.faders', 'radio', 'Faders', true],
      ['view.style.knobs', 'radio', 'Knobs', false]
    ]);
    expect(rows[0]!.hint).toBe('Faders');
    rows[2]!.run();
    expect(pick).toHaveBeenCalledWith('curve+faders');
    rows[3]!.run(); // the current style does nothing
    expect(pick).toHaveBeenCalledTimes(1);
  });

  it('the plain style choices (no header) feed the arrange bar of a ⋯ picker', () => {
    const pick = vi.fn();
    const c = (id: string) => `x x-${id}`;
    const rows = eqStyleChoices('curve', pick, c);
    expect(rows.map((r) => [r.id, r.kind, r.label, r.checked])).toEqual([
      ['view.style.curve', 'radio', 'Curve', true],
      ['view.style.curve+faders', 'radio', 'Curve + faders', false],
      ['view.style.faders', 'radio', 'Faders', false],
      ['view.style.knobs', 'radio', 'Knobs', false]
    ]);
    expect(rows.some((r) => r.separatorBefore)).toBe(false);
    rows[0]!.run(); // the current style does nothing
    expect(pick).not.toHaveBeenCalled();
    rows[3]!.run();
    expect(pick).toHaveBeenCalledWith('knobs');
  });

  it('captions a band by its fixed centre (Hz, k) and falls back to the param name', () => {
    expect(eqBandCaption(62, 'Band 1')).toBe('62');
    expect(eqBandCaption(1000, 'Band 3')).toBe('1k');
    expect(eqBandCaption(1600, 'Band 4')).toBe('1.6k');
    expect(eqBandCaption(null, 'Low Cut')).toBe('Low Cut');
    expect(eqBandCaption(0, 'Low Cut')).toBe('Low Cut');
  });
});
