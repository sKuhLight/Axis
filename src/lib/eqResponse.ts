// The EQ display laws: one pure module for the curve maths the EQ tile (EQGraph.svelte) draws and
// eqStyles.ts uses for band Q / estimated centres. Nothing here knows params — every argument is the
// band's own display value (Hz, dB, Q, dB/oct).

import type { EqShape } from './types';

const SQRT_HALF = Math.SQRT1_2;

/** A bell's dB at `f`: `gain` at the centre, falling off over a width set by Q. */
export function bellDb(f: number, fc: number, gain: number, q: number): number {
  if (!(f > 0) || !(fc > 0)) return 0;
  const L = Math.log10(f) - Math.log10(fc);
  const s = 0.34 / Math.max(0.3, q);
  const d = L / s;
  return gain * Math.exp(-0.5 * d * d);
}

/** A shelf's dB at `f`: `gain` on its side of `fc`, flat towards 0 on the other. */
export function shelfDb(kind: 'low' | 'high', f: number, fc: number, gain: number): number {
  if (!(f > 0) || !(fc > 0)) return 0;
  const L = Math.log10(f) - Math.log10(fc);
  return kind === 'low' ? gain * (1 / (1 + Math.pow(10, 2.2 * L))) : gain * (1 / (1 + Math.pow(10, -2.2 * L)));
}

/** Tilt: +gain/2 on the highs, −gain/2 on the lows, 0 at the pivot. */
export function tiltDb(f: number, fc: number, gain: number): number {
  return shelfDb('high', f, fc, gain / 2) + shelfDb('low', f, fc, -gain / 2);
}

/**
 * A cut's dB at `f`: the rolloff of `slope` (dB/oct → order = round(slope/6)) plus a Q-shaped second-order
 * section at the corner. Q = 1/√2 is exactly the Butterworth corner (the section cancels to the plain
 * rolloff: −3.01 dB at the corner, ≈ −order·6 dB an octave beyond); a higher Q peaks at the corner.
 * `kind` is the cut's side: a low cut attenuates below `fc`, a high cut above it.
 */
export function cutDb(kind: 'low' | 'high', f: number, fc: number, slope = 12, q = SQRT_HALF): number {
  if (!(f > 0) || !(fc > 0)) return 0;
  const order = Math.max(1, Math.round(slope / 6));
  const x = kind === 'low' ? fc / f : f / fc; // 1 at the corner, > 1 beyond it
  const x2 = x * x;
  const rolloff = -10 * Math.log10(1 + Math.pow(x, 2 * order));
  const section = 10 * Math.log10((1 + x2 * x2) / ((1 - x2) ** 2 + (x / Math.max(0.05, q)) ** 2));
  return Math.max(-60, rolloff + section);
}

/** One band's dB at `f`, dispatched on its shape (`slopeDbPerOct` only matters for a cut). */
export function bandResponseDb(shape: EqShape, f: number, fc: number, gain: number, q: number, slopeDbPerOct?: number): number {
  switch (shape) {
    case 'bell':
      return bellDb(f, fc, gain, q);
    case 'lowshelf':
      return shelfDb('low', f, fc, gain);
    case 'highshelf':
      return shelfDb('high', f, fc, gain);
    case 'tilt':
      return tiltDb(f, fc, gain);
    case 'lowcut':
      return cutDb('low', f, fc, slopeDbPerOct, q);
    case 'highcut':
      return cutDb('high', f, fc, slopeDbPerOct, q);
    default:
      return 0;
  }
}

/** Even log-spaced band centres from 100 Hz to 6400 Hz — the graphic-EQ fallback for named bands. */
export function estimatedBandCenters(n: number): number[] {
  if (!Number.isFinite(n) || n <= 0) return [];
  if (n === 1) return [800];
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(Math.round(100 * 64 ** (i / (n - 1))));
  return out;
}

/**
 * The nominal Q of a graphic band from the spacing of its neighbours: the geometric-mean ratio of the two
 * gaps (the single gap at an edge), `Q = √r/(r−1)` — two octaves apart gives 1.414. Master Q (`scale`)
 * widens or narrows every band; both are clamped to sane ranges.
 */
export function graphicBandQ(centers: readonly number[], i: number, scale = 1): number {
  const c = centers[i];
  const prev = i > 0 ? centers[i - 1] : undefined;
  const next = i < centers.length - 1 ? centers[i + 1] : undefined;
  let r = 1;
  if (c != null && c > 0) {
    if (prev != null && prev > 0 && next != null && next > 0) r = Math.sqrt(next / prev);
    else if (next != null && next > 0) r = next / c;
    else if (prev != null && prev > 0) r = c / prev;
  }
  const nominal = r > 1 && Number.isFinite(r) ? Math.sqrt(r) / (r - 1) : 1.4;
  const clamped = Math.max(0.3, Math.min(8, nominal));
  return clamped * Math.max(0.1, Math.min(10, scale));
}
