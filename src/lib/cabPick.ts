// Cab picker writes: the discrete params one picker action applies, for ONE slot. Pure so the slot-2 path
// can be proven without a device or a DOM: the writes address only the chosen slot's params (and the
// block's mode), never the other slot's. A missing / non-finite id is DROPPED (never parameter 0, never
// `/params/undefined`), so a partial cab state can only leave a write out, not corrupt another param.
//
// The picker's "slot" is 1-based on the device (`CabSlot.slot`); the UI's slot index is 0-based.

import type { CabSlot } from './types';

export interface CabPickChoice {
  /** DynaCab list or legacy IR list. */
  mode: 'dyna' | 'legacy';
  /** DynaCab option ordinal (dyna mode). */
  dynaValue?: number;
  /** Legacy bank ordinal, into `CabState.bankOptions`. */
  bankOrdinal?: number;
  /** Legacy IR index in the selected bank. */
  irIndex?: number;
}

/** Banks that hold the unit's own IRs. Their names are only known after a device read. */
export const isDeviceBank = (bank: string): boolean => /^(USER|SCRATCHPAD)\b/i.test(bank);

/** A bank's pickable rows. Unused slots are left out, but every row keeps its slot index (what a pick writes). */
export function cabBankRows(bank: string, names: readonly string[]) {
  return names
    .map((name, i) => ({ id: `legacy:${bank}:${name}`, name: name || `#${i + 1}`, sub: `${bank} #${i + 1}`, index: i, value: i }))
    .filter((r) => r.name !== '<EMPTY>');
}

/** A writable parameter id: a finite, non-negative integer. */
const writable = (id: number | null | undefined): id is number => typeof id === 'number' && Number.isInteger(id) && id >= 0;

/** The writes one pick makes: the mode first (when its id is known), then the slot's own select(s). Nothing else. */
export function cabPickWrites(
  modeParam: number | null,
  target: Pick<CabSlot, 'bankParam' | 'irParam' | 'dynaParam'>,
  choice: CabPickChoice
): { paramId: number; value: number }[] {
  const writes: { paramId: number; value: number }[] = [];
  if (writable(modeParam)) writes.push({ paramId: modeParam, value: choice.mode === 'dyna' ? 1 : 0 });
  if (choice.mode === 'dyna') {
    if (choice.dynaValue != null && writable(target.dynaParam)) writes.push({ paramId: target.dynaParam, value: Math.max(0, Math.round(choice.dynaValue)) });
    return writes;
  }
  if (choice.bankOrdinal != null && writable(target.bankParam)) writes.push({ paramId: target.bankParam, value: Math.max(0, Math.round(choice.bankOrdinal)) });
  if (choice.irIndex != null && writable(target.irParam)) writes.push({ paramId: target.irParam, value: Math.max(0, Math.round(choice.irIndex)) });
  return writes;
}
