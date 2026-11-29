/**
 * Quick Build search + filter rule (pure). The sidecar flyout and the docked Quick Build panel share the
 * chips and the rule, so both surfaces list exactly the same cards for the same query/filter.
 */
import type { QuickBuildCardView } from './cards';

/** A filter chip above the card grid (`PaletteShellFilter`-shaped). */
export interface QuickBuildFilter {
  id: string;
  label: string;
}

/** The filter chips: All / Inputs / Outputs / Loop / Effects (`fx` = the FX blocks). */
export const QUICK_BUILD_FILTERS: QuickBuildFilter[] = [
  { id: 'all', label: 'All' },
  { id: 'in', label: 'Inputs' },
  { id: 'out', label: 'Outputs' },
  { id: 'loop', label: 'Loop' },
  { id: 'fx', label: 'Effects' }
];

/**
 * The cards a surface shows for a query + filter chip. `fx` keeps the FX blocks (`group === 'block'`); every
 * other id except `all` matches the card's own group; the query is a case-insensitive substring of the name.
 */
export function filterQuickBuildCards(
  cards: readonly QuickBuildCardView[],
  query: string,
  filter: string
): QuickBuildCardView[] {
  const needle = query.trim().toLowerCase();
  return cards.filter((card) => {
    if (filter === 'fx' && card.group !== 'block') return false;
    if (filter !== 'all' && filter !== 'fx' && card.group !== filter) return false;
    return card.name.toLowerCase().includes(needle);
  });
}
