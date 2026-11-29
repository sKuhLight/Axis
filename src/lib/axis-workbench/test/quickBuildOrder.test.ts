import { describe, expect, it } from 'vitest';
import { quickBuildOrder, quickBuildSortKey, type QuickBuildModel, type QuickBuildRosterRow } from '../quickBuild/order';

// The gen-3 roster's Quick Build labels/groups (codec EDITOR_BLOCK_LABELS). The order module gets these
// rows from the API; the test keeps its own copy so it also pins the join table's expected labels.
const ROSTER: QuickBuildRosterRow[] = [
  ['input', 'Input', 'in'], ['output', 'Output', 'out'], ['return', 'Return', 'loop'], ['send', 'Send', 'loop'],
  ['amp', 'Amp'], ['cab', 'Cab'], ['chorus', 'Chorus'], ['comp', 'Compressor'], ['delay', 'Delay'],
  ['drive', 'Drive'], ['enhancer', 'Enhancer'], ['filter', 'Filter'], ['flanger', 'Flanger'],
  ['formant', 'Formant'], ['gate', 'Gate Expander'], ['geq', 'Graphic EQ'], ['looper', 'Looper'],
  ['megatap', 'Megatap Delay'], ['mixer', 'Mixer'], ['multicomp', 'Multiband Comp'],
  ['multiplexer', 'Multiplexer'], ['multitap', 'Multitap Delay'], ['peq', 'Parametric EQ'],
  ['phaser', 'Phaser'], ['pitch', 'Pitch'], ['plex', 'Plex Delay'], ['resonator', 'Resonator'],
  ['reverb', 'Reverb'], ['ringmod', 'Ring Modulator'], ['rotary', 'Rotary'], ['synth', 'Synth'],
  ['tentap', 'Ten-Tap Delay'], ['tremolo', 'Tremolo/Panner'], ['volume', 'Volume/Pan'], ['wah', 'Wah']
].map(([slug, label, group], index) => ({
  slug: slug!,
  name: label!,
  page: 37 + index,
  label,
  group: (group ?? 'block') as QuickBuildRosterRow['group']
}));

/** The FM9's own limits (2 amps/cabs/choruses/comps/reverbs/wahs, one loop block, 4 of the rest). */
const FM9: QuickBuildModel = {
  inputs: 4, // 3 analog + USB
  outputs: 3,
  instances: {
    amp: 2, cab: 2, chorus: 2, comp: 2, reverb: 2, wah: 2,
    delay: 4, drive: 4, filter: 4, mixer: 4, tremolo: 4, volume: 4,
    send: 1, return: 1
  }
};

const expand = (label: string, count: number): string[] =>
  count > 1 ? Array.from({ length: count }, (_, i) => `${label} ${i + 1}`) : [label];

// The verified FM9-Edit Quick Build order. The planner's short forms are expanded to the editor labels
// (M-Comp = Multiband Comp, M-Plex = Multiplexer, MultDly = Multitap Delay, PanTrm = Tremolo/Panner,
// RngMod = Ring Modulator); Crossover and MIDI are non-roster fixed blocks and are not placeable here.
const FM9_EXPECTED: string[] = [
  'Input 1', 'Input 2', 'Input 3', 'Input USB',
  'Output 1', 'Output 2', 'Output 3',
  ...expand('Amp', 2), ...expand('Cab', 2), ...expand('Chorus', 2), ...expand('Compressor', 2),
  ...expand('Delay', 4), ...expand('Drive', 4), 'Enhancer',
  'Return', 'Send',
  ...expand('Filter', 4), 'Flanger', 'Formant', 'Gate Expander', 'Graphic EQ', 'Looper', 'Megatap Delay',
  ...expand('Mixer', 4), 'Multiband Comp', 'Multiplexer', 'Multitap Delay', 'Parametric EQ', 'Phaser',
  'Pitch', 'Plex Delay', 'Resonator', ...expand('Reverb', 2), 'Ring Modulator', 'Rotary', 'Synth',
  'Ten-Tap Delay', ...expand('Tremolo/Panner', 4), ...expand('Volume/Pan', 4), ...expand('Wah', 2)
];

describe('Quick Build order (M8a)', () => {
  it('reproduces the verified FM9-Edit order exactly', () => {
    expect(quickBuildOrder(ROSTER, FM9).map((card) => card.name)).toEqual(FM9_EXPECTED);
  });

  it('pins inputs and outputs first, with the USB input always last', () => {
    const cards = quickBuildOrder(ROSTER, FM9);
    expect(cards.slice(0, 4).map((card) => card.name)).toEqual(['Input 1', 'Input 2', 'Input 3', 'Input USB']);
    expect(cards.slice(4, 7).map((card) => card.name)).toEqual(['Output 1', 'Output 2', 'Output 3']);
    expect(cards[0]).toMatchObject({ slug: 'input', group: 'in', instance: 1 });
    expect(cards[3]).toMatchObject({ slug: 'input', group: 'in', instance: 4 });
  });

  it('keeps the FX loop pair together between Enhancer and Filter, Return before Send', () => {
    const names = quickBuildOrder(ROSTER, FM9).map((card) => card.name);
    const at = names.indexOf('Enhancer');
    expect(names.slice(at + 1, at + 3)).toEqual(['Return', 'Send']);
    expect(names[at + 3]).toBe('Filter 1');
  });

  it('expands instances in id order and leaves single-instance blocks unnumbered', () => {
    const cards = quickBuildOrder(ROSTER, FM9);
    const amps = cards.filter((card) => card.slug === 'amp').map((card) => card.instance);
    expect(amps).toEqual([1, 2]);
    expect(cards.find((card) => card.slug === 'mixer' && card.instance === 3)?.name).toBe('Mixer 3');
    expect(cards.find((card) => card.slug === 'looper')?.name).toBe('Looper');
    expect(cards.find((card) => card.slug === 'send')?.name).toBe('Send');
  });

  it('only includes roster ∩ placeable and honours a per-model instance cap', () => {
    const names = quickBuildOrder(ROSTER, { ...FM9, instances: { ...FM9.instances, amp: 1 } }, (slug) => slug !== 'looper').map((card) => card.name);
    expect(names).not.toContain('Looper');
    expect(names).not.toContain('Amp 2');
    expect(names).toContain('Amp');
  });

  it('sorts the roster fallback label by its own key (labelSource: roster)', () => {
    const fallback = ROSTER.map((row) => (row.slug === 'multitap' ? { ...row, sortKey: quickBuildSortKey(row.label!) } : row));
    const names = quickBuildOrder(fallback, FM9).map((card) => card.name);
    expect(names.indexOf('Multitap Delay')).toBeGreaterThan(names.indexOf('Multiplexer'));
    expect(names.indexOf('Multitap Delay')).toBeLessThan(names.indexOf('Parametric EQ'));
  });

  it('builds the other models from their own input/output counts', () => {
    expect(quickBuildOrder(ROSTER, { inputs: 5, outputs: 4, instances: { amp: 2, cab: 2 } }).slice(0, 9).map((card) => card.name)).toEqual([
      'Input 1', 'Input 2', 'Input 3', 'Input 4', 'Input USB', 'Output 1', 'Output 2', 'Output 3', 'Output 4'
    ]);
    expect(quickBuildOrder(ROSTER, { inputs: 3, outputs: 2, instances: {} }).slice(0, 5).map((card) => card.name)).toEqual([
      'Input 1', 'Input 2', 'Input USB', 'Output 1', 'Output 2'
    ]);
    // the FX block sequence is model-independent (labels come from the roster; only instances differ)
    const fx = (model: QuickBuildModel) =>
      [...new Set(quickBuildOrder(ROSTER, model).map((card) => card.label).filter((label) => !['Input', 'Output'].includes(label)))];
    expect(fx({ inputs: 3, outputs: 2, instances: {} })).toEqual(fx(FM9));
  });

  it('never expands a slug the caller did not cap (an omitted map entry is one card, not four)', () => {
    // simulate a codec row whose family maximum is 4 (blockInstances' default) with an empty model map
    const rows = ROSTER.map((row) => (row.slug === 'amp' ? { ...row, instances: 4 } : row));
    const amps = quickBuildOrder(rows, { inputs: 1, outputs: 1, instances: {} }).filter((card) => card.slug === 'amp');
    expect(amps.map((card) => card.name)).toEqual(['Amp']);
  });

  it('derives a locale-independent sort key', () => {
    expect(quickBuildSortKey('M-Comp / PanTrm!')).toBe('mcomppantrm');
    expect(quickBuildSortKey('Tremolo/Panner')).toBe('tremolopanner');
  });

  it('agrees with the codec normaliser on every fixture label', () => {
    // The codec exposes the same rule as rosterSortKey (lowercase + [^a-z0-9] strip). The codec suite pins
    // these same expected strings, so a drift in either normaliser fails one of the two repos.
    const expected: Array<[string, string]> = [
      ['Tremolo/Panner', 'tremolopanner'],
      ['Ten-Tap Delay', 'tentapdelay'],
      ['Ring Modulator', 'ringmodulator'],
      ['Volume/Pan', 'volumepan'],
      ['Multiband Comp', 'multibandcomp'],
      ['Parametric EQ', 'parametriceq'],
      ['Gate Expander', 'gateexpander'],
      ['Input USB', 'inputusb']
    ];
    for (const [label, key] of expected) expect(quickBuildSortKey(label)).toBe(key);
    for (const row of ROSTER) expect(quickBuildSortKey(row.label!)).toMatch(/^[a-z0-9]+$/);
  });
});
