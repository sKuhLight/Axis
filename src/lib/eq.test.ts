import { describe, expect, it } from 'vitest';
import { shapeFromLabel, slopeFromLabel } from './eq';

describe('shapeFromLabel', () => {
  it('maps the amp EQ type labels (LOWSHELF / HIGHSHELF / TILT EQ)', () => {
    expect(shapeFromLabel('LOWSHELF', false)).toBe('lowshelf');
    expect(shapeFromLabel('HIGHSHELF', false)).toBe('highshelf');
    expect(shapeFromLabel('TILT EQ', false)).toBe('tilt');
  });

  it('maps the full "Low Cut" / "High Cut" labels before the side-less rules', () => {
    expect(shapeFromLabel('Low Cut', false)).toBe('lowcut');
    expect(shapeFromLabel('High Cut', true)).toBe('highcut');
    expect(shapeFromLabel('HPF', false)).toBe('lowcut');
    expect(shapeFromLabel('LPF', true)).toBe('highcut');
    expect(shapeFromLabel('Low Pass', true)).toBe('highcut');
    expect(shapeFromLabel('High Pass', false)).toBe('lowcut');
  });

  it('maps hyphenated and underscored labels like their spaced forms', () => {
    expect(shapeFromLabel('Low-Shelf', false)).toBe('lowshelf');
    expect(shapeFromLabel('High-Pass', false)).toBe('lowcut');
    expect(shapeFromLabel('LOW_CUT', true)).toBe('lowcut');
  });

  it('resolves the side-less PEQ labels by the band side', () => {
    expect(shapeFromLabel('Blocking', true)).toBe('lowcut');
    expect(shapeFromLabel('Blocking', false)).toBe('highcut');
    expect(shapeFromLabel('Shelving', true)).toBe('lowshelf');
    expect(shapeFromLabel('Shelving', false)).toBe('highshelf');
  });

  it('falls back to a bell', () => {
    expect(shapeFromLabel('Peaking', true)).toBe('bell');
    expect(shapeFromLabel('', true)).toBe('bell');
    expect(shapeFromLabel(undefined, false)).toBe('bell');
  });
});

describe('slopeFromLabel', () => {
  it('parses the dB/oct a slope label names', () => {
    expect(slopeFromLabel('24 dB/OCT')).toBe(24);
    expect(slopeFromLabel('6 db / oct')).toBe(6);
    expect(slopeFromLabel('12.5 dB/oct')).toBe(12.5);
  });

  it('is undefined when the label names no slope', () => {
    expect(slopeFromLabel('6 dB')).toBeUndefined();
    expect(slopeFromLabel(null)).toBeUndefined();
    expect(slopeFromLabel(undefined)).toBeUndefined();
  });
});
