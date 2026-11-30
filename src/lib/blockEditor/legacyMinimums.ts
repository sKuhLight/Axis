// The FROZEN minimums of the legacy (pre-WP10) board heuristics.
//
// WP10 Stage 4b lowered `BE_SPEC.minH` for the SOURCE path (a device slot is 2×3 cells, but the editor's
// own footprints are smaller: a one-cell knob row, a two-cell PEQ / stamped EQ slot). `normalizeBoard`,
// Arrange and the source projection use the live `BE_SPEC`; the frozen legacy placer and catalog sizing
// must keep the values they were written against, or every stored pre-WP10 Default board stops being
// recognised as an untouched seed (`previousSeeds` then no longer matches it).
//
// The values are the pre-WP10 `BE_SPEC` minimums, exactly (only these views changed in WP10):
//   knob 2 · graph 4 · eq / eqIn / eqOut / eqPeq 3.
// Every other view's minimum is identical in both tables, so this module only needs the overrides.
// Do NOT change a value here: it would silently re-seed every user's untouched Default board.

import { BE_SPEC, type BeDividerKind, type BeSpec, type BeView } from './boardModel';

/** The pre-WP10 `BE_SPEC.minH` values that WP10 lowered (a view absent here keeps its live minimum). */
export const LEGACY_BE_MIN: Readonly<Partial<Record<BeView | BeDividerKind, number>>> = {
  knob: 2,
  graph: 4,
  eq: 3,
  eqIn: 3,
  eqOut: 3,
  eqPeq: 3
};

/** The FROZEN legacy spec of a view / divider kind: the live default size and width limits, the pre-WP10
 *  minimum height. Legacy modules (layoutPlacement, catalog sizing, the recipes) must use this one. */
export function legacySpec(view: BeView | BeDividerKind): BeSpec {
  const spec = BE_SPEC[view];
  const minH = LEGACY_BE_MIN[view];
  return minH == null || minH === spec.minH ? spec : { ...spec, minH };
}
