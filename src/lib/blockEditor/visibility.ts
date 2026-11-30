// Conditional layout controls (M4a `visibleIf`, F-03): the official editor omits a control unless another
// parameter has one of the given values (Cab > Align shows one of two graph slots depending on Zoom;
// Delay > EQ hides `Spread` for some delay types). The server carries the condition; Axis evaluates it
// against the open block's LIVE values and leaves a hidden control out of the board.
//
// Guard rails (deliberate):
//   - an unknown controlling paramId, or one this block does not serve, NEVER hides anything: a condition
//     Axis cannot evaluate must not remove a control the device shows;
//   - a hidden control leaves no slot (its neighbours close up), unlike a `gap`.
// Pure (deviceLayoutBoardV2.test.ts / visibility test).
//
// The hidden set is keyed by the layout CONTROL object (not by catalog key): the two Cab graph slots share
// one key and differ only in their condition, so a key-based filter could never pick one of them.

import type { DeviceLayout, LayoutControl } from '../types';

/** The live value of a controlling parameter (undefined when the block does not serve it). */
export interface ControlValue {
  value: number;
  /** Enum label of the current value, for a `pattern` condition. */
  label?: string;
}

export type ControlValueReader = (paramId: number) => ControlValue | undefined;

const patternMatches = (pattern: string, text: string): boolean => {
  try {
    return new RegExp(pattern, 'i').test(text);
  } catch {
    return text.toLowerCase().includes(pattern.toLowerCase());
  }
};

/** Is the control shown for the current values? No condition (or an unevaluable one) = visible.
 *  `anyValue` (the shipped form: enum wire ordinals) is checked before `pattern`; no served control has
 *  both, so the precedence is a guard, not a behaviour. */
export function controlVisible(ctl: Pick<LayoutControl, 'visibleIf'>, read: ControlValueReader): boolean {
  const v = ctl.visibleIf;
  if (!v || typeof v !== 'object') return true;
  const cur = read(v.paramId);
  if (!cur) return true; // unknown / foreign paramId: never hide on a condition we cannot evaluate
  if (Array.isArray(v.anyValue) && v.anyValue.length) return v.anyValue.includes(cur.value);
  if (typeof v.pattern === 'string' && v.pattern) return patternMatches(v.pattern, cur.label ?? String(cur.value));
  return true;
}

/**
 * The layout controls the current values hide, plus a stable signature of that set (their flat index in
 * the served layout). The signature is appended to the variant fingerprint so a Default board re-seeds
 * when a condition flips (the Cab Zoom swaps the graph slot), while an unchanged set keeps the board.
 */
export function hiddenLayoutControls(
  layout: DeviceLayout | null | undefined,
  read: ControlValueReader
): { hidden: Set<LayoutControl>; suffix: string } {
  const hidden = new Set<LayoutControl>();
  const ids: number[] = [];
  let index = 0;
  for (const page of layout?.pages ?? []) {
    if (!page || typeof page !== 'object') continue;
    for (const ctl of [...(page.pageControls ?? []), ...(page.rows ?? []).flatMap((row) => row?.controls ?? [])]) {
      const at = index++;
      if (!ctl || typeof ctl !== 'object' || !ctl.visibleIf) continue;
      if (!controlVisible(ctl, read)) {
        hidden.add(ctl);
        ids.push(at);
      }
    }
  }
  return { hidden, suffix: ids.length ? `|hide:${ids.join(',')}` : '' };
}
