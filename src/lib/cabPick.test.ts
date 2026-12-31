import { describe, expect, it } from 'vitest';
import { cabBankRows, cabPickWrites, isDeviceBank } from './cabPick';
import type { CabSlot } from './types';

const slot = (n: 1 | 2): CabSlot => ({
  slot: n,
  bankParam: 100 + n,
  irParam: 110 + n,
  dynaParam: 120 + n,
  bank: { value: 0, label: 'FACTORY 1' },
  irIndex: 0,
  irName: '',
  dyna: { value: 0, label: '' }
});

describe('cabPickWrites', () => {
  it('a slot-2 DynaCab pick writes slot 2 only (slot 1 untouched)', () => {
    const writes = cabPickWrites(7, slot(2), { mode: 'dyna', dynaValue: 12 });
    expect(writes).toEqual([
      { paramId: 7, value: 1 },
      { paramId: 122, value: 12 }
    ]);
    expect(writes.map((w) => w.paramId)).not.toContain(121);
    expect(writes.map((w) => w.paramId)).not.toContain(101);
    expect(writes.map((w) => w.paramId)).not.toContain(111);
  });

  it('a slot-2 legacy pick writes that slot’s bank and IR index, and enters legacy mode', () => {
    const writes = cabPickWrites(7, slot(2), { mode: 'legacy', bankOrdinal: 3, irIndex: 42 });
    expect(writes).toEqual([
      { paramId: 7, value: 0 },
      { paramId: 102, value: 3 },
      { paramId: 112, value: 42 }
    ]);
    for (const other of [101, 111, 121]) expect(writes.map((w) => w.paramId)).not.toContain(other);
  });

  it('the mode flip alone writes no slot value; fractional values are rounded', () => {
    expect(cabPickWrites(7, slot(1), { mode: 'dyna' })).toEqual([{ paramId: 7, value: 1 }]);
    expect(cabPickWrites(7, slot(1), { mode: 'legacy', bankOrdinal: 1.6, irIndex: 2.4 })).toEqual([
      { paramId: 7, value: 0 },
      { paramId: 101, value: 2 },
      { paramId: 111, value: 2 }
    ]);
  });

  it('a missing modeParam drops the mode write but keeps the slot write (never parameter 0)', () => {
    const writes = cabPickWrites(null, slot(1), { mode: 'legacy', bankOrdinal: 3, irIndex: 42 });
    expect(writes).toEqual([
      { paramId: 101, value: 3 },
      { paramId: 111, value: 42 }
    ]);
    expect(writes.map((w) => w.paramId)).not.toContain(0);
    expect(cabPickWrites(null, slot(1), { mode: 'dyna' })).toEqual([]);
  });

  it('a partial slot drops its non-finite ids instead of writing 0 or undefined', () => {
    const partial = { bankParam: 101, irParam: Number.NaN, dynaParam: undefined } as unknown as CabSlot;
    expect(cabPickWrites(7, partial, { mode: 'legacy', bankOrdinal: 3, irIndex: 42 })).toEqual([
      { paramId: 7, value: 0 },
      { paramId: 101, value: 3 }
    ]);
    expect(cabPickWrites(7, partial, { mode: 'dyna', dynaValue: 4 })).toEqual([{ paramId: 7, value: 1 }]);
    expect(cabPickWrites(7, { bankParam: -1, irParam: 1.5, dynaParam: 0 } as CabSlot, { mode: 'legacy', bankOrdinal: 3, irIndex: 42 })).toEqual([
      { paramId: 7, value: 0 }
    ]);
  });
});

describe('cabBankRows', () => {
  it('leaves unused slots out and keeps every row on its own slot index', () => {
    const rows = cabBankRows('USER', ['MY CAB 57', '<EMPTY>', '<EMPTY>', 'MY CAB 421', '']);
    expect(rows.map((r) => [r.name, r.sub, r.value])).toEqual([
      ['MY CAB 57', 'USER #1', 0],
      ['MY CAB 421', 'USER #4', 3],
      ['#5', 'USER #5', 4]
    ]);
  });
});

describe('isDeviceBank', () => {
  it('is true for the banks the unit owns, not for the firmware ones', () => {
    expect(['USER', 'USER 1', 'SCRATCHPAD'].every(isDeviceBank)).toBe(true);
    expect(['FACTORY 1', 'FACTORY 2', 'LEGACY'].some(isDeviceBank)).toBe(false);
  });
});
