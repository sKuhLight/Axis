// "Find a control…" (F5): the popover groups the block's controls ("jump to" + pin rows); Enter or
// "Show all" opens the flat, directly operable results in the board. Pure (findControls.test.ts).

import { FIXED_PAGE, isDivider, pageItems, regions, type BeBoard } from './boardModel';
import { isPinnableKind } from './boardView';
import type { BeCtl, BeKind } from './catalog';

export type FindFilter = 'all' | 'unused';

/** A served `paramScope` as key sets: the params the current type does not show, and the ones no page of
 *  any variant shows. */
export interface CatalogScope {
  inactive: ReadonlySet<number>;
  extra: ReadonlySet<number>;
}

export type ScopeTag = 'inactive' | 'extra';

/** How a scoped row says why the current type does not show the control (D11). */
export const SCOPE_NOTE: Readonly<Record<ScopeTag, string>> = {
  inactive: 'Not used by this type',
  extra: 'Not in the device editor'
};

/** The scope tag of a catalog key (`k<id>` / `e<id>`), or undefined when it is on the current type's pages. */
export function scopeTag(key: string, scope: CatalogScope | null | undefined): ScopeTag | undefined {
  if (!scope) return undefined;
  const m = /^[ke](\d+)$/.exec(key);
  if (!m) return undefined;
  const id = Number(m[1]);
  if (scope.inactive.has(id)) return 'inactive';
  if (scope.extra.has(id)) return 'extra';
  return undefined;
}

const scopeRank = (tag: ScopeTag | undefined): number => (tag === 'inactive' ? 1 : tag === 'extra' ? 2 : 0);
/** stable: active first, then inactive, then extra */
const byScope = <T>(rows: T[], tagOf: (row: T) => ScopeTag | undefined): T[] => rows.sort((a, b) => scopeRank(tagOf(a)) - scopeRank(tagOf(b)));

export interface FindRow {
  key: string;
  label: string;
  kind: BeKind;
  /** Pages the control is on, in page order (`FIXED_PAGE` last when it is in the fixed area). */
  pages: string[];
  /** It is on the current page (the library: on the page or area a click adds to). */
  onCurrent: boolean;
  /** It can be pinned to a workbench panel. */
  pinnable: boolean;
  /** The current type does not show it (a scoped default hides it from the board). */
  scope?: ScopeTag;
}

export interface FindGroup {
  id: 'cont' | 'toggle' | 'select' | 'other';
  title: string;
  rows: FindRow[];
}

const GROUPS: readonly { id: FindGroup['id']; title: string }[] = [
  { id: 'cont', title: 'Knobs & faders' },
  { id: 'toggle', title: 'Switches' },
  { id: 'select', title: 'Selectors' },
  { id: 'other', title: 'Graphs · meters · actions' }
];

export const KIND_NAME: Readonly<Record<BeKind, string>> = {
  cont: 'Continuous',
  toggle: 'Switch',
  select: 'Selector',
  eq: 'Graph',
  action: 'Action',
  meter: 'Meter',
  wave: 'Waveform',
  graph: 'Graph'
};

/** The glyph of a row's kind (the Find popover and the "Add" library). */
export const KIND_ICON: Readonly<Record<BeKind, string>> = {
  cont: '◉',
  toggle: '⊙',
  select: '▾',
  eq: '∿',
  action: '⏻',
  meter: '▊',
  wave: '⌇',
  graph: '∿'
};

const groupOf = (kind: BeKind): FindGroup['id'] => (kind === 'cont' || kind === 'toggle' || kind === 'select' ? kind : 'other');

/** Case-insensitive label match; an empty query matches everything. */
export const matchesQuery = (label: string, query: string): boolean => {
  const q = query.trim().toLowerCase();
  return !q || label.toLowerCase().includes(q);
};

/** Pages a control key sits on, in page order; the fixed area (`FIXED_PAGE`) last. */
export function pagesOf(board: BeBoard | null, key: string): string[] {
  if (!board) return [];
  return regions(board).filter((pg) => pageItems(board, pg).some((it) => !isDivider(it) && it.key === key));
}

/** The popover's groups: matching controls (all, or only those on no page), in catalog order — a scoped
 *  catalog lists the current type's controls first, then the inactive and the never-in-editor ones.
 *  `current` = the page `onCurrent` speaks of (default: the board's current page). */
export function findGroups(catalog: readonly BeCtl[], board: BeBoard | null, query: string, filter: FindFilter = 'all', current: string = board?.page ?? '', scope: CatalogScope | null = null): FindGroup[] {
  const rows = new Map<FindGroup['id'], FindRow[]>();
  for (const c of catalog) {
    if (!matchesQuery(c.label, query)) continue;
    const pages = pagesOf(board, c.key);
    if (filter === 'unused' && pages.length) continue;
    const g = groupOf(c.kind);
    const list = rows.get(g) ?? [];
    const tag = scopeTag(c.key, scope);
    list.push({ key: c.key, label: c.label, kind: c.kind, pages, onCurrent: pages.includes(current), pinnable: isPinnableKind(c), ...(tag ? { scope: tag } : {}) });
    rows.set(g, list);
  }
  return GROUPS.filter((g) => rows.get(g.id)?.length).map((g) => ({ ...g, rows: byScope(rows.get(g.id)!, (r) => r.scope) }));
}

/** First row of the groups (keyboard default), or null. */
export const firstRow = (groups: readonly FindGroup[]): FindRow | null => groups[0]?.rows[0] ?? null;

/** Page to jump to for a control: the current page when it is there, else the fixed area (it is in view
 *  already), else its first page; null when the control is on no page. */
export function jumpPage(board: BeBoard | null, key: string, preferred?: string): string | null {
  const pages = pagesOf(board, key);
  if (!pages.length) return null;
  if (preferred && pages.includes(preferred)) return preferred;
  if (board && pages.includes(board.page)) return board.page;
  return pages.includes(FIXED_PAGE) ? FIXED_PAGE : pages[0]!;
}

/** Id of a control's tile on a page (for the jump highlight). */
export function itemIdOn(board: BeBoard | null, page: string, key: string): string | null {
  if (!board) return null;
  const it = pageItems(board, page).find((i) => !isDivider(i) && i.key === key);
  return it ? it.id : null;
}

/** The flat "Show all" results: every matching control except the EQ graph (as the results view
 *  always did); an empty query lists every control. The popover's filter carries over ("unused" = on
 *  no page of the board). A scope lists the current type's controls first, then the inactive and the
 *  never-in-editor ones. */
export function flatMatches(catalog: readonly BeCtl[], query: string, filter: FindFilter = 'all', board: BeBoard | null = null, scope: CatalogScope | null = null): BeCtl[] {
  const out = catalog.filter((c) => c.kind !== 'eq' && c.kind !== 'graph' && matchesQuery(c.label, query) && (filter !== 'unused' || !pagesOf(board, c.key).length));
  return scope ? byScope(out, (c) => scopeTag(c.key, scope)) : out;
}
