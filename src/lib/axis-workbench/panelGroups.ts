// Quick Controls panel: "Group by block" (M16) — the panel's default mode, back after the board rework.
//
// In grouped mode the panel board MATERIALIZES its groups: one full-width labelled `hdiv` per block that has
// pins (or Quick Build favourites) on the panel, carrying the block's `group` marker, and the block's controls
// packed two per row in the band below it. The dividers are real board items — not something derived per
// render — so Arrange can select them, label them, drag them (a whole group moves) and persist them, exactly
// like a user divider. `syncPanelGroups` is the only builder and is idempotent; it keeps the user's own
// dividers (they split a band's parts) and the order the groups were sorted into.
//
// Bands: a band is a divider's row through the row before the next divider (auto or user); `panelBands`
// returns that partition, which is what a drag is clamped to. Pure (test/panelGroups.test.ts).
import {
  isControl,
  isDivider,
  locate,
  pageItems,
  writePage,
  type BeBoard,
  type BeControl,
  type BeDivider,
  type BeItem
} from '../blockEditor/boardModel';
import { PANEL_BOARD_PAGE, panelBlockKey, type PanelActionRegistry, type PanelPinRegistry } from './panelBoardModel';

/** The block a board control belongs to (`slug#instance`), from the pin / favourite registry; null when the
 *  panel does not know the key (a stray item: it is left outside the groups). */
export function panelItemGroup(key: string, pins: PanelPinRegistry, actions: PanelActionRegistry): string | null {
  const pin = pins[key];
  if (pin) return pin.blockKey;
  const action = actions[key];
  return action ? panelBlockKey(action.slug, action.instance) : null;
}

/** The display name a group's divider carries: a pin's block label (or the favourite's name); the block key
 *  itself when the panel has no label yet. */
export function panelGroupName(key: string, pins: PanelPinRegistry, actions: PanelActionRegistry): string {
  for (const pin of Object.values(pins)) if (pin.blockKey === key && pin.blockLabel.trim()) return pin.blockLabel.trim();
  for (const action of Object.values(actions)) {
    if (panelBlockKey(action.slug, action.instance) === key && action.label.trim()) return action.label.trim();
  }
  for (const pin of Object.values(pins)) if (pin.blockKey === key && pin.label.trim()) return pin.label.trim();
  return key;
}

/** The id of a block's auto divider — stable, so a re-sync keeps the item (selection and undo stay valid). */
export const panelGroupDividerId = (key: string): string => `pg:${key}`;

// ── bands (the clamp's partition) ─────────────────────────────────────────────────────────────────

export interface PanelBand {
  /** The divider on the band's top line (an auto group divider or a user divider); null above the first. */
  divider: BeDivider | null;
  /** The block the band belongs to (an auto divider); null for a user band. */
  group: string | null;
  /** First row of the band. */
  top: number;
  /** One past the band's last row (the next divider's row, or the content end). */
  bottom: number;
}

const isAutoDivider = (it: BeItem): it is BeDivider => isDivider(it) && it.kind === 'hdiv' && !!it.group;
const isUserDivider = (it: BeItem): it is BeDivider => isDivider(it) && it.kind === 'hdiv' && !it.group;

/** The row just below a page's controls (at least 1, so an empty page still has a band). */
function contentEnd(list: readonly BeItem[]): number {
  let end = 1;
  for (const it of list) if (isControl(it)) end = Math.max(end, it.y + Math.max(1, it.h));
  return end;
}

/** The panel page's bands in row order: each row belongs to exactly one band, and a band starts on a
 *  divider's line (the auto group divider or a user divider). */
export function panelBands(board: BeBoard, page: string = PANEL_BOARD_PAGE): PanelBand[] {
  const list = pageItems(board, page);
  const lines = list.filter((it): it is BeDivider => isDivider(it) && it.kind === 'hdiv').sort((a, b) => a.y - b.y || a.x - b.x);
  const end = contentEnd(list);
  const tops: { y: number; divider: BeDivider | null }[] = [];
  if (!lines.length || lines[0]!.y > 0) tops.push({ y: 0, divider: null });
  for (const d of lines) {
    const y = Math.max(0, d.y);
    if (!tops.some((t) => t.y === y)) tops.push({ y, divider: d });
  }
  return tops.map((t, i) => {
    const next = tops[i + 1]?.y ?? end;
    return { divider: t.divider, group: t.divider ? (t.divider.group ?? null) : null, top: t.y, bottom: Math.max(t.y + 1, next) };
  });
}

/** The band a row belongs to; null when the page has no band there. */
export function bandOf(bands: readonly PanelBand[], y: number): PanelBand | null {
  return bands.find((b) => y >= b.top && y < b.bottom) ?? null;
}

/**
 * Grouped Arrange: the allowed position of `itemId` at a candidate rect, or null when the move / resize
 * would leave its band (the caller shows the red ghost and drops nothing). A board without auto group
 * dividers is a free board: every in-page position is allowed. A band with no room left answers the tile's
 * own cell — a no-op, not a refusal (`panelBandFit` keeps the two apart). Dividers are not clamped here — an
 * auto divider drags its whole group (`movePanelGroup`).
 */
export function clampPanelDrag(board: BeBoard, itemId: string, x: number, y: number, w: number, h: number): { x: number; y: number } | null {
  const fit = panelBandFit(board, itemId, x, y, w, h);
  return fit.kind === 'refused' ? null : { x: fit.x, y: fit.y };
}

/**
 * The three answers a grouped position gets. They are kept apart because the two callers need different
 * things from them: a pointer / keyboard gesture treats `no-room` as a no-op at the tile's own cell, while a
 * size / view preset (which has already resolved its collisions over the whole page) can only accept
 * `allowed` — `no-room` means "this band cannot hold that result", so it must be refused like `refused`.
 */
export type PanelBandFit =
  /** Inside the item's own band (or on a board that is not grouped). */
  | { kind: 'allowed'; x: number; y: number }
  /** Outside the band, or nothing to clamp: the move / preset is refused. */
  | { kind: 'refused' }
  /** The band is shorter than the item itself, so it cannot move at all: the pointer gesture stays on the
   *  tile's own cell (a no-op); a preset must be refused, since any result leaves that band. */
  | { kind: 'no-room'; x: number; y: number };

export function panelBandFit(board: BeBoard, itemId: string, x: number, y: number, w: number, h: number): PanelBandFit {
  const found = locate(board, itemId);
  if (!found || isDivider(found.item)) return { kind: 'refused' };
  const bands = panelBands(board, found.page);
  if (!bands.some((b) => b.group !== null)) return { kind: 'allowed', x, y }; // not grouped: a free board
  const band = bandOf(bands, found.item.y);
  if (!band) return { kind: 'refused' };
  // A band shorter than the item itself (a user divider dragged onto a band's first row: see
  // `userDividerRowAllowed` below, or an older stored board) is "cannot move", not "nowhere": the drag
  // stays on the tile's own cell instead of freezing every position.
  if (band.bottom - band.top < found.item.h) return { kind: 'no-room', x: found.item.x, y: found.item.y };
  // only the band is clamped here; the page's own bounds are moveItem's business (the panel's width is
  // measured, not stored on the board)
  if (y < band.top || y + h > band.bottom) return { kind: 'refused' };
  return { kind: 'allowed', x, y };
}

/** The result of a size / view preset keeps the item inside the band it sits in now (the presets resolve
 *  collisions over the whole page, so they could otherwise jump a tile into the next block's band). */
export function panelItemStaysInBand(board: BeBoard, itemId: string, next: BeBoard): boolean {
  const found = locate(board, itemId);
  const moved = locate(next, itemId);
  if (!found || !moved || isDivider(found.item)) return true;
  if (!panelBands(board, found.page).some((b) => b.group !== null)) return true;
  // Only "allowed" is a validation of the preset's own position: a degenerate band's "stay" cell is the OLD
  // position, so it says nothing about where the preset put the item — refuse it (the toast) rather than let
  // a taller result resolve out of its band.
  return panelBandFit(board, itemId, moved.item.x, moved.item.y, moved.item.w, moved.item.h).kind === 'allowed';
}

/** May a USER divider be dropped on row `y`? Not on a block band's first row: that would leave the band
 *  just one row tall and freeze a two-row control (the controls start on the divider's own row). An auto
 *  divider is not checked here — it drags its whole band. */
export function userDividerRowAllowed(board: BeBoard, y: number, page: string = PANEL_BOARD_PAGE): boolean {
  return !pageItems(board, page)
    .filter(isAutoDivider)
    .some((d) => y === d.y + 1);
}

// ── groups (whole-band moves) ─────────────────────────────────────────────────────────────────────

export interface PanelGroupExtent {
  key: string;
  top: number;
  /** One past the group's last row (its next auto divider's row, or the content end). */
  bottom: number;
  /** Every item of the group: its auto divider, its controls and any user divider between them. */
  items: BeItem[];
}

/** The block groups on the page, in row order (what a group drag reorders). */
export function panelGroupExtents(board: BeBoard, page: string = PANEL_BOARD_PAGE): PanelGroupExtent[] {
  const list = pageItems(board, page);
  const dividers = list.filter(isAutoDivider).sort((a, b) => a.y - b.y || a.x - b.x);
  const end = contentEnd(list);
  return dividers.map((d, i) => {
    const top = d.y;
    const stop = Math.max(top + 1, i + 1 < dividers.length ? dividers[i + 1]!.y : end);
    const items = list.filter((it) => it.id === d.id || (it.y >= top && it.y < stop));
    return { key: d.group!, top, bottom: stop, items };
  });
}

/** The group order a drop at row `y` asks for: the number of groups whose middle the drop is below. */
export function groupDropIndex(board: BeBoard, y: number, page: string = PANEL_BOARD_PAGE): number {
  const groups = panelGroupExtents(board, page);
  let index = 0;
  for (const g of groups) {
    if (y > (g.top + g.bottom) / 2) index += 1;
    else break;
  }
  return Math.max(0, Math.min(groups.length - 1, index));
}

/**
 * Move a whole group (its auto divider, its controls, the user dividers inside it) to `toIndex` in the group
 * order, keeping every group's own height: the groups re-stack from the first group's row. A board without
 * that group is returned unchanged.
 */
export function movePanelGroup(board: BeBoard, groupKey: string, toIndex: number, page: string = PANEL_BOARD_PAGE): BeBoard {
  const groups = panelGroupExtents(board, page);
  const from = groups.findIndex((g) => g.key === groupKey);
  if (from < 0) return board;
  const to = Math.max(0, Math.min(groups.length - 1, Math.trunc(toIndex)));
  if (to === from) return board;
  const order = [...groups];
  const [moved] = order.splice(from, 1);
  order.splice(to, 0, moved!);
  const shift = new Map<string, number>();
  let cursor = groups[0]!.top;
  for (const g of order) {
    for (const it of g.items) shift.set(it.id, cursor + (it.y - g.top));
    cursor += g.bottom - g.top;
  }
  let changed = false;
  const next = pageItems(board, page).map((it) => {
    const y = shift.get(it.id);
    if (y == null || y === it.y) return it;
    changed = true;
    return { ...it, y };
  });
  return changed ? writePage(board, page, next) : board;
}

// ── materializing the groups (the one builder) ───────────────────────────────────────────────────

/** A block's controls: its pins in parameter order, favourites after them, ties by key. */
function orderControls(items: readonly BeControl[], pins: PanelPinRegistry, actions: PanelActionRegistry): BeControl[] {
  const rank = (it: BeControl): [number, number, string, string] => {
    const pin = pins[it.key];
    if (pin) return [0, pin.paramId, it.key, it.id];
    const action = actions[it.key];
    return action ? [1, 0, it.key, it.id] : [2, 0, it.key, it.id];
  };
  return [...items].sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    return ra[0] - rb[0] || ra[1] - rb[1] || ra[2].localeCompare(rb[2]) || ra[3].localeCompare(rb[3]);
  });
}

/** Pack one part in reading order, two pins per row: a knob is 2 cells wide, so two share a row (one per
 *  row on a 2..3 cell page) and anything wider takes its own room. Returns the placed items and the part's
 *  end row. */
function packPart(items: readonly BeControl[], cols: number, top: number): { items: BeControl[]; rows: number } {
  const out: BeControl[] = [];
  let y = top;
  let x = 0;
  let rowH = 0;
  for (const it of items) {
    const w = Math.min(it.w, cols);
    if (x > 0 && x + w > cols) {
      y += Math.max(1, rowH);
      x = 0;
      rowH = 0;
    }
    out.push({ ...it, x, y, w, h: it.h });
    x += Math.max(2, w);
    rowH = Math.max(rowH, it.h);
  }
  return { items: out, rows: out.length ? y + Math.max(1, rowH) : y };
}

/**
 * Materialize the panel's block groups on its page: one full-width, labelled auto divider per block that has
 * controls on the board, its controls packed two per row inside the band, and every user divider kept where
 * its control part puts it. The group order follows the auto dividers already on the board (so an order the
 * user sorted survives), new blocks append in board order, and a block whose last control is gone loses its
 * divider.
 *
 * Idempotent: syncing a synced board returns the same board reference.
 */
export function syncPanelGroups(
  board: BeBoard,
  pins: PanelPinRegistry,
  actions: PanelActionRegistry,
  names: (groupKey: string) => string,
  cols: number,
  page: string = PANEL_BOARD_PAGE
): BeBoard {
  const list = pageItems(board, page);
  const width = Math.max(2, Math.min(24, Math.trunc(cols) || 2));
  const controls = list.filter(isControl);
  const users = list.filter(isUserDivider).sort((a, b) => a.y - b.y || a.x - b.x);

  // group order: the auto dividers' rows first (a user's own sorting), then unseen blocks in board order
  const autoDividers = list.filter(isAutoDivider);
  const order: string[] = [];
  for (const d of [...autoDividers].sort((a, b) => a.y - b.y)) if (d.group && !order.includes(d.group)) order.push(d.group);
  const topOf = new Map<string, number>();
  for (const c of controls) {
    const k = panelItemGroup(c.key, pins, actions);
    if (!k) continue;
    if (!order.includes(k)) order.push(k);
    topOf.set(k, Math.min(topOf.get(k) ?? c.y, c.y));
  }

  const autoYs = autoDividers.map((d) => d.y).sort((a, b) => a - b);
  const end = contentEnd(list);
  const out: BeItem[] = [];
  const involved = new Set<string>();
  // User dividers dragged ABOVE the first group or BELOW the last control are outside every band: keep
  // them (and their relative row) instead of dropping them on the next sync.
  const firstTop = order.length ? Math.min(...[...autoYs, ...topOf.values()]) : end;
  const aboveUsers = order.length ? users.filter((d) => d.y < firstTop) : [];
  const belowUsers = order.length ? users.filter((d) => d.y >= end) : [];
  for (const d of aboveUsers) out.push({ ...d, x: 0, y: Math.max(0, d.y), w: width, h: 0 });
  let row = aboveUsers.length ? firstTop : 0;
  for (const key of order) {
    const mine = controls.filter((c) => panelItemGroup(c.key, pins, actions) === key);
    if (!mine.length) continue; // the last pin left: no divider either
    involved.add(key);
    const previous = autoDividers.find((d) => d.group === key);
    const groupTop = Math.min(previous?.y ?? Infinity, topOf.get(key) ?? 0);
    // the group's current end: the next group's divider row or its first control row, whichever comes first
    const groupBottom = Math.min(end, ...[...autoYs, ...topOf.values()].filter((y) => y > groupTop));
    const inside = users.filter((d) => d.y >= groupTop && d.y < groupBottom);
    // a control's part: the number of user dividers on or above its row (a divider sits on the row's top)
    const parts: BeControl[][] = Array.from({ length: inside.length + 1 }, () => []);
    for (const c of orderControls(mine, pins, actions)) {
      const index = inside.filter((d) => d.y <= c.y).length;
      parts[Math.min(index, inside.length)]!.push(c);
    }
    out.push({
      id: previous?.id ?? panelGroupDividerId(key),
      kind: 'hdiv',
      x: 0,
      y: row,
      w: width,
      h: 0,
      // a rename survives a pin / width change: the divider already existed, so its label is the user's
      label: previous?.label ?? names(key),
      group: key
    });
    let partRow = row;
    for (let i = 0; i < parts.length; i++) {
      const packed = packPart(parts[i]!, width, partRow);
      out.push(...packed.items);
      partRow = packed.rows;
      const divider = inside[i];
      if (divider) out.push({ ...divider, x: 0, y: partRow, w: width, h: 0 });
    }
    row = partRow;
  }
  // controls the panel cannot place in a block keep their place after the groups
  const unmatched = controls.filter((c) => !involved.has(panelItemGroup(c.key, pins, actions) ?? ''));
  if (unmatched.length) {
    const packed = packPart(orderControls(unmatched, pins, actions), width, row);
    out.push(...packed.items);
    row = packed.rows;
  }
  // below the last control: the same relative row (the content end does not include dividers, so a
  // second sync lands on the same rows again)
  const tailTop = Math.max(row, end);
  for (const d of belowUsers) out.push({ ...d, x: 0, y: tailTop + (d.y - end), w: width, h: 0 });

  // unchanged? (the same items with the same geometry: no write, and the stored order is left alone)
  const same =
    list.length === out.length &&
    out.every((it) => {
      const old = list.find((o) => o.id === it.id);
      if (!old || isDivider(old) !== isDivider(it) || old.x !== it.x || old.y !== it.y || old.w !== it.w || old.h !== it.h) return false;
      if (!isDivider(it) || !isDivider(old)) return true;
      return (it.label ?? '') === (old.label ?? '') && (it.group ?? '') === (old.group ?? '');
    });
  return same ? board : writePage(board, page, out);
}
