// Pure half of the macro store: the persisted shape, merging captured edits, and the "can this run on
// the loaded preset" check. A macro is a list of absolute values, one per control, in the order the
// controls were last touched.
import { z } from 'zod';

const stepSchema = z.object({
  eid: z.number().int(),
  paramId: z.number().int(),
  /** true = knob position 0..1, false = enum ordinal. Mirrors `forgefx.setParam`. */
  continuous: z.boolean(),
  value: z.number().finite(),
  block: z.string(),
  param: z.string(),
  /** Readout at capture time ("12.0%", "FEEDBACK"), for the review list. */
  display: z.string()
});
const macroSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  /** Param ids are only meaningful on the model they were recorded on. */
  model: z.string().min(1),
  steps: z.array(stepSchema).min(1)
});

export type MacroStep = z.infer<typeof stepSchema>;
export type Macro = z.infer<typeof macroSchema>;

const sameControl = (a: MacroStep, eid: number, paramId: number) => a.eid === eid && a.paramId === paramId;

/** Keep the LAST value per control and move it to the end: a type change can reset its neighbours, so
 *  replay has to follow the order the values were settled in. */
export function mergeStep(steps: MacroStep[], step: MacroStep): MacroStep[] {
  return [...steps.filter((s) => !sameControl(s, step.eid, step.paramId)), step];
}

/** Blocks the macro needs that are not placed, by display name, each once. */
export function missingBlocks(steps: MacroStep[], placed: ReadonlySet<number>): string[] {
  return [...new Set(steps.filter((s) => !placed.has(s.eid)).map((s) => s.block))];
}

/** Validate a persisted or synced list, dropping only the entries that don't parse. */
export function parseMacros(data: unknown): Macro[] {
  if (!Array.isArray(data)) return [];
  return data.flatMap((entry) => {
    const parsed = macroSchema.safeParse(entry);
    return parsed.success ? [parsed.data] : [];
  });
}

export const changeCount = (n: number): string => `${n} change${n === 1 ? '' : 's'}`;
