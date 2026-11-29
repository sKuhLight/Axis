// The Quick Controls panel's board model (M11 B1): a pin's identity and the panel's synthetic catalog.
//
// Pinned controls come from different blocks, so a bare `k<paramId>` collides (two blocks can both have a
// param 3). A pin's board key is its block identity plus the parameter: `k<blockKey>:<paramId>` for a
// continuous parameter, `e<blockKey>:<paramId>` for an enum, with `blockKey = slug#instance` (the 1-based
// instance on the grid). When the block is not known right now the key falls back to `eid:<effectId>` (still
// unique, still stable for the preset) and the pin stays visible with its last known label.
//
// The synthetic catalog maps every registry entry to a `BeCtl`. Its `id` is a panel-local number (never the
// device param id) so the panel's host can resolve a tile back to exactly one (block, parameter) with the
// reverse maps; the block editor's own catalog is untouched. Pure (panelBoardModel.test.ts).
import { CONT_VIEWS, TOG_VIEWS, type BeCtl } from '../blockEditor/catalog';
import { isDivider, type BeBoard, type BeItem, type BeView } from '../blockEditor/boardModel';

/** The panel board's single page (the Quick Controls panel has no page navigation). */
export const PANEL_BOARD_PAGE = 'Page 1';
/** The panel board's constant variant fingerprint (a pin arriving never re-seeds the board). */
export const PANEL_BOARD_VARIANT = 'axis-quick-controls';
/** Width (cells) the legacy widget order is packed into when widgets are converted to board items. */
export const PANEL_LEGACY_COLS = 4;
/** A panel pin's `BeCtl.id` starts here and counts DOWN: every panel id is disjoint from the device
 *  parameter ids (>= 0) and from the block editor's reserved block-level ids (-1..-4, -10, -11, …). */
export const PANEL_CTL_ID_BASE = -1000;

export type PanelPinKind = 'cont' | 'toggle' | 'select';

/** One pinned parameter: its identity, the block it belongs to and the last known display data. */
export interface PanelPin {
  /** `k|e<blockKey>:<paramId>` — the board item's catalog key. */
  key: string;
  /** `slug#instance`, or `eid:<effectId>` when the block is not known right now. */
  blockKey: string;
  /** Block slug (`amp`, `drive`); '' while unknown. */
  slug: string;
  /** 1-based instance of the block on the grid; 0 while unknown. */
  instance: number;
  effectId: number;
  paramId: number;
  kind: PanelPinKind;
  /** Last known parameter label (shown on an unresolved tile). */
  label: string;
  /** Last known block name ("Amp 2"). */
  blockLabel: string;
  color?: string;
  /** The views offered for the kind (a tile keeps its view across sessions). */
  views: BeView[];
}

/** A Quick Build favourite on the panel: an action tile that arms the block's placement. */
export interface PanelAction {
  /** `s<slug>#<instance>` — the board item's catalog key. */
  key: string;
  slug: string;
  instance: number;
  label: string;
  color?: string;
}

export type PanelPinRegistry = Record<string, PanelPin>;
export type PanelActionRegistry = Record<string, PanelAction>;

const PIN_KINDS: readonly PanelPinKind[] = ['cont', 'toggle', 'select'];

export function isPanelPinKind(value: unknown): value is PanelPinKind {
  return typeof value === 'string' && (PIN_KINDS as readonly string[]).includes(value);
}

/** `slug#instance` — the block identity a pin key is built from. */
export function panelBlockKey(slug: string, instance: number): string {
  return `${slug}#${instance}`;
}

/** The key a pinned parameter lands on: `k…` for a continuous parameter, `e…` for an enum. */
export function panelPinKey(kind: PanelPinKind, blockKey: string, paramId: number): string {
  return `${kind === 'cont' ? 'k' : 'e'}${blockKey}:${paramId}`;
}

/** The favourite's key: one tile per block instance, whatever the panel (the old duplicate rule). */
export function panelActionKey(slug: string, instance: number): string {
  return `s${slug}#${instance}`;
}

/** Split a pin key back into prefix, block key and parameter id; null for anything else. */
export function parsePanelPinKey(key: string): { prefix: 'k' | 'e'; blockKey: string; paramId: number } | null {
  if (typeof key !== 'string' || (key[0] !== 'k' && key[0] !== 'e')) return null;
  const cut = key.lastIndexOf(':');
  if (cut < 2) return null;
  const blockKey = key.slice(1, cut);
  const paramId = Number(key.slice(cut + 1));
  if (!blockKey || !Number.isInteger(paramId) || paramId < 0) return null;
  return { prefix: key[0], blockKey, paramId };
}

/** The views a pin kind offers (the block editor's own lists). */
export function panelPinViews(kind: PanelPinKind): readonly BeView[] {
  return kind === 'cont' ? CONT_VIEWS : kind === 'toggle' ? TOG_VIEWS : ['select'];
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const int = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : 0);

/** Read the persisted pin registry, dropping entries that no longer make sense (tolerant of old state). */
export function sanitizePanelPins(raw: unknown): PanelPinRegistry {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: PanelPinRegistry = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    const v = value as Record<string, unknown>;
    const parsed = parsePanelPinKey(key);
    const views = Array.isArray(v.views) ? (v.views.filter((x): x is BeView => typeof x === 'string') as BeView[]) : [];
    // A legacy entry without a kind: the stored views decide (an enum with a select view is a select, an
    // enum with button/switch is a toggle); only then the key prefix, and 'e' stays the two-option default.
    const kind = isPanelPinKind(v.kind)
      ? v.kind
      : views.includes('select')
        ? 'select'
        : views.some((x) => x === 'button' || x === 'switch')
          ? 'toggle'
          : parsed
            ? parsed.prefix === 'k'
              ? 'cont'
              : 'toggle'
            : null;
    if (!parsed || !kind) continue;
    const effectId = int(v.effectId);
    out[key] = {
      key,
      blockKey: text(v.blockKey) || parsed.blockKey,
      slug: text(v.slug),
      instance: int(v.instance),
      effectId,
      paramId: int(v.paramId) || parsed.paramId,
      kind,
      label: text(v.label),
      blockLabel: text(v.blockLabel),
      ...(text(v.color) ? { color: text(v.color) } : {}),
      views: views.length ? views : [...panelPinViews(kind)]
    };
  }
  return out;
}

/** Read the persisted favourite registry, dropping malformed entries. */
export function sanitizePanelActions(raw: unknown): PanelActionRegistry {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: PanelActionRegistry = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    const v = value as Record<string, unknown>;
    const slug = text(v.slug);
    const instance = int(v.instance);
    if (!key.startsWith('s') || !slug || instance < 1) continue;
    out[key] = { key, slug, instance, label: text(v.label) || `${slug} ${instance}`, ...(text(v.color) ? { color: text(v.color) } : {}) };
  }
  return out;
}

export interface PanelCatalog {
  /** The synthetic entries (pins and favourites), sorted by key so the panel ids are stable. */
  catalog: BeCtl[];
  byKey: ReadonlyMap<string, BeCtl>;
  /** Reverse map: the panel-local `BeCtl.id` to the pin (the host writes to its effectId/paramId). */
  pinsById: ReadonlyMap<number, PanelPin>;
  /** Reverse map: the panel-local `BeCtl.id` to the favourite. */
  actionsById: ReadonlyMap<number, PanelAction>;
}

/**
 * The panel's catalog: one entry per pin and per favourite. `BeCtl.id` is a panel-local index (0..n-1), so a
 * tile's host resolves it back to exactly one (block, parameter) even when two blocks share a device param
 * id; the reverse maps are what the panel's host writes through. An unresolved pin keeps its last label and
 * kind, so normalization never drops it.
 */
export function buildPanelCatalog(pins: PanelPinRegistry, actions: PanelActionRegistry): PanelCatalog {
  const pinKeys = Object.keys(pins).sort();
  const actionKeys = Object.keys(actions).sort();
  const catalog: BeCtl[] = [];
  const byKey = new Map<string, BeCtl>();
  const pinsById = new Map<number, PanelPin>();
  const actionsById = new Map<number, PanelAction>();
  let n = 0;
  const nextId = (): number => PANEL_CTL_ID_BASE - n++;
  for (const key of pinKeys) {
    const pin = pins[key]!;
    const views = pin.views.length ? pin.views : [...panelPinViews(pin.kind)];
    const ctl: BeCtl = {
      key,
      kind: pin.kind,
      label: pin.label || 'Parameter',
      id: nextId(),
      view: views[0]!,
      views,
      w: 2,
      h: 2
    };
    catalog.push(ctl);
    byKey.set(key, ctl);
    pinsById.set(ctl.id, pin);
  }
  for (const key of actionKeys) {
    const action = actions[key]!;
    const ctl: BeCtl = { key, kind: 'action', label: action.label, id: nextId(), view: 'action', views: ['action'], w: 2, h: 2 };
    catalog.push(ctl);
    byKey.set(key, ctl);
    actionsById.set(ctl.id, action);
  }
  return { catalog, byKey, pinsById, actionsById };
}

/**
 * Re-key pins that landed on the `eid:<n>` fallback once their block is known: the key becomes
 * `k|e<slug#instance>:<paramId>` and the caller rewrites the matching board items' `key` (their id stays, so
 * selection/undo are untouched). Returns the new registry, the key map (old -> new) and whether anything
 * moved; an already composite pin is left alone.
 */
export function rekeyPanelPins(
  pins: PanelPinRegistry,
  resolve: (pin: PanelPin) => { slug: string; instance: number; kind?: PanelPinKind; label?: string; blockLabel?: string } | null
): { pins: PanelPinRegistry; keyMap: Record<string, string>; changed: boolean } {
  const out: PanelPinRegistry = {};
  const keyMap: Record<string, string> = {};
  let changed = false;
  for (const key of Object.keys(pins).sort()) {
    const pin = pins[key]!;
    const known = pin.blockKey.startsWith('eid:') ? resolve(pin) : null;
    if (!known) {
      out[key] = pin;
      continue;
    }
    const blockKey = panelBlockKey(known.slug, known.instance);
    const kind = known.kind ?? pin.kind;
    const nextKey = panelPinKey(kind, blockKey, pin.paramId);
    if (nextKey === key || out[nextKey]) {
      out[key] = pin;
      continue;
    }
    out[nextKey] = {
      ...pin,
      key: nextKey,
      blockKey,
      slug: known.slug,
      instance: known.instance,
      kind,
      ...(known.label ? { label: known.label } : {}),
      ...(known.blockLabel ? { blockLabel: known.blockLabel } : {}),
      views: kind === pin.kind ? pin.views : [...panelPinViews(kind)]
    };
    keyMap[key] = nextKey;
    changed = true;
  }
  return { pins: out, keyMap, changed };
}

/** Rewrite the board items' keys after a re-key (one page; ids untouched, so nothing moves). */
export function rekeyPanelBoard(board: BeBoard, keyMap: Record<string, string>): BeBoard {
  if (!Object.keys(keyMap).length) return board;
  const boards: Record<string, BeItem[]> = {};
  let changed = false;
  for (const [page, list] of Object.entries(board.boards)) {
    boards[page] = list.map((it) => {
      if (isDivider(it) || !keyMap[it.key]) return it;
      changed = true;
      return { ...it, key: keyMap[it.key]! };
    });
  }
  return changed ? { ...board, boards } : board;
}

/**
 * Tidy (group by block), the old "Grouping: blocks stay together" option as an ACTION: controls are packed
 * two per row in block order (each block's pins in parameter order), and every divider keeps its place
 * relative to the control ORDER (a divider that preceded the nth control stays above the nth control). The
 * page width is clamped like the transport (2..24, default 4). Nothing else changes; running it twice is a
 * no-op (the second pass packs the already sorted list identically). Pure.
 */
export function groupBoardByBlock(board: BeBoard, pins: PanelPinRegistry, cols: number = PANEL_LEGACY_COLS): BeBoard {
  const width = Math.max(2, Math.min(24, Number.isFinite(cols) ? Math.trunc(cols) : PANEL_LEGACY_COLS));
  const list = board.boards[PANEL_BOARD_PAGE];
  if (!list || !list.length) return board;
  const controls = list.filter((it): it is BeItem & { key: string } => !isDivider(it));
  if (controls.length < 2) return board;
  const rank = (it: BeItem & { key: string }): [string, number, string] => {
    const pin = pins[it.key];
    return [pin?.blockKey ?? it.key, pin?.paramId ?? 0, it.id];
  };
  const sorted = [...controls].sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    return ra[0] < rb[0] ? -1 : ra[0] > rb[0] ? 1 : ra[1] - rb[1] || (ra[2] < rb[2] ? -1 : ra[2] > rb[2] ? 1 : 0);
  });
  // Which control each divider preceded (by index in the old control order): its new row top is that control's.
  const order = new Map(controls.map((it, i) => [it.id, i]));
  const dividers = list.filter(isDivider).map((d) => ({ item: d, before: list.slice(0, list.indexOf(d)).filter((it) => !isDivider(it)).length }));
  const perRow = Math.max(1, Math.floor(width / 2));
  const cell = (index: number): { x: number; y: number } => ({ x: (index % perRow) * 2, y: Math.floor(index / perRow) * 2 });
  const placedControls = sorted.map((it, i) => ({ ...it, ...cell(i) }));
  const rowsOf = new Map(placedControls.map((it) => [it.id, it.y]));
  const placedDividers = dividers.map(({ item, before }) => {
    const anchor = sorted[Math.min(before, sorted.length - 1)];
    const y = anchor ? (rowsOf.get(anchor.id) ?? 0) : 0;
    return { ...item, x: 0, y, w: width };
  });
  // The item order keeps every divider where the old order had it (stable output across runs).
  const byId = new Map([...placedControls, ...placedDividers].map((it) => [it.id, it]));
  const next = list.map((it) => byId.get(it.id) ?? it);
  const unchanged = next.every((it, i) => it.x === list[i]!.x && it.y === list[i]!.y && it.w === list[i]!.w);
  return unchanged ? board : { ...board, boards: { ...board.boards, [PANEL_BOARD_PAGE]: next } };
}
