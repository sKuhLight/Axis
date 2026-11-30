// Converting the panel's transport widgets into board items (M11 B1). The Quick Controls panel used to render
// `axis.paramControl` / `axis.blockFavorite` / `axis.divider` widgets through its own flow; the board takes
// over, so those widgets become board items ONCE and the widgets are removed. The conversion is idempotent:
// running it again over the same widgets changes nothing (the item/registry entry already exists), and a board
// that already holds the item is left exactly as it is. Pure (panelTransport.test.ts).
import type { WidgetInstance } from '../workbench';
import { isDivider, type BeBoard, type BeItem } from '../blockEditor/boardModel';
import { customPanelTileInfo } from './customPanelTiles';
import { favoriteState } from './quickBuild/favorites';
import {
  PANEL_BOARD_PAGE,
  PANEL_BOARD_VARIANT,
  PANEL_LEGACY_COLS,
  panelActionKey,
  panelBlockKey,
  isPanelPinKind,
  panelPinKey,
  panelPinViews,
  sanitizePanelActions,
  sanitizePanelPins,
  type PanelActionRegistry,
  type PanelPin,
  type PanelPinKind,
  type PanelPinRegistry
} from './panelBoardModel';
import type { BeView } from '../blockEditor/boardModel';

/** What the caller knows about a pinned widget's block right now (null = not readable, the pin stays). */
export interface PanelPinResolution {
  slug: string;
  instance: number;
  /** Live kind of the parameter (a block type change can turn a knob into an enum). */
  kind?: PanelPinKind;
  /** Live parameter label. */
  label?: string;
  /** Live block name. */
  blockLabel?: string;
  color?: string;
  views?: readonly BeView[];
}

export type PanelPinResolver = (widget: WidgetInstance, effectId: number, paramId: number) => PanelPinResolution | null;

/** The persisted panel state fields the conversion reads (a `panel.state` object). */
export interface PanelPersistedState {
  board?: unknown;
  pins?: unknown;
  actions?: unknown;
  cols?: unknown;
}

export interface ConvertPanelInput {
  /** The panel's persisted state (`board`, `pins`, `actions`, `cols`). */
  state: PanelPersistedState | undefined;
  /** The widgets currently in the panel's zone, in zone order. */
  widgets: readonly WidgetInstance[];
  /** Resolve a pinned widget's block (and live kind/label). Absent: every pin stays unresolved. */
  resolve?: PanelPinResolver;
}

export interface ConvertPanelResult {
  /** The board/pins/actions changed: the caller must persist them (and remove the converted widgets). */
  changed: boolean;
  /** The board to render (a fresh one-page board when the panel had none). */
  board: BeBoard;
  pins: PanelPinRegistry;
  actions: PanelActionRegistry;
  /** Widget ids that are represented on the board and must be removed from the document. */
  removeWidgetIds: string[];
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** The panel's board, or a fresh one-page board (idempotent: an existing board is returned as it is). */
export function readPanelBoard(raw: unknown): BeBoard {
  if (isObject(raw) && raw.v === 2 && Array.isArray(raw.pageOrder) && isObject(raw.boards)) return raw as unknown as BeBoard;
  return { v: 2, pageOrder: [PANEL_BOARD_PAGE], page: PANEL_BOARD_PAGE, variantSig: PANEL_BOARD_VARIANT, boards: { [PANEL_BOARD_PAGE]: [] } };
}

const target = (widget: WidgetInstance): Record<string, unknown> => (widget.binding?.target as Record<string, unknown> | undefined) ?? {};

/** A transport widget's own kind (when it carries one): the widget's own kind wins over the 'cont' default
 *  until the block is readable again. */
function customPanelKind(widget: WidgetInstance): PanelPinKind | null {
  const state = widget.state as Record<string, unknown> | undefined;
  const kind = state?.kind;
  return isPanelPinKind(kind) ? kind : null;
}

/** The pinned parameter a widget carries (null for anything else). */
function pinnedIds(widget: WidgetInstance): { effectId: number; paramId: number } | null {
  if (widget.type !== 'axis.paramControl') return null;
  const t = target(widget);
  const effectId = typeof t.effectId === 'number' ? t.effectId : typeof t.eid === 'number' ? t.eid : null;
  const paramId = typeof t.paramId === 'number' ? t.paramId : typeof t.pid === 'number' ? t.pid : null;
  return effectId == null || paramId == null ? null : { effectId, paramId };
}

/**
 * Turn the panel's transport widgets into board items:
 * - `axis.paramControl` -> a control item (`k|e<blockKey>:<paramId>`) plus its pin registry entry; a pin whose
 *   block cannot be resolved right now keeps a `eid:<n>` block key, its last label and its kind;
 * - `axis.blockFavorite` -> an action item (`s<slug>#<instance>`) carrying the favourite;
 * - `axis.divider` -> an `hdiv` on the row its order index fell on (0-based, from the widget order).
 * Existing items are never moved or rewritten; converting twice changes nothing.
 */
export function convertPanelWidgets(input: ConvertPanelInput): ConvertPanelResult {
  const state = input.state ?? {};
  const pins = sanitizePanelPins(state.pins);
  const actions = sanitizePanelActions(state.actions);
  const source = readPanelBoard(state.board);
  const cols = Math.max(2, Math.min(24, typeof state.cols === 'number' && Number.isFinite(state.cols) ? Math.trunc(state.cols) : PANEL_LEGACY_COLS));
  const list: BeItem[] = [...(source.boards[PANEL_BOARD_PAGE] ?? [])];
  const keys = new Set(list.flatMap((it) => (isDivider(it) ? [] : [it.key])));
  const ids = new Set(list.map((it) => it.id));
  const removeWidgetIds: string[] = [];
  let added = 0;
  /** Controls never go above a divider that was placed in this pass (it heads the block after it). */
  let floor = 0;
  /** The first free 2x2 spot on the legacy grid (left to right, top to bottom), so consecutive drops FILL a
   *  row instead of each starting a new one; below the content when everything is taken. */
  const freeSpot = (): { x: number; y: number } => {
    const bottom = list.reduce((n, it) => Math.max(n, it.y + Math.max(1, it.h)), 0);
    const taken = (x: number, y: number): boolean =>
      list.some((it) => !isDivider(it) && x < it.x + it.w && x + 2 > it.x && y < it.y + Math.max(1, it.h) && y + 2 > it.y);
    for (let y = floor; y <= bottom + 3; y += 2) {
      for (let x = 0; x + 2 <= cols; x += 2) if (!taken(x, y)) return { x, y };
    }
    const y = Math.max(floor, bottom + (bottom % 2));
    return { x: 0, y };
  };
  const place = (): { x: number; y: number } => freeSpot();

  for (const widget of input.widgets) {
    // A favourite: one action tile per block instance (the old duplicate rule).
    if (widget.type === 'axis.blockFavorite') {
      const fav = favoriteState(widget.state);
      removeWidgetIds.push(widget.id);
      if (!fav.slug) continue;
      const key = panelActionKey(fav.slug, fav.instance);
      if (keys.has(key)) continue;
      if (!actions[key]) actions[key] = { key, slug: fav.slug, instance: fav.instance, label: fav.label || `${fav.slug} ${fav.instance}` };
      keys.add(key);
      const at = place();
      const id = `fav:${key.slice(1)}`;
      if (!ids.has(id)) {
        list.push({ id, key, view: 'action', x: at.x, y: at.y, w: 2, h: 2, slug: fav.slug });
        ids.add(id);
        added++;
      }
      continue;
    }

    // A user divider: a board band on the row of the control that follows it (its order index in the zone).
    if (widget.type === 'axis.divider') {
      removeWidgetIds.push(widget.id);
      if (ids.has(widget.id)) continue;
      const spot = freeSpot();
      // a divider that would cut a row in half starts the next one; the controls after it stay below the line
      const y = spot.x > 0 ? spot.y + 2 : spot.y;
      floor = y;
      const label = typeof widget.state?.label === 'string' ? widget.state.label : '';
      list.push({ id: widget.id, kind: 'hdiv', x: 0, y, w: cols, h: 0, ...(label ? { label } : {}) });
      ids.add(widget.id);
      added++;
      continue;
    }

    const idsOf = pinnedIds(widget);
    if (!idsOf) continue; // not a transport widget: another zone / a foreign widget stays a widget
    removeWidgetIds.push(widget.id);
    const { effectId, paramId } = idsOf;
    const info = customPanelTileInfo(widget);
    const resolved = input.resolve?.(widget, effectId, paramId) ?? null;
    const blockKey = resolved ? panelBlockKey(resolved.slug, resolved.instance) : `eid:${effectId}`;
    const widgetKind = customPanelKind(widget);
    const kind: PanelPinKind = resolved?.kind ?? widgetKind ?? 'cont';
    const key = panelPinKey(kind, blockKey, paramId);
    const known = pins[key];
    if (!known) {
      pins[key] = {
        key,
        blockKey,
        slug: resolved?.slug ?? '',
        instance: resolved?.instance ?? 0,
        effectId,
        paramId,
        kind,
        label: resolved?.label ?? info.label,
        blockLabel: resolved?.blockLabel ?? info.blockLabel,
        ...(resolved?.color ?? info.color ? { color: resolved?.color ?? info.color } : {}),
        views: [...(resolved?.views ?? panelPinViews(kind))]
      };
    }
    if (keys.has(key)) continue;
    keys.add(key);
    const at = place();
    const id = `pin:${blockKey}:${paramId}`;
    if (ids.has(id)) continue;
    // The view is the pin's own (a stored tile keeps what it showed).
    const pin: PanelPin = pins[key]!;
    list.push({ id, key, view: pin.views[0] ?? 'knob', x: at.x, y: at.y, w: 2, h: 2, effectId, paramId, ...(pin.slug ? { slug: pin.slug } : {}) });
    ids.add(id);
    added++;
  }

  const board: BeBoard = added
    ? { ...source, pageOrder: source.pageOrder.includes(PANEL_BOARD_PAGE) ? source.pageOrder : [PANEL_BOARD_PAGE, ...source.pageOrder], page: PANEL_BOARD_PAGE, boards: { ...source.boards, [PANEL_BOARD_PAGE]: list } }
    : source;
  return { changed: added > 0, board, pins, actions, removeWidgetIds };
}

/** True when the widget is one the board takes over (so a caller can tell pending transports apart). */
export function isPanelTransportWidget(widget: WidgetInstance): boolean {
  return widget.type === 'axis.paramControl' || widget.type === 'axis.blockFavorite' || widget.type === 'axis.divider';
}
