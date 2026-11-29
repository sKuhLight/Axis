import { describe, it, expect } from 'vitest';
import { controlVisible, hiddenLayoutControls } from './visibility';
import type { DeviceLayout, LayoutControl } from '../types';

const ctl = (paramId: number | null, visibleIf?: LayoutControl['visibleIf']): LayoutControl => ({
  label: '',
  paramName: `P${paramId}`,
  paramId,
  widget: 'knob',
  rawWidget: 'knob',
  ...(visibleIf ? { visibleIf } : {})
});

const values = (v: Record<number, { value: number; label?: string }>) => (id: number) => v[id];

describe('controlVisible (M4b, F-03)', () => {
  it('no condition, or one Axis cannot evaluate, is visible', () => {
    expect(controlVisible(ctl(1), values({}))).toBe(true);
    expect(controlVisible(ctl(1, { paramId: 99, anyValue: [0] }), values({ 1: { value: 0 } }))).toBe(true); // unknown id
    expect(controlVisible(ctl(1, { paramId: 1 }), values({ 1: { value: 0 } }))).toBe(true); // empty condition
  });

  it('anyValue compares the live ordinal', () => {
    const c = ctl(1, { paramId: 40, anyValue: [0] });
    expect(controlVisible(c, values({ 40: { value: 0 } }))).toBe(true);
    expect(controlVisible(c, values({ 40: { value: 1 } }))).toBe(false);
    expect(controlVisible(c, values({ 40: { value: 2 } }))).toBe(false);
  });

  it('pattern matches the enum label (case-insensitive), else the value text', () => {
    expect(controlVisible(ctl(1, { paramId: 9, pattern: '^tube' }), values({ 9: { value: 1, label: 'Tube' } }))).toBe(true);
    expect(controlVisible(ctl(1, { paramId: 9, pattern: '^tube' }), values({ 9: { value: 1, label: 'Solid State' } }))).toBe(false);
    expect(controlVisible(ctl(1, { paramId: 1, pattern: '^4$' }), values({ 1: { value: 4 } }))).toBe(true);
  });
});

describe('hiddenLayoutControls (M4b, F-03)', () => {
  const zoom0 = ctl(null, { paramId: 40, anyValue: [0] });
  const zoom1 = ctl(null, { paramId: 40, anyValue: [1] });
  const plain = ctl(1);
  const lay: DeviceLayout = {
    family: 'CABINET',
    pages: [
      { name: 'Align', rows: [{ controls: [zoom0, plain, zoom1] }] },
      { name: 'Other', rows: [{ controls: [ctl(2, { paramId: 40, anyValue: [1] })] }] }
    ]
  };

  it('is per control (the two cab slots share a key) and reports a stable index signature', () => {
    const at0 = hiddenLayoutControls(lay, values({ 40: { value: 0 } }));
    // Zoom 0 hides the [1] slot and the Other page's [1] control, never the [0] slot
    expect([...at0.hidden]).toEqual([zoom1, lay.pages![1]!.rows![0]!.controls![0]!]);
    expect(at0.suffix).toBe('|hide:2,3');
    const at1 = hiddenLayoutControls(lay, values({ 40: { value: 1 } }));
    expect([...at1.hidden]).toEqual([zoom0]);
    expect(at1.suffix).toBe('|hide:0');
    // neither condition matches: both slots are hidden
    expect(hiddenLayoutControls(lay, values({ 40: { value: 2 } })).suffix).toBe('|hide:0,2,3');
    // nothing hidden: no suffix (the board keeps its fingerprint)
    expect(hiddenLayoutControls(lay, values({ 40: { value: 0 }, 1: { value: 0 } })).hidden.has(plain)).toBe(false);
    expect(hiddenLayoutControls(null, values({})).suffix).toBe('');
  });
});
