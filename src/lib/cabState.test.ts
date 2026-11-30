import { describe, expect, it } from 'vitest';
import { cabSlotLabel, cabSlotsOf, cabSummaryOf, normalizeCabState } from './cabState';
import type { CabState } from './types';

// A failed / partial GET /preset/blocks/:eid/cab must degrade (no summary, Empty slots), never throw — the
// crash this guards (cs?.slots.length on a state without slots) froze the whole Block Editor panel. It must
// also never turn a partial slot into a write: only slots whose five ids are finite integers survive.
describe('normalizeCabState / cab summary (partial cab reads)', () => {
  it('a state without slots / bankOptions / mode normalises to safe empty values', () => {
    const cs = normalizeCabState({ error: 'unknown block' })!;
    expect(cs).not.toBeNull();
    expect(cs.slots).toEqual([]);
    expect(cs.bankOptions).toEqual([]);
    expect(cs.dynaOptions).toEqual([]);
    expect(cs.mode).toEqual({ value: 0, label: '' });
    expect(() => cabSummaryOf(cs)).not.toThrow();
    expect(cabSummaryOf(cs)).toBeNull();
    expect(cabSlotsOf(cs).map((s) => s.label)).toEqual(['Empty', 'Empty']);
  });

  it('null (a rejected read) and garbage normalise to null / Empty without throwing', () => {
    for (const raw of [null, undefined, 0, 'x', [], 42]) {
      expect(normalizeCabState(raw)).toBeNull();
      expect(cabSummaryOf(null)).toBeNull();
      expect(cabSlotsOf(null).map((s) => s.label)).toEqual(['Empty', 'Empty']);
    }
  });

  it('modeParam stays null when missing or malformed; 0 is a real id and is kept', () => {
    expect(normalizeCabState({ slots: [] })!.modeParam).toBeNull();
    expect(normalizeCabState({ modeParam: undefined })!.modeParam).toBeNull();
    expect(normalizeCabState({ modeParam: Number.NaN })!.modeParam).toBeNull();
    expect(normalizeCabState({ modeParam: -1 })!.modeParam).toBeNull();
    expect(normalizeCabState({ modeParam: 2.5 })!.modeParam).toBeNull();
    expect(normalizeCabState({ modeParam: 0 })!.modeParam).toBe(0);
    expect(normalizeCabState({ modeParam: 7 })!.modeParam).toBe(7);
  });

  it('drops a slot that is missing any id (a partial slot can never write parameter 0)', () => {
    const base = { slot: 1, bankParam: 101, irParam: 111, dynaParam: 121, irIndex: 0 };
    const cs = normalizeCabState({
      slots: [
        base,
        { ...base, slot: 2, bankParam: undefined },
        { ...base, slot: 2, irParam: Number.NaN },
        { ...base, slot: 2, dynaParam: -1 },
        { ...base, slot: 2, irIndex: 1.5 },
        { ...base, slot: '2' }
      ]
    })!;
    expect(cs.slots).toHaveLength(1);
    expect(cs.slots[0]).toMatchObject({ slot: 1, bankParam: 101, irParam: 111, dynaParam: 121, irIndex: 0 });
  });

  it('a served slot without bank / dyna / irName labels without throwing', () => {
    const cs = normalizeCabState({
      mode: { value: 0, label: 'Legacy' },
      slots: [{ slot: 1, bankParam: 101, irParam: 111, dynaParam: 121, irIndex: 0, irName: '4x12' }],
      bankOptions: ['FACTORY 1'],
      dynaOptions: []
    }) as CabState;
    expect(cabSummaryOf(cs)).toBe('4x12');
    expect(cabSlotsOf(cs)).toEqual([
      { slot: 1, label: '4x12', name: '4x12' },
      { slot: 2, label: 'Empty', name: 'Empty' }
    ]);
    expect(cabSlotLabel(cs.slots[0]!, true)).toBe('');
    expect(cabSlotLabel(cs.slots[0]!, false)).toBe('4x12');
  });

  it('a served two-slot state names both slots from the mode', () => {
    const cs = normalizeCabState({
      mode: { value: 0, label: 'Legacy' },
      slots: [
        { slot: 1, bankParam: 101, irParam: 111, dynaParam: 121, bank: { value: 0, label: 'FACTORY 1' }, irIndex: 0, irName: '4x12 Green', dyna: { value: 0, label: '' } },
        { slot: 2, bankParam: 102, irParam: 112, dynaParam: 122, bank: { value: 1, label: 'FACTORY 2' }, irIndex: 1, irName: '2x12 Blue', dyna: { value: 0, label: '' } }
      ],
      bankOptions: ['FACTORY 1', 'FACTORY 2']
    }) as CabState;
    expect(cabSummaryOf(cs)).toBe('Slot 1: FACTORY 1 4x12 Green   Slot 2: FACTORY 2 2x12 Blue');
    expect(cabSlotsOf(cs).map((s) => s.label)).toEqual(['FACTORY 1 4x12 Green', 'FACTORY 2 2x12 Blue']);
  });

  // The compact chip separates the bank caption from the IR name (no string parsing of `label`).
  it('legacy: the bank is the caption, the IR name the line under it', () => {
    const cs = normalizeCabState({
      mode: { value: 0, label: 'Legacy' },
      slots: [
        { slot: 1, bankParam: 101, irParam: 111, dynaParam: 121, bank: { value: 0, label: 'FACTORY 1' }, irIndex: 4, irName: '4x12 Green' },
        { slot: 2, bankParam: 102, irParam: 112, dynaParam: 122, bank: { value: 1, label: 'USER 2' }, irIndex: 7, irName: '2x12 Blue' }
      ]
    }) as CabState;
    expect(cabSlotsOf(cs)).toEqual([
      { slot: 1, label: 'FACTORY 1 4x12 Green', bank: 'FACTORY 1', name: '4x12 Green' },
      { slot: 2, label: 'USER 2 2x12 Blue', bank: 'USER 2', name: '2x12 Blue' }
    ]);
  });

  it('legacy without an IR name: the slot is numbered like the picker (#N), no caption without a bank', () => {
    const cs = normalizeCabState({
      mode: { value: 0, label: 'Legacy' },
      slots: [
        { slot: 1, bankParam: 101, irParam: 111, dynaParam: 121, bank: { value: 0, label: 'FACTORY 1' }, irIndex: 4, irName: '' },
        { slot: 2, bankParam: 102, irParam: 112, dynaParam: 122, bank: { value: 0, label: '' }, irIndex: 0, irName: '' }
      ]
    }) as CabState;
    // slot 1's label never carried the number: keep it exactly as before
    expect(cabSlotsOf(cs)).toEqual([
      { slot: 1, label: 'FACTORY 1', bank: 'FACTORY 1', name: '#5' },
      { slot: 2, label: 'Empty', name: '#1' }
    ]);
  });

  it('DynaCab mode: DYNACAB caption and the served cab name', () => {
    const cs = normalizeCabState({
      mode: { value: 1, label: 'DynaCab' },
      slots: [
        { slot: 1, bankParam: 101, irParam: 111, dynaParam: 121, bank: { value: 0, label: 'FACTORY 1' }, irIndex: 0, irName: '4x12 Green', dyna: { value: 2, label: '4x12 Green Dyna' } }
      ]
    }) as CabState;
    expect(cabSlotsOf(cs)).toEqual([
      { slot: 1, label: '4x12 Green Dyna', bank: 'DYNACAB', name: '4x12 Green Dyna' },
      { slot: 2, label: 'Empty', name: 'Empty' }
    ]);
  });

  it('an unserved slot has no bank caption and reads Empty', () => {
    const slots = cabSlotsOf(null);
    expect(slots).toHaveLength(2);
    for (const s of slots) {
      expect(s.bank).toBeUndefined();
      expect(s.name).toBe('Empty');
      expect(s.label).toBe('Empty');
    }
  });
});
