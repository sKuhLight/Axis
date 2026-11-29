// The cab block's state (GET /preset/blocks/:eid/cab) can fail or arrive partial (an older server, a mock, a
// read that raced a preset change). Every consumer (the header slot pickers, the cab summary, the picker) reads
// this normalised shape, so a missing `slots` / `bankOptions` / `mode` degrades to "nothing known" instead of
// throwing and freezing the block editor. A slot is only usable when EVERY write id it carries is a finite
// integer: a partial slot must never become a write to parameter 0. Pure (cabState.test.ts).
import type { CabSlot, CabState } from './types';

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const paramId = (value: unknown): number | null => (typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null);

/** A slot is served only when all five numbers the picker writes/reads are finite integers. */
function servableSlot(value: unknown): value is Record<string, unknown> & { slot: number; bankParam: number; irParam: number; dynaParam: number; irIndex: number } {
  return (
    record(value) &&
    paramId(value.slot) != null &&
    paramId(value.bankParam) != null &&
    paramId(value.irParam) != null &&
    paramId(value.dynaParam) != null &&
    paramId(value.irIndex) != null
  );
}

/** The state, or null when the server has nothing usable. Always has arrays and a mode with a label. */
export function normalizeCabState(raw: unknown): CabState | null {
  if (!record(raw)) return null;
  const slots: CabSlot[] = Array.isArray(raw.slots)
    ? raw.slots.filter(servableSlot).map((slot) => ({
        slot: slot.slot,
        bankParam: slot.bankParam,
        irParam: slot.irParam,
        dynaParam: slot.dynaParam,
        bank: record(slot.bank) ? { value: Number(slot.bank.value) || 0, label: String(slot.bank.label ?? '') } : { value: 0, label: '' },
        irIndex: slot.irIndex,
        irName: typeof slot.irName === 'string' ? slot.irName : '',
        dyna: record(slot.dyna) ? { value: Number(slot.dyna.value) || 0, label: String(slot.dyna.label ?? '') } : { value: 0, label: '' }
      }))
    : [];
  const mode = record(raw.mode) ? { value: Number(raw.mode.value) || 0, label: String(raw.mode.label ?? '') } : { value: 0, label: '' };
  return {
    // null, never a default id: a partial read must not make every pick write parameter 0
    modeParam: paramId(raw.modeParam),
    mode,
    modeOptions: Array.isArray(raw.modeOptions) ? (raw.modeOptions.filter(record) as CabState['modeOptions']) : [],
    bankOptions: Array.isArray(raw.bankOptions) ? raw.bankOptions.filter((b): b is string => typeof b === 'string') : [],
    dynaOptions: Array.isArray(raw.dynaOptions) ? (raw.dynaOptions.filter(record) as CabState['dynaOptions']) : [],
    slots,
    ...(typeof raw.error === 'string' ? { error: raw.error } : {})
  };
}

/** What a slot holds ("Factory 1 4x12", a DynaCab name), independent of a missing bank / dyna. */
export function cabSlotLabel(slot: CabSlot, dyna: boolean): string {
  const bank = slot.bank?.label ?? '';
  const dynaLabel = slot.dyna?.label ?? '';
  return dyna ? dynaLabel || bank : [bank, slot.irName ?? ''].filter(Boolean).join(' ') || bank;
}

/** The type chip's summary line, or null when no slot is served (never throws on a partial read). */
export function cabSummaryOf(state: CabState | null | undefined): string | null {
  const slots = state?.slots;
  if (!slots?.length) return null;
  const dyna = state!.mode?.value === 1;
  if (slots.length === 1) return cabSlotLabel(slots[0]!, dyna);
  return slots.map((slot) => `Slot ${slot.slot}: ${cabSlotLabel(slot, dyna)}`).join('   ');
}

/** One header slot: the number, the full label (tooltip / aria / Align signature) and the compact
 *  caption above the name. `bank` is absent when the slot is unserved or legacy without a bank. */
export interface CabSlotEntry {
  slot: number;
  label: string;
  bank?: string;
  name: string;
}

/** The two inline slot pickers' contents (always two rows, "Empty" when a slot is not served).
 *  `label` stays exactly what it always was; `bank` / `name` feed the compact chip. */
export function cabSlotsOf(state: CabState | null | undefined, empty = 'Empty'): CabSlotEntry[] {
  const dyna = state?.mode?.value === 1;
  const slots = state?.slots ?? [];
  return [1, 2].map((n) => {
    const slot = slots.find((s) => s.slot === n);
    const label = slot ? cabSlotLabel(slot, dyna) || empty : empty;
    if (!slot) return { slot: n, label, name: empty };
    // a DynaCab slot names the cab; a legacy IR names the bank, and an unnamed user/scratchpad IR
    // is numbered like the picker's rows (`CabPicker` sub "BANK #N")
    const bank = (dyna ? 'DYNACAB' : slot.bank?.label?.trim()) || '';
    const name = (dyna ? slot.dyna?.label?.trim() : slot.irName?.trim()) || (dyna ? '' : `#${slot.irIndex + 1}`);
    return { slot: n, label, ...(bank ? { bank } : {}), name: name || empty };
  });
}
