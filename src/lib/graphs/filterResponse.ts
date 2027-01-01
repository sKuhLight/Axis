// Magnitude response of the device's EQ / filter types.
//
// The official editor plots the real response of the digital filter, so Axis does too. The formulas
// were chosen by fitting candidates to curves traced off official-editor screenshots (Filter, PEQ, amp
// and compressor; see the captures in filterResponse.test.ts) and agree with them to ~0.2 dB. Not
// covered by a capture: a 4th-order Tilt / Notch / "2" type, assumed to cascade like the types that
// were, and cutting with High-Shelf 2, assumed to mirror Low-Shelf 2.

import type { EQShape } from './eq';

const SAMPLE_RATE = 48000;
const BUTTERWORTH_Q = Math.SQRT1_2;
/** Bandwidth a bell gets when its band has no Q of its own — one octave, as on a graphic EQ. */
const OCTAVE_Q = Math.SQRT2;
/** Peaking 2 is a touch wider than Peaking, whose pole bandwidth is G^-0.5/Q. Empirical: fitted to one
 *  capture (+10 dB, Q 2) and then confirmed by a second one (−15 dB, Q 1). */
const BELL2_BANDWIDTH_EXP = -0.4;

/** Shapes the device's Gain knob does nothing to. */
export const isGainless = (s: EQShape): boolean =>
  s === 'lowcut' || s === 'highcut' || s === 'bandpass' || s === 'notch' || s === 'flat';

/** |a·s² + b·s + c|² at s = j·w. */
const quad = (a: number, b: number, c: number, w: number): number => (c - a * w * w) ** 2 + (b * w) ** 2;

/** Squared magnitude of one 2nd-order stage (one 1st-order stage for the tilt) at normalised
 *  frequency `w`; `g` is the linear gain, `k` = 1/Q. */
function stage(shape: EQShape, w: number, g: number, k: number): number {
  const a = Math.sqrt(g);
  const ra = Math.sqrt(a);
  const unit = quad(1, k, 1, w);
  switch (shape) {
    case 'highcut':
      return 1 / unit;
    case 'lowcut':
      return w ** 4 / unit;
    case 'bandpass':
      return (k * w) ** 2 / unit;
    case 'notch':
      return (1 - w * w) ** 2 / unit;
    case 'lowshelf':
      return g * (quad(1, ra * k, a, w) / quad(a, ra * k, 1, w));
    case 'highshelf':
      return g * (quad(a, ra * k, 1, w) / quad(1, ra * k, a, w));
    // The "2" shelves are the dry signal plus (G − 1) × a resonant low-/high-pass. A cut is the mirror
    // image of the boost, not the same formula with G < 1.
    case 'lowshelf2':
      return g >= 1 ? quad(1, k, g, w) / unit : unit / quad(1, k, 1 / g, w);
    case 'highshelf2':
      return g >= 1 ? quad(g, k, 1, w) / unit : unit / quad(1 / g, k, 1, w);
    case 'bell':
      return quad(1, k * a, 1, w) / quad(1, k / a, 1, w);
    case 'bell2': {
      const kp = k * Math.pow(g, BELL2_BANDWIDTH_EXP);
      return quad(1, kp * g, 1, w) / quad(1, kp, 1, w);
    }
    case 'tilt': // first order, no Q: −gain below, +gain above, 0 dB at the centre
      return quad(0, g, 1, w) / quad(0, 1, g, w);
    case 'flat':
      return 1;
  }
}

/** Response in dB at `f` of a band centred on `fc`.
 *
 *  `order` is the device's filter order: it cascades identical 2nd-order stages, so 4th order doubles
 *  the whole curve — including a shelf's or bell's gain, exactly as the official editor shows. An odd
 *  order (a 6 dB/oct cut) adds a first-order stage. */
export function responseDb(
  shape: EQShape,
  f: number,
  fc: number,
  { gain = 0, q, order = 2, analog = false }: { gain?: number; q?: number; order?: number; analog?: boolean } = {}
): number {
  // Bilinear-transform frequency warping, clamped just below Nyquist. An analog-modelled filter has none.
  const warp = (hz: number) => analog ? hz : Math.tan((Math.PI * Math.min(hz, SAMPLE_RATE * 0.499)) / SAMPLE_RATE);
  const w = warp(f) / warp(fc);
  const qv = q ?? (shape === 'bell' || shape === 'bell2' ? OCTAVE_Q : BUTTERWORTH_Q);
  const second = stage(shape, w, Math.pow(10, gain / 20), 1 / Math.max(0.05, qv));
  let db = Math.floor(order / 2) * 10 * Math.log10(Math.max(1e-20, second));
  if (order % 2 && (shape === 'lowcut' || shape === 'highcut')) {
    const r2 = shape === 'highcut' ? w * w : 1 / (w * w);
    db -= 10 * Math.log10(1 + r2);
  }
  return db;
}
