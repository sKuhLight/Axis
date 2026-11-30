// "Reset all editor layouts" (the ⋯ menu): every block family back to its generated device default and the
// built-in navigation. Both persistence families have to go — the `be1` keys (families that never migrated,
// plus everything the Quick Controls panel writes) AND the device-scoped `be2` keys (meta, user seed and
// boards) — otherwise the next load would find a stored layout again.
//
// Pure and node-tested (layoutReset.test.ts): the prefixes are the whole contract, the caller supplies the
// storage's prefix removal (BeSurface: surfaceStore's surfRemovePrefix).

export const LAYOUT_RESET_PREFIXES: readonly string[] = [
  'axs.be1meta.',
  'axs.be1seed.',
  'axs.be1.',
  'axs.be2meta.',
  'axs.be2seed.',
  'axs.be2.'
];

/** Drop every stored editor layout; returns the number of entries removed. */
export function resetAllLayouts(removePrefix: (prefix: string) => number): number {
  return LAYOUT_RESET_PREFIXES.reduce((n, prefix) => n + removePrefix(prefix), 0);
}
