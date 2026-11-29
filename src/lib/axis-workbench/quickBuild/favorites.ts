/**
 * Block favourites (M8c, pure): the widget state a Quick Build drop creates, the duplicate rule, the
 * `widget.add` command, and the arm plan a favourite click uses. No DOM, no store.
 */
import type { WidgetZoneId, WorkbenchCommand } from '../../workbench';
import type { QuickBuildCardView } from './cards';

export const BLOCK_FAVORITE_TYPE = 'axis.blockFavorite';
/** The ONE Quick Build drag MIME (the store re-exports it; the flyout, widget, panel, SignalGrid use it). */
export const QUICK_BUILD_DRAG_MIME = 'application/x-axis-quick-build';

export interface BlockFavoriteState {
  slug: string;
  /** 1-based instance. */
  instance: number;
  /** The card label ("Amp 2"). */
  label: string;
}

const clean = (value: unknown, fallback: string): string => (typeof value === 'string' && value.trim() ? value.trim() : fallback);

/** Parse the drag payload (`{slug, instance, label}` JSON, or the legacy `slug:instance`). Null = not a card. */
export function favoriteFromPayload(text: string | null | undefined): BlockFavoriteState | null {
  if (!text) return null;
  try {
    const parsed = JSON.parse(text) as Partial<BlockFavoriteState>;
    const slug = clean(parsed.slug, '');
    const instance = Number(parsed.instance);
    if (!slug || !Number.isInteger(instance) || instance < 1) return null;
    return { slug, instance, label: clean(parsed.label, `${slug} ${instance}`) };
  } catch {
    const [slug = '', instance = ''] = String(text).split(':');
    const n = Number(instance);
    if (!slug.trim() || !Number.isInteger(n) || n < 1) return null;
    return { slug: slug.trim(), instance: n, label: `${slug.trim()} ${n}` };
  }
}

/** Normalise a persisted state (empty slug = the disabled/empty card). */
export function favoriteState(state: Record<string, unknown> | undefined): BlockFavoriteState {
  const slug = clean(state?.slug, '');
  const instance = Number(state?.instance);
  const n = Number.isInteger(instance) && instance > 0 ? instance : 1;
  return { slug, instance: n, label: clean(state?.label, slug ? `${slug} ${n}` : '') };
}

/** The id of an existing favourite of the SAME slug+instance (the duplicate rule focuses it). */
export function findFavoriteWidget(widgets: readonly { id: string; type: string; state?: Record<string, unknown> }[], slug: string, instance: number): string | null {
  for (const widget of widgets) {
    if (widget.type !== BLOCK_FAVORITE_TYPE) continue;
    const state = favoriteState(widget.state);
    if (state.slug === slug && state.instance === instance) return widget.id;
  }
  return null;
}

/** A collision-free id from ALL layout widget ids (hidden included). */
export function nextFavoriteWidgetId(existingIds: readonly string[]): string {
  const used = new Set(existingIds);
  let n = 1;
  while (used.has(`axis.favorite.${n}`)) n += 1;
  return `axis.favorite.${n}`;
}

/** Add the favourite at a widget-order index of a panel zone. */
export function addFavoriteCommands(zone: WidgetZoneId, index: number, state: BlockFavoriteState, existingIds: readonly string[]): WorkbenchCommand[] {
  return [{
    type: 'widget.add',
    zone,
    index,
    widget: {
      id: nextFavoriteWidgetId(existingIds),
      type: BLOCK_FAVORITE_TYPE,
      zone,
      order: index,
      size: 'default',
      state: { ...state }
    }
  }];
}

/** The catalog card a favourite points at (null when the device does not have that block). */
export function favoriteCard(state: BlockFavoriteState, cards: readonly QuickBuildCardView[]): QuickBuildCardView | null {
  return cards.find((card) => card.slug === state.slug && card.instance === state.instance) ?? null;
}

/** A favourite click's arm plan: the catalog card + the instance's server effect id (null = not on this device). */
export function favoriteArmPlan(state: BlockFavoriteState, cards: readonly QuickBuildCardView[]): { card: QuickBuildCardView; blockId: number } | null {
  const card = favoriteCard(state, cards);
  return card ? { card, blockId: card.page + card.instance - 1 } : null;
}

export interface FavoriteWidgetRef {
  id: string;
  type: string;
  zone: string;
  state?: Record<string, unknown>;
}

export type FavoriteDropPlan =
  | { kind: 'focus'; id: string; move: boolean }
  | { kind: 'add'; state: BlockFavoriteState };

/**
 * What a favourite drop does, over ALL layout widgets (hidden and other zones included):
 * - malformed payload → null (nothing added);
 * - an existing slug+instance → focus it, moving/unhiding it into the panel when it is not there;
 * - otherwise → add a new favourite at the drop index.
 */
export function favoriteDropPlan(text: string | null | undefined, widgets: readonly FavoriteWidgetRef[], zone: string): FavoriteDropPlan | null {
  const state = favoriteFromPayload(text);
  if (!state) return null;
  const existing = widgets.find((widget) => widget.type === BLOCK_FAVORITE_TYPE && (() => {
    const candidate = favoriteState(widget.state);
    return candidate.slug === state.slug && candidate.instance === state.instance;
  })());
  if (existing) return { kind: 'focus', id: existing.id, move: existing.zone !== zone };
  return { kind: 'add', state };
}
