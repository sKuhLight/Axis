// `paramScope` of the open block (forgefx-midi / ForgeFX capability `paramScope`): which served params the
// block's current type / variant / firmware does not show on its served pages. The default board hides
// them; Find and the Arrange library keep them, tagged. Parse what the server sent, tolerating its absence
// or an unexpected shape (older server, virtual screen, unsettled read → undefined, board unchanged).
// Pure (paramScope.test.ts).

import type { ParamScope } from './types';

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Unique non-negative integers of one list; anything else is dropped. */
function idsOf(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const out = new Set<number>();
  for (const v of raw) if (typeof v === 'number' && Number.isInteger(v) && v >= 0) out.add(v);
  return [...out];
}

/** The server's `paramScope`, or undefined when it sent none or not both lists. */
export function parseParamScope(raw: unknown): ParamScope | undefined {
  if (!isObj(raw) || !Array.isArray(raw.inactive) || !Array.isArray(raw.extra)) return undefined;
  return { inactive: idsOf(raw.inactive), extra: idsOf(raw.extra) };
}
