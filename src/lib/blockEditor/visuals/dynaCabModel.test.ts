import { describe, expect, it } from 'vitest';
import { DYNA_CAB, clamp01, depthScale, dynaReadout, positionForX, roleParamId, xForPosition } from './dynaCabModel';

describe('DynaCab mic geometry (M14)', () => {
  it('maps the dot x to Position 0..1 (centre to rim) and back', () => {
    expect(positionForX(DYNA_CAB.apexX)).toBe(0);
    expect(positionForX(DYNA_CAB.rimX)).toBe(1);
    expect(positionForX((DYNA_CAB.apexX + DYNA_CAB.rimX) / 2)).toBeCloseTo(0.5, 6);
    for (const p of [0, 0.12, 0.35, 0.5, 0.87, 1]) expect(positionForX(xForPosition(p))).toBeCloseTo(p, 6);
  });

  it('clamps outside the cone and around a non-finite pointer', () => {
    expect(positionForX(DYNA_CAB.apexX - 40)).toBe(0);
    expect(positionForX(DYNA_CAB.rimX + 40)).toBe(1);
    expect(positionForX(Number.NaN)).toBe(0);
    expect(xForPosition(-2)).toBe(DYNA_CAB.apexX);
    expect(xForPosition(4)).toBe(DYNA_CAB.rimX);
    expect(clamp01(0.42)).toBeCloseTo(0.42, 6);
  });

  it('makes distance a depth cue: nearer = larger and more solid', () => {
    const near = depthScale(0);
    const far = depthScale(1);
    expect(near.radius).toBeGreaterThan(far.radius);
    expect(near.opacity).toBeGreaterThan(far.opacity);
    expect(depthScale(2)).toEqual(far);
    expect(depthScale(-1)).toEqual(near);
  });

  it('reads both norms out, with a dash for a missing one', () => {
    expect(dynaReadout(0.42, 0.3)).toBe('P 0.42 · D 0.30');
    expect(dynaReadout(null, 0.5)).toBe('P – · D 0.50');
    expect(dynaReadout(1.5, undefined)).toBe('P 1.00 · D –');
  });
});

describe('role resolution is per visual (per-slot isolation, M14)', () => {
  it('resolves a role to its own visual only: two visuals with different position ids never mix', () => {
    const cab1 = { roles: { position: 93, distance: 97 } };
    const cab2 = { roles: { position: 94, distance: 98 } };
    expect(roleParamId(cab1, 'position')).toBe(93);
    expect(roleParamId(cab2, 'position')).toBe(94);
    expect(roleParamId(cab1, 'position')).not.toBe(roleParamId(cab2, 'position'));
    // a write keyed by one visual's role can only name that visual's param
    const target = new Map<number, string>([[93, 'cab1'], [94, 'cab2']]);
    expect(target.get(roleParamId(cab2, 'position')!)).toBe('cab2');
  });

  it('refuses a missing or malformed role instead of falling back to another param', () => {
    expect(roleParamId({ roles: {} }, 'position')).toBeNull();
    expect(roleParamId(null, 'position')).toBeNull();
    expect(roleParamId({ roles: { position: Number.NaN } }, 'position')).toBeNull();
    expect(roleParamId({ roles: { position: -1 } }, 'position')).toBeNull();
    expect(roleParamId({ roles: { position: 2.5 } }, 'position')).toBeNull();
  });
});
