import { create, insertMultiple, search } from '@orama/orama';

// Orama-backed free-text search for the workbench Preset Browser — the ranked, typo-tolerant path the
// legacy monolith has always had (src/lib/preset/PresetBrowser.svelte). The pure machine lives here so
// it runs in the `node` vitest project; the idle-build + keystroke reactivity lives in the sibling
// `presetBrowserWorkbenchOrama.svelte.ts` rune store.
//
// Index schema mirrors the monolith exactly: one `{ id, text }` doc per entry, `text` being the SAME
// `entryHaystack` string the substring fallback uses, so ranked and fallback results can never
// disagree about what is searchable — only about ordering and fuzzy matching.

export interface AxisPbOramaDoc {
  id: string;
  /** The preset name on its own, so a name hit can be weighted above a hit in the haystack. */
  name: string;
  text: string;
}

type AxisPbOramaSchema = { id: 'string'; name: 'string'; text: 'string' };

/** How much a hit in the preset NAME outweighs one in the haystack (tags, models, blocks). Without it
 *  "800" ranked "Brit 800" below presets that only use an 800-ish amp model: BM25 favours short docs,
 *  and a preset with many blocks has a long haystack. */
const AXIS_PB_NAME_BOOST = 3;

export type AxisPbOramaDb = Awaited<ReturnType<typeof create<AxisPbOramaSchema>>>;

/**
 * The docs an index over `entries` should hold, plus a content signature of them. The live store
 * rebuilds whenever the signature changes — NOT when the entry count changes: renames, device
 * rescans and name refreshes replace entries in place at the same count, and keying on size left
 * the index searching stale names forever (a preset renamed to "Brit 800" never matched "800").
 */
export function presetBrowserOramaDocs(entries: Iterable<[string, { hay: string; match: { name: string } }]>): {
  docs: AxisPbOramaDoc[];
  signature: string;
} {
  const docs = [...entries].map(([id, entry]) => ({ id, name: entry.match.name.toLowerCase(), text: entry.hay }));
  return { docs, signature: JSON.stringify(docs) };
}

/** Build a fresh Orama index over the given docs. Batched insert (100/run) so a large library yields
 *  to the main thread instead of hitching it — the monolith's build does the same. */
export async function buildPresetBrowserOramaIndex(docs: Iterable<AxisPbOramaDoc>): Promise<AxisPbOramaDb> {
  const db = await create({ schema: { id: 'string', name: 'string', text: 'string' } });
  await insertMultiple(db, [...docs], 100);
  return db;
}

/** Words shorter than this, or containing a digit, are matched exactly (see presetBrowserOramaTolerance). */
const AXIS_PB_FUZZY_MIN_LENGTH = 5;

/**
 * Typo tolerance for a whole query: 1 edit, unless ANY word is short (< 5 chars) or contains a digit,
 * in which case 0. One edit is a third of a 3-character word, so "800" fuzzily matched "80s", "100",
 * "810"…; model numbers and short words must match exactly. Orama applies one tolerance to the whole
 * term, so a mixed query ("hendrx 800") loses typo tolerance on its long word too — a deliberate,
 * simple trade-off over per-word searches.
 */
export function presetBrowserOramaTolerance(term: string): 0 | 1 {
  const words = term.trim().split(/\s+/).filter(Boolean);
  return words.some((w) => w.length < AXIS_PB_FUZZY_MIN_LENGTH || /\d/.test(w)) ? 0 : 1;
}

/**
 * Ranked free-text search: returns a Map of entry id → 0-based relevance rank (lowest = best match),
 * in Orama's own score order. Multi-word terms are ANDed (every word must match). Long words allow a single edit-distance mismatch so a near-miss spelling
 * still resolves; short words and numbers match exactly (see presetBrowserOramaTolerance).
 *
 * An empty term returns an empty Map — callers treat "no term" as "not searching" rather than as
 * "no matches" (so an empty query never blanks the list).
 */
export async function rankPresetBrowserOramaMatches(
  db: AxisPbOramaDb,
  term: string,
  limit = 2000
): Promise<Map<string, number>> {
  const q = term.trim();
  const rank = new Map<string, number>();
  if (!q) return rank;
  // `properties` — search the name + haystack, NEVER `id` (`dev:<slot>`): Orama otherwise searches every
  // string field, so a slot number one typo away from the term ("dev:200" for "800") matched and, being a
  // tiny field, outranked the real hits. The name is also inside the haystack; its own boosted field is
  // what ranks a name hit above a model/block hit.
  const result = await search(db, {
    term: q,
    tolerance: presetBrowserOramaTolerance(q),
    limit,
    properties: ['name', 'text'],
    boost: { name: AXIS_PB_NAME_BOOST },
    // Every word must match (AND), like the substring fallback and list search generally: an extra word
    // narrows the results. Orama's default returns docs matching ANY word, so "marshall 800" listed
    // every 800 preset, and results changed once the index finished building.
    threshold: 0
  });
  result.hits.forEach((hit, index) => rank.set(String(hit.document.id), index));
  return rank;
}
