import { describe, expect, it } from 'vitest';
import type { BlockVisual, EnumParam, NamedParam } from '../../types';
import {
  cabTraceSignature,
  gainReductionDb,
  graphPlot,
  grPeak,
  grPeakShown,
  grScaleMinDb,
  GR_FALLBACK_MIN_DB,
  GR_PEAK_HOLD_MS,
  IMPEDANCE_LF_PEAK_MAX_DB,
  IMPEDANCE_NOTE,
  ORIGIN_TICK_GAP,
  playheadAt,
  VB_H,
  VB_W,
  type GraphInputs
} from './graphModel';

// a knob as the board holds it: its display value follows `norm` over min..max (format.ts paramValue)
const knob = (id: number, value: number, unit = '', min?: number, max?: number): NamedParam => ({
  id,
  name: `P${id}`,
  value,
  norm: min != null && max != null && max > min ? (value - min) / (max - min) : 0,
  unit,
  min,
  max
});
const enm = (id: number, labels: string[], value: number): EnumParam => ({ id, name: `E${id}`, value, options: labels.map((label, i) => ({ value: i, label })) });
function inputs(params: NamedParam[], enums: EnumParam[] = [], extra: Partial<GraphInputs> = {}): GraphInputs {
  const k = new Map(params.map((p) => [p.id!, p]));
  const e = new Map(enums.map((x) => [x.id, x]));
  return { knob: (id) => k.get(id), enm: (id) => e.get(id), bpm: 120, hasTempo: true, typeName: null, ...extra };
}
const vis = (kind: BlockVisual['kind'], roles: Record<string, number>, extra: Partial<BlockVisual> = {}): BlockVisual => ({ key: kind, kind, title: 'T', roles, ...extra });

describe('dynamics', () => {
  const comp = vis('dynamics', { threshold: 0, ratio: 1, knee: 5, level: 4, mix: 11, autoMakeup: 6, gainReduction: 25 }, { mode: 'compressor', title: 'Compressor curve' });
  const base = [knob(0, -18, 'dB', -60, 20), knob(1, 4, ':1', 1, 20), knob(4, 2, 'dB', -20, 20), knob(11, 100, '%', 0, 100)];
  it('draws the curve, a 1:1 reference, the threshold, and names the values', () => {
    const p = graphPlot(comp, inputs(base, [enm(5, ['HARD', 'MED-HARD', 'MEDIUM', 'MED-SOFT', 'SOFT'], 2), enm(6, ['OFF', 'ON'], 0)]));
    expect(p.empty).toBeUndefined();
    expect(p.series).toHaveLength(2);
    expect(p.series[0]!.dash).toBe(true);
    expect(p.series[1]!.d.startsWith('M')).toBe(true);
    expect(p.vlines).toHaveLength(1);
    expect(p.gr).toEqual({ minDb: -40 });
    expect(p.aria).toMatch(/^Compressor curve: threshold −?-?18/);
    expect(p.aria).toContain('ratio 4');
    expect(p.aria).toContain('knee medium');
    expect(p.badge).toBeUndefined();
  });
  it('Auto makeup on → badge; no knee control → model-knee note', () => {
    const v = { ...comp, roles: { threshold: 0, ratio: 1, autoMakeup: 6 } };
    const p = graphPlot(v, inputs(base, [enm(6, ['OFF', 'ON'], 1)]));
    expect(p.badge).toBe('Auto makeup not drawn');
    expect(p.notes.join(' ')).toContain('Model knee, drawn medium');
    expect(p.aria).toContain('knee medium (model)');
  });
  it('a type without threshold + ratio draws no invented curve (threshold2 marker, gain reduction)', () => {
    const v = vis('dynamics', { threshold2: 27, sustain: 13, gainReduction: 25 }, { mode: 'compressor', title: 'Gain reduction' });
    const p = graphPlot(v, inputs([knob(27, -20, '', -60, 20)]));
    expect(p.empty).toBe('No static curve for this type');
    expect(p.vlines).toHaveLength(1);
    expect(p.series.some((s) => s.tone === 'main')).toBe(false);
    expect(p.gr).toBeTruthy();
  });
  it('a gate without ratio is drawn (hard gate to its range) and says so', () => {
    const v = vis('dynamics', { threshold: 0, range: 15 }, { mode: 'gate', title: 'Gate curve' });
    const p = graphPlot(v, inputs([knob(0, -40, 'dB', -100, 0), knob(15, -30, '', -80, 0)]));
    expect(p.empty).toBeUndefined();
    expect(p.notes.join(' ')).toContain('hard gate');
    expect(p.gr).toBeUndefined();
    // no knee control on a gate: drawn (and named) hard
    expect(p.aria).toContain('knee hard (model)');
  });
  it('the x tick nearest the origin is left to the y axis (no two labels meet in the corner)', () => {
    // threshold range −60..20 → window −72..26: the −60 tick sits 12 % in, so only the y axis labels it
    const p = graphPlot(comp, inputs(base));
    expect(p.yTicks.map((t) => t.label)).toContain('−60');
    expect(p.xTicks.map((t) => t.label)).not.toContain('−60');
    expect(p.xTicks.length).toBeGreaterThan(0);
    for (const t of p.xTicks) expect(t.pos / VB_W).toBeGreaterThanOrEqual(ORIGIN_TICK_GAP);
  });
  it('the curve follows the threshold (a value change changes the path and the label)', () => {
    const a = graphPlot(comp, inputs(base));
    const b = graphPlot(comp, inputs([knob(0, -30, 'dB', -60, 20), ...base.slice(1)]));
    expect(a.series[1]!.d).not.toBe(b.series[1]!.d);
    expect(a.aria).not.toBe(b.aria);
  });
});

describe('lfo', () => {
  const trem = vis('lfo', { rate: 2, tempo: 5, shape: 1, depth: 3 }, { mode: 'tremolo', title: 'Tremolo LFO' });
  const tempo = (label: string) => enm(5, ['NONE ', '1/8', '1/4', '1/2'], ['NONE ', '1/8', '1/4', '1/2'].indexOf(label));
  it('tempo 1/4 at 90 bpm → 1.5 Hz, synced in the caption, playhead over two cycles', () => {
    const p = graphPlot(trem, inputs([knob(2, 5, 'Hz', 0.2, 20), knob(3, 50, '%', 0, 100)], [tempo('1/4'), enm(1, ['SINE', 'TRIANGLE'], 1)], { bpm: 90 }));
    expect(p.caption).toMatch(/^1\.5 Hz/);
    expect(p.caption).toContain('1/4');
    expect(p.playhead?.sweepSec).toBeCloseTo(2 / 1.5, 6);
    expect(p.aria).toContain('triangle');
    expect(p.notes.join(' ')).toContain('not the device’s real LFO phase');
  });
  it('without a device tempo a synced LFO is drawn at its Rate value and says so', () => {
    const p = graphPlot(trem, inputs([knob(2, 5, 'Hz')], [tempo('1/4')], { hasTempo: false }));
    expect(p.caption).toMatch(/^5\.0 Hz/);
    expect(p.notes.join(' ')).toContain('Tempo unknown');
  });
  it('tremolo gain stays in 0..1 of the plot; depth 0 is flat at the top', () => {
    const p = graphPlot(trem, inputs([knob(2, 2, 'Hz'), knob(3, 0, '%', 0, 100)], [tempo('NONE ')]));
    for (const y of p.playhead!.ys) expect(y).toBeCloseTo(4, 6);
  });
  it('a stopped LFO is flat and has no playhead', () => {
    const v = vis('lfo', { rate: 1, run: 70 }, { mode: 'mod', title: 'LFO 1' });
    const p = graphPlot(v, inputs([knob(1, 3, 'Hz')], [enm(70, ['RUN', 'STOP'], 1)]));
    expect(p.playhead).toBeUndefined();
    expect(p.aria).toContain('stopped');
  });
  it('no shape role → drawn as a sine with a note', () => {
    const v = vis('lfo', { rate: 1 }, { mode: 'mod', title: 'Filter LFO' });
    expect(graphPlot(v, inputs([knob(1, 1, 'Hz')])).notes.join(' ')).toContain('drawn as a sine');
  });
  it('playheadAt walks the trace and wraps', () => {
    const ph = { sweepSec: 2, ys: [10, 20, 30] };
    expect(playheadAt(ph, 0)).toEqual({ x: 0, y: 10 });
    expect(playheadAt(ph, 1)).toEqual({ x: VB_W / 2, y: 20 });
    expect(playheadAt(ph, 3)!.x).toBeCloseTo(VB_W / 2, 6);
    expect(playheadAt({ sweepSec: 0, ys: [1, 2] }, 1)).toBeNull();
  });
});

describe('response', () => {
  const filt = vis('response', { freq: 1, q: 2, gain: 3, order: 7 }, { mode: 'filter', title: 'Filter response' });
  it('low-pass from the block type label', () => {
    const p = graphPlot(filt, inputs([knob(1, 1000, 'Hz', 20, 20000), knob(2, 0.707, '', 0.1, 10), knob(3, 0, 'dB')], [enm(7, ['2nd', '4th'], 0)], { typeName: 'Low-Pass' }));
    expect(p.empty).toBeUndefined();
    expect(p.caption).toContain('low-pass');
    expect(p.aria).toContain('2nd order');
  });
  it('the 4th-order note only for the types drawn squared (low/high/band-pass, notch)', () => {
    const fourth = (typeName: string) =>
      graphPlot(filt, inputs([knob(1, 1000, 'Hz', 20, 20000), knob(2, 0.707, '', 0.1, 10), knob(3, 6, 'dB', -12, 12)], [enm(7, ['2nd', '4th'], 1)], { typeName })).notes.join(' ');
    expect(fourth('Low-Pass')).toContain('4th order = the section squared');
    expect(fourth('Notch')).toContain('4th order = the section squared');
    expect(fourth('Peaking')).not.toContain('section squared');
  });
  it('an unsupported type (comb) is not drawn and says so', () => {
    const p = graphPlot(filt, inputs([knob(1, 1000, 'Hz')], [], { typeName: 'Comb 1' }));
    expect(p.empty).toBe('Response not drawn for this type');
  });
  it('wah: now / min / max curves', () => {
    const v = vis('response', { freqStart: 1, freqStop: 2, q: 3, control: 5 }, { mode: 'wah', title: 'Wah response' });
    const p = graphPlot(v, inputs([knob(1, 400), knob(2, 2000), knob(3, 4, '', 0, 10), knob(5, 5, '', 0, 10)]));
    expect(p.series).toHaveLength(3);
    expect(p.caption).toContain('400–2k');
  });
});

describe('decay, echo, adsr, cab', () => {
  it('decay: RT60 caption and pre-delay marker', () => {
    const p = graphPlot(vis('decay', { time: 1, predelay: 9 }, { title: 'Reverb decay' }), inputs([knob(1, 2.4, 's'), knob(9, 40, 'ms')]));
    expect(p.caption).toBe('RT60 2.4 s, pre 40 ms');
    expect(p.vlines).toHaveLength(1);
  });
  it('echo: mono train decaying to −60 dB; ping-pong on two rows; other routings simplified', () => {
    const v = vis('echo', { time: 8, feedback: 10, routing: 7 }, { title: 'Echo train' });
    const types = ['MONO', 'STEREO', 'PING-PONG', 'DUAL', 'REVERSE'];
    const mono = graphPlot(v, inputs([knob(8, 500, 'ms'), knob(10, 50, '')], [enm(7, types, 0)]));
    expect(mono.spikes.length).toBeGreaterThan(5);
    expect(mono.yTicks).toEqual([]);
    const pp = graphPlot(v, inputs([knob(8, 500, 'ms'), knob(10, 50, '')], [enm(7, types, 2)]));
    expect(pp.yTicks.map((t) => t.label)).toEqual(['L', 'R']);
    const rev = graphPlot(v, inputs([knob(8, 500, 'ms'), knob(10, 50, '')], [enm(7, types, 4)]));
    expect(rev.badge).toBe('Simplified');
  });
  it('echo: the caption counts what is drawn, down to the stated −60 dB floor', () => {
    const v = vis('echo', { time: 8, feedback: 10, routing: 7 }, { title: 'Echo train' });
    const types = ['MONO', 'STEREO', 'PING-PONG', 'DUAL'];
    // 40 %: 1, 0.4, 0.16 … 0.4^7 (−55.7 dB) are drawn; 0.4^8 (−63.7 dB) is past the floor → 8 repeats
    const mono = graphPlot(v, inputs([knob(8, 500, 'ms'), knob(10, 40, '')], [enm(7, types, 0)]));
    expect(mono.spikes).toHaveLength(8);
    expect(mono.caption).toBe('500 ms, 8 repeats to −60 dB');
    expect(mono.aria).toContain('8 repeats to −60 dB');
    // ping-pong: one line bouncing — every drawn tap counts
    const pp = graphPlot(v, inputs([knob(8, 500, 'ms'), knob(10, 40, '')], [enm(7, types, 2)]));
    expect(pp.caption).toBe(`500 ms, ${pp.spikes.length} repeats to −60 dB`);
    // stereo: two identical lines — the left line's repeats
    const st = graphPlot(v, inputs([knob(8, 500, 'ms'), knob(10, 40, '')], [enm(7, types, 1)]));
    expect(st.caption).toBe(`500 ms, ${st.spikes.length / 2} repeats to −60 dB`);
  });
  it('echo: feedback at or above 100 % never reaches −60 dB, so the caption does not claim it', () => {
    const v = vis('echo', { time: 8, feedback: 10, routing: 7 }, { title: 'Echo train' });
    const p = graphPlot(v, inputs([knob(8, 500, 'ms'), knob(10, 100, '')], [enm(7, ['MONO'], 0)]));
    expect(p.caption).toMatch(/^500 ms, \d+\+ repeats$/);
    expect(p.caption).not.toContain('−60 dB');
    expect(p.aria).not.toContain('to −60 dB');
  });
  it('echo: a tempo division without a device tempo is drawn at the Time value and says so', () => {
    const v = vis('echo', { time: 8, tempo: 15 }, { title: 'Echo train' });
    const p = graphPlot(v, inputs([knob(8, 300, 'ms')], [enm(15, ['NONE ', '1/4'], 1)], { hasTempo: false }));
    expect(p.caption).toMatch(/^300 ms/);
    expect(p.notes.join(' ')).toContain('Tempo unknown');
    const none = graphPlot(v, inputs([knob(8, 300, 'ms')], [enm(15, ['NONE ', '1/4'], 0)], { hasTempo: false }));
    expect(none.notes.join(' ')).not.toContain('Tempo unknown');
  });
  it('echo: tempo-synced time when a division is set and the tempo is known', () => {
    const v = vis('echo', { time: 8, tempo: 15 }, { title: 'Echo train' });
    const p = graphPlot(v, inputs([knob(8, 500, 'ms')], [enm(15, ['NONE ', '1/4'], 1)], { bpm: 120 }));
    expect(p.caption).toMatch(/^1\/4 = 500 ms/);
  });
  it('adsr: an envelope with a sustain line', () => {
    const v = vis('adsr', { attack: 14, decay: 15, sustainTime: 16, release: 18, sustainLevel: 17, curve: 128 }, { title: 'ADSR 1' });
    const p = graphPlot(v, inputs([knob(14, 100), knob(15, 200), knob(16, 300), knob(18, 400), knob(17, 50, '%', 0, 100)], [enm(128, ['EXPONENTIAL', 'LINEAR'], 1)]));
    expect(p.series).toHaveLength(1);
    expect(p.hlines[0]!.y).toBeGreaterThan(0);
    expect(p.hlines[0]!.y).toBeLessThan(VB_H);
    expect(p.caption).toContain('linear');
  });
  it('cab alignment: the two served IR traces draw as bipolar waveforms over 128 samples', () => {
    const cab = vis('cabAlign', {}, { title: 'Cab Align' });
    // small synthetic heads with a two-sample lead-in (the shape the device sends)
    const s1 = Array.from({ length: 128 }, (_, i) => (i < 2 ? 0 : Math.sin((i - 2) / 6) * (1 - i / 140)));
    const s2 = Array.from({ length: 128 }, (_, i) => (i < 2 ? 0 : Math.cos((i - 2) / 9) * 0.7));
    const p = graphPlot(cab, inputs([], [], { curve: (slot) => (slot === 0 ? s1 : slot === 1 ? s2 : null), zoom: 0 }));
    expect(p.empty).toBeUndefined();
    expect(p.series).toHaveLength(2);
    expect(p.series.map((s) => [s.tone, s.label])).toEqual([
      ['main', 'SLOT 1'],
      ['alt', 'SLOT 2']
    ]);
    for (const s of p.series) {
      // one polyline of 128 points: 127 segments
      expect(s.d.match(/L/g)!.length).toBe(127);
      expect(s.d.startsWith('M0.00,')).toBe(true);
    }
    // symmetric about the centre line, with a shared fitted ceiling (the axis, not the data, is mirrored)
    const ys = (d: string) => d.slice(1).split('L').map((pt) => Number(pt.split(',')[1]));
    const all = [...ys(p.series[0]!.d), ...ys(p.series[1]!.d)];
    for (const y of all) {
      expect(y).toBeGreaterThanOrEqual(6);
      expect(y).toBeLessThanOrEqual(VB_H - 6);
    }
    expect(p.hlines[0]).toEqual({ y: VB_H / 2, tone: 'ref' });
    expect(p.yTicks.map((t) => [t.pos, t.label])).toEqual([
      [6, '+1'],
      [VB_H / 2, '0'],
      [VB_H - 6, '−1']
    ]);
    // the lead-in is on the baseline
    expect(ys(p.series[0]!.d)[0]).toBeCloseTo(VB_H / 2, 6);
    expect(ys(p.series[0]!.d)[1]).toBeCloseTo(VB_H / 2, 6);
    // two different traces, not one drawn twice
    expect(p.series[0]!.d).not.toBe(p.series[1]!.d);
    expect(p.caption).toContain('SLOT 1');
    expect(p.caption).toContain('SLOT 2');
    expect(p.caption).toContain('2.67 ms view');
    expect(p.aria).toContain('slot 1 and slot 2');
    expect(p.spikes).toEqual([]);
    expect(p.vlines).toEqual([]);
  });
  it('cab alignment: a missing slot draws one trace and says so; all-zero traces are no trace', () => {
    const cab = vis('cabAlign', {}, { title: 'Cab Align' });
    const only1 = Array.from({ length: 128 }, (_, i) => (i < 2 ? 0 : 0.5 * Math.sin(i / 4)));
    const p = graphPlot(cab, inputs([], [], { curve: (slot) => (slot === 0 ? only1 : null), zoom: 1 }));
    expect(p.series).toHaveLength(1);
    expect(p.series[0]!.label).toBe('SLOT 1');
    expect(p.caption).toContain('10.7 ms view');
    expect(p.notes.join(' ')).toContain('Slot 2 has no trace');
    const zeros = new Array(128).fill(0);
    const none = graphPlot(cab, inputs([], [], { curve: (slot) => (slot === 1 ? zeros : null) }));
    expect(none.empty).toBe('No IR trace');
    expect(none.series).toEqual([]);
    const noTelemetry = graphPlot(cab, inputs([]));
    expect(noTelemetry.empty).toBe('No IR trace');
    expect(noTelemetry.aria).toContain('no IR trace');
  });
  it('the trace signature re-fetches on a cab-slot change (the surface effect keys off it)', () => {
    const slots = [{ label: 'FACTORY 1 4x12 Green' }, { label: 'FACTORY 1 2x12 Blue' }];
    const base = cabTraceSignature({ owner: 118, zoom: 0, slots });
    expect(cabTraceSignature({ owner: 118, zoom: 0, slots: [...slots] })).toBe(base);
    // another IR in slot 1, another zoom view, another cab: each is a new load
    expect(cabTraceSignature({ owner: 118, zoom: 0, slots: [{ label: 'FACTORY 1 4x12 UK' }, slots[1]!] })).not.toBe(base);
    expect(cabTraceSignature({ owner: 118, zoom: 1, slots })).not.toBe(base);
    expect(cabTraceSignature({ owner: 119, zoom: 0, slots })).not.toBe(base);
  });
  it('DynaCab: the cab silhouette with the mic at the served position and distance', () => {
    const v = vis('dynaCab', { position: 1, distance: 2, cabType: 3, mic: 4 }, { title: 'DynaCab mic' });
    const p = graphPlot(v, inputs([knob(1, 0.2, '', 0, 1), knob(2, 0.4, '', 0, 1)], [enm(3, ['4x12 UK', '2x12'], 0), enm(4, ['Condenser 57', 'Ribbon'], 0)]));
    expect(p.empty).toBeUndefined();
    // cab body (filled), two speakers, the grille line, the mic head (filled) and its stand
    expect(p.series).toHaveLength(6);
    expect(p.series[0]!.area).toBeTruthy();
    expect(p.series[4]!.tone).toBe('main');
    expect(p.caption).toContain('4x12 UK');
    expect(p.caption).toContain('Condenser 57');
    expect(p.caption).toContain('position 0.2');
    expect(p.caption).toContain('distance 0.4');
    expect(p.aria).toContain('position 0.2');
    // the mic moves with the values
    const far = graphPlot(v, inputs([knob(1, 0.9, '', 0, 1), knob(2, 0.9, '', 0, 1)], [enm(3, ['4x12 UK', '2x12'], 0), enm(4, ['Condenser 57', 'Ribbon'], 0)]));
    expect(far.series[4]!.d).not.toBe(p.series[4]!.d);
    expect(far.hlines[0]!.y).not.toBe(p.hlines[0]!.y);
  });
  it('DynaCab: one served control still draws the mic and says what is missing', () => {
    const v = vis('dynaCab', { position: 1, distance: 2 }, { title: 'DynaCab mic' });
    const p = graphPlot(v, inputs([knob(1, 0.2, '', 0, 1)]));
    expect(p.empty).toBeUndefined();
    expect(p.notes.join(' ')).toContain('not served');
  });
  it('missing required values give an empty plot, never a throw', () => {
    for (const kind of ['dynamics', 'lfo', 'response', 'decay', 'echo', 'adsr', 'cabAlign', 'dynaCab'] as const) {
      const p = graphPlot(vis(kind, {}), inputs([]));
      expect(typeof p.aria).toBe('string');
    }
  });
});

describe('speaker impedance', () => {
  const speaker = vis('response', { lowFreq: 1, lowReso: 2, lowQ: 3, highFreq: 4, highReso: 5, highSlope: 6 }, {
    key: 'speaker',
    title: 'Speaker impedance',
    mode: 'impedance'
  });
  const imp = (vals: { lf?: number; reso?: number; q?: number; hf?: number | null; hfReso?: number; slope?: number } = {}) => {
    const params = [knob(1, vals.lf ?? 100, 'Hz', 40, 400), knob(2, vals.reso ?? 5, '', 0, 10), knob(3, vals.q ?? 2, '', 0.1, 10), knob(5, vals.hfReso ?? 5, '', 0, 10), knob(6, vals.slope ?? 4, '', 1, 10)];
    if (vals.hf !== null) params.push(knob(4, vals.hf ?? 2000, 'Hz', 400, 4000));
    return inputs(params);
  };
  /** The drawn line's points (the main series is the only path here). */
  const points = (d: string) => [...d.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]) }));
  const curve = (p: ReturnType<typeof graphPlot>) => points(p.series.find((s) => s.tone === 'main')!.d);

  it('draws one normalised 20 Hz-20 kHz curve with both corners, the values and the honesty note', () => {
    const p = graphPlot(speaker, imp({ lf: 100, reso: 6, q: 2, hf: 2000, hfReso: 4, slope: 4 }));
    expect(p.empty).toBeUndefined();
    expect(p.series).toHaveLength(1);
    expect(p.series[0]!.area).toBeTruthy();
    expect(p.xTicks.map((t) => t.label).join(',')).toContain('10k');
    expect(p.vlines.length).toBe(2); // the LF resonance and the HF corner, both faint guides
    expect(p.vlines.map((l) => l.tone).join(',')).toBe('faint,faint');
    expect(p.caption).toContain('LF 100 Hz');
    expect(p.caption).toContain('HF 2k Hz');
    expect(p.caption).toContain('Illustrative RLC model; not the device');
    expect(p.notes[0]).toBe(IMPEDANCE_NOTE);
    expect(p.aria).toContain('Speaker impedance');
    expect(p.aria).toContain('not the device');
  });

  it('the LF peak follows the frequency and the resonance amount', () => {
    const peak = (p: ReturnType<typeof graphPlot>) => curve(p).reduce((a, b) => (b.y < a.y ? b : a));
    const low = peak(graphPlot(speaker, imp({ lf: 60 })));
    const high = peak(graphPlot(speaker, imp({ lf: 200 })));
    expect(low.x).toBeLessThan(high.x);
    const soft = peak(graphPlot(speaker, imp({ lf: 100, reso: 1 })));
    const loud = peak(graphPlot(speaker, imp({ lf: 100, reso: 9 })));
    expect(loud.y).toBeLessThan(soft.y); // higher = smaller y
  });

  it('the HF rolloff follows the corner frequency and the slope', () => {
    /** Where the curve has fallen ~6 dB below the band middle (a lower x = an earlier rolloff). */
    const crossing = (p: ReturnType<typeof graphPlot>) => {
      const pts = curve(p);
      const mid = VB_W / 2; // ignore the LF roll-in on the left half
      return pts.find((q) => q.x > mid && q.y > 60)?.x ?? Infinity;
    };
    expect(crossing(graphPlot(speaker, imp({ hf: 3000 })))).toBeGreaterThan(crossing(graphPlot(speaker, imp({ hf: 800 }))));
    expect(crossing(graphPlot(speaker, imp({ hf: 800, slope: 2 })))).toBeGreaterThan(crossing(graphPlot(speaker, imp({ hf: 800, slope: 9 }))));
  });

  it('stays inside the frame across the device extremes (no throw, finite points)', () => {
    for (const vals of [
      { lf: 40, reso: 0, q: 0.1, hf: 400, slope: 1 },
      { lf: 400, reso: 10, q: 10, hf: 4000, slope: 10 },
      { lf: 40, reso: 10, q: 10, hf: 400, slope: 10 },
      { lf: 400, reso: 10, q: 0.1, hf: 4000, slope: 1 }
    ]) {
      const p = graphPlot(speaker, imp(vals));
      expect(p.empty).toBeUndefined();
      for (const q of curve(p)) {
        expect(Number.isFinite(q.x)).toBe(true);
        expect(q.y).toBeGreaterThanOrEqual(0);
        expect(q.y).toBeLessThanOrEqual(VB_H);
      }
    }
  });

  it('caps the TOTAL LF peak with headroom (Q10 keeps a mound, never a frame flat top)', () => {
    const peakDb = (p: ReturnType<typeof graphPlot>) => Math.max(...curve(p).map((q) => 24 - (q.y * 48) / VB_H));
    const peakY = (p: ReturnType<typeof graphPlot>) => Math.min(...curve(p).map((q) => q.y));
    const hard = graphPlot(speaker, imp({ reso: 10, q: 10 }));
    const hardPeak = peakDb(hard);
    // bump 10 dB + 20·log10(10) = 30 dB would be off the frame; the cap holds it near 12 dB
    expect(hardPeak).toBeLessThan(IMPEDANCE_LF_PEAK_MAX_DB + 0.6);
    expect(hardPeak).toBeGreaterThan(9);
    expect(peakY(hard)).toBeGreaterThan(0); // headroom: not at the +24 dB frame top
    expect(peakDb(graphPlot(speaker, imp({ reso: 2, q: 1 })))).toBeLessThan(hardPeak);
  });

  it('names the selected speaker model like the editor does (and is unchanged without it)', () => {
    const withModel = vis('response', { ...speaker.roles, model: 7 }, { key: 'speaker', title: 'Speaker impedance', mode: 'impedance' });
    const params = [knob(1, 100, 'Hz', 40, 400), knob(2, 5, '', 0, 10)];
    const p = graphPlot(withModel, inputs(params, [enm(7, ['4x12 Greenback', '1x12 Tweed'], 1)]));
    const bare = graphPlot(speaker, inputs(params));
    expect(p.caption.startsWith('1x12 Tweed')).toBe(true);
    expect(p.caption).toBe(`1x12 Tweed, ${bare.caption}`);
    expect(bare.caption.startsWith('LF 100 Hz')).toBe(true);
    expect(bare.caption).not.toContain('Tweed');
  });

  it('a missing required value gives an explicit empty state', () => {
    for (const params of [[knob(2, 5, '', 0, 10)], [knob(1, 100, 'Hz', 40, 400)]]) {
      const p = graphPlot(speaker, inputs(params));
      expect(p.empty).toBe('No speaker values');
      expect(p.aria).toContain('no speaker values');
    }
  });

  it('without the HF roles it draws the LF resonance and says what is missing', () => {
    const p = graphPlot(speaker, imp({ hf: null }));
    expect(p.empty).toBeUndefined();
    expect(p.vlines).toHaveLength(1);
    expect(p.notes.join(' ')).toContain('HF rolloff roles are not served');
    expect(p.caption).not.toContain('HF');
  });
});

describe('gain reduction', () => {
  it('reads the gain-reduction monitor (dB, inverted level)', () => {
    const m = (db: number | null, norm: number) => ({ effectId: 1, family: 'COMP', paramName: 'X', role: 'gainReduction', db, norm });
    expect(gainReductionDb([m(-6, 0.85)], -40)).toBe(6);
    expect(gainReductionDb([m(null, 0.75)], -40)).toBe(10);
    expect(gainReductionDb([{ ...m(-6, 1), role: 'level' }], -40)).toBeNull();
  });
  it('peak hold: holds, then falls, and follows a higher reading at once', () => {
    let p = grPeak(null, 0, 10);
    p = grPeak(p, 100, 4);
    expect(grPeakShown(p, 100)).toBe(10);
    expect(grPeakShown(p, GR_PEAK_HOLD_MS + 500)!).toBeLessThan(10);
    p = grPeak(p, 200, 12);
    expect(grPeakShown(p, 200)).toBe(12);
    expect(grPeak(p, 300, null)).toBeNull();
  });
  it('the bar scale is the served monitor range, else the labelled fallback', () => {
    const m = (minDb?: number) => ({ effectId: 1, family: 'COMP', paramName: 'X', role: 'gainReduction', db: -6, norm: 0.85, ...(minDb !== undefined ? { minDb } : {}) });
    expect(grScaleMinDb([m(-30)], GR_FALLBACK_MIN_DB.compressor)).toBe(-30);
    expect(grScaleMinDb([m()], GR_FALLBACK_MIN_DB.compressor)).toBe(-40);
    expect(grScaleMinDb([m(0)], GR_FALLBACK_MIN_DB.gate)).toBe(-60);
    expect(grScaleMinDb([], GR_FALLBACK_MIN_DB.gate)).toBe(-60);
  });
});
