/**
 * Quick Build app state (M8b): the flyout's open flag, the cards, the armed card / placement session and
 * the drag preview. The pure rules live in `axis-workbench/quickBuild/*`; this file is the thin DOM/app glue
 * around the existing write path (`editor.place`) and the workbench cell-placement session.
 */
import { editor } from './editor.svelte';
import { forgefx } from './forgefx';
import {
  quickBuildCards,
  type QuickBuildCardView,
} from './axis-workbench/quickBuild/cards';
import { cellPlacementSpotAt } from './axis-workbench/quickBuild/placement';
import { quickBuildDropAt, type QuickBuildCellKind, type QuickBuildDrop } from './axis-workbench/quickBuild/drop';
import { catalogSignature, cellFromIdx, isOccupied, needsCatalogRefresh, occupancyKeys, quickBuildSessionPlan } from './axis-workbench/quickBuild/session';
import { QUICK_BUILD_DRAG_MIME, favoriteArmPlan, favoriteCard, type BlockFavoriteState } from './axis-workbench/quickBuild/favorites';
export { QUICK_BUILD_DRAG_MIME } from './axis-workbench/quickBuild/favorites';
import {
  IDLE_QUICK_BUILD_ARM,
  armQuickBuildCard,
  cancelQuickBuildArm,
  commitQuickBuildArm,
  type QuickBuildArmState
} from './axis-workbench/quickBuild/arm';
import { beginPlacement, type PlacementEndReason } from './workbench/svelte/placementSession';
import type { PlacementSpot } from './workbench/svelte/placement';

export interface QuickBuildPreview {
  row: number;
  col: number;
  valid: boolean;
}

/** Drag MIME of a Quick Build card — the single definition lives in quickBuild/favorites.ts. */

const cellId = (row: number, col: number): string => `cell:${row},${col}`;

class QuickBuildStore {
  /** The flyout is open. */
  open = $state(false);
  /** The ordered cards (unloaded until the flyout/panel first opens). */
  cards = $state<QuickBuildCardView[]>([]);
  loading = $state(false);
  error = $state<string | null>(null);
  /** The armed card / spent arm. */
  arm = $state<QuickBuildArmState>(IDLE_QUICK_BUILD_ARM);
  /** The cell under a card drag (SignalGrid renders it with the converter's preview). */
  preview = $state<QuickBuildPreview | null>(null);
  /** A Quick Build (or favourite) drag is in flight: the flyout stays mounted but lets events through. */
  dragging = $state(false);
  #end: (() => void) | null = null;
  #dragging: QuickBuildCardView | null = null;
  /** A favourite drag that started before the catalog was loaded — armed when `ensure()` resolves. */
  #pendingFavorite: BlockFavoriteState | null = null;
  /** Window listeners that clear a lost drag (source removed, tab switch, Escape); armed only while dragging. */
  #disarmDrag: (() => void) | null = null;
  /** The `${conn.state}:${modelId}` the cached cards belong to (reconnect/device swap re-latches). */
  #loadedFor = '';

  /** Open the flyout (loads the cards once). */
  async openFlyout(): Promise<void> {
    // Defensive: a drag that lost its end event must not leave the scrim/cards pointer-events:none.
    this.#clearDrag();
    this.open = true;
    await this.ensure();
  }

  /** Load the catalog when empty or when the connection/model changed since the last fetch. */
  async ensure(): Promise<void> {
    const signature = catalogSignature(editor.conn.state, editor.detected?.modelId);
    if (needsCatalogRefresh(this.cards.length, this.#loadedFor, signature)) await this.refresh();
  }

  close(): void {
    this.open = false;
    this.cancelArm();
  }

  async refresh(): Promise<void> {
    this.loading = true;
    this.error = null;
    try {
      const blocks = await forgefx.blocks();
      this.cards = quickBuildCards(blocks, editor.layout.cells);
      this.#loadedFor = catalogSignature(editor.conn.state, editor.detected?.modelId);
    } catch {
      this.error = 'Could not load the block catalog.';
    } finally {
      this.loading = false;
    }
  }

  /**
   * Card click: a present card focuses its own grid cell; an available card CLOSES the flyout (so the grid is
   * uncovered and clickable) and arms a cell placement. `pointer` keeps the double-click echo guard armed.
   */
  pick(card: QuickBuildCardView, pointer?: { x: number; y: number }): void {
    if (card.state === 'present' && card.presentCell) {
      editor.selectCellOnDevice(card.presentCell.row, card.presentCell.col);
      return;
    }
    this.cancelArm();
    this.open = false;
    this.arm = armQuickBuildCard(this.arm, card);
    void this.#startPlacement(card, pointer);
  }

  /** A favourite click/drag: arm the same placement path as a flyout card (no flyout involved). */
  async armBlock(state: BlockFavoriteState, pointer?: { x: number; y: number }): Promise<void> {
    await this.ensure();
    const plan = favoriteArmPlan(state, this.cards);
    if (!plan) {
      this.error = 'That block is not available on this device.';
      editor.showToast(this.error);
      return;
    }
    this.pick(plan.card, pointer);
  }

  /** Drag from a favourite: reuse the Quick Build drag session (preview + drop on the grid). The catalog may
   *  still be loading when the HTML5 drag starts, so the session arms as soon as it lands — unless the drag
   *  already ended (`dragend` / `drop` / blur) while the read was in flight. */
  startFavoriteDrag(state: BlockFavoriteState): void {
    const card = favoriteCard(state, this.cards);
    if (card) {
      this.startDrag(card);
      return;
    }
    this.#pendingFavorite = state;
    this.dragging = true;
    this.preview = null;
    this.#armDragSafety();
    void this.ensure().finally(() => {
      const pending = this.#pendingFavorite;
      this.#pendingFavorite = null;
      if (!pending || !this.dragging) return; // the drag ended before the catalog landed
      const retried = favoriteCard(pending, this.cards);
      if (retried) this.startDrag(retried);
      else this.#clearDrag();
    });
  }

  cancelArm(): void {
    this.arm = cancelQuickBuildArm(this.arm);
    this.#end?.();
    this.#end = null;
  }

  async #startPlacement(card: QuickBuildCardView, pointer?: { x: number; y: number }): Promise<void> {
    const { axisWorkbenchController } = await import('./axis-workbench/axisWorkbenchStore.svelte');
    // The flyout closes on pick: let Svelte remove the scrim before measuring the grid's cells.
    const { tick } = await import('svelte');
    await tick();
    const rows = editor.layout.rows;
    const cols = editor.layout.cols;
    const keys = occupancyKeys([...editor.layout.cells, ...editor.layout.shunts]);
    const plan = quickBuildSessionPlan(card, rows, cols, (row, col) => isOccupied(keys, row, col));
    const spots: PlacementSpot[] = [];
    for (const cell of document.querySelectorAll<HTMLElement>('.cell[data-idx]')) {
      const ref = cellFromIdx(cell.dataset.idx);
      if (!ref) continue;
      const spot = plan.spots.find((candidate) => candidate.row === ref.row && candidate.col === ref.col);
      if (!spot) continue;
      const rect = cell.getBoundingClientRect();
      spots.push({ id: cellId(ref.row, ref.col), kind: 'cell', rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height }, label: `${card.name} → r${ref.row + 1}c${ref.col + 1}`, cell: ref, invalid: !spot.valid });
    }
    if (!spots.length) return;
    // Rects for empty cells (the grid renders `<button class="cell empty">`); a missing one just isn't a spot.
    this.#end = beginPlacement({
      controller: axisWorkbenchController,
      kind: 'cell',
      label: plan.label,
      spots,
      ...(pointer ? { pointer } : {}),
      // Re-derive the cell from the CLICK (the rects were measured at arm time; a scroll moves the grid).
      commitCell: (cell, at) => {
        const hit = this.#cellAtPoint(at);
        return this.commit(card, hit?.row ?? cell.row, hit?.col ?? cell.col);
      },
      onEnd: (reason: PlacementEndReason) => {
        if (reason !== 'commit') this.arm = cancelQuickBuildArm(this.arm);
        this.#end = null;
      }
    });
  }

  #cellAtPoint(at: { x: number; y: number } | null): { row: number; col: number } | null {
    if (!at || typeof document === 'undefined') return null;
    const el = document.elementFromPoint(at.x, at.y)?.closest?.('[data-idx]') as HTMLElement | null;
    return cellFromIdx(el?.dataset.idx);
  }

  /** Commit the armed card at a valid cell through the existing place path (history op + placeCell). */
  commit(card: QuickBuildCardView, row: number, col: number): boolean {
    const keys = occupancyKeys([...editor.layout.cells, ...editor.layout.shunts]);
    const spot = cellPlacementSpotAt(editor.layout.rows, editor.layout.cols, (rr, cc) => isOccupied(keys, rr, cc), row, col);
    const result = commitQuickBuildArm({ ...this.arm, card }, spot);
    if (!result.op) return false;
    void editor.place(result.op.row, result.op.col, result.op.blockId, result.op.display).finally(() => void this.refresh());
    this.arm = result.state;
    this.preview = null;
    return true;
  }

  /** Drag-out: keep the flyout MOUNTED (removing the drag source cancels Chromium's HTML5 drag) and make
   *  its scrim/card pointer-events:none until the drag ends, so `dragover` reaches the grid. */
  startDrag(card: QuickBuildCardView): void {
    this.#dragging = card;
    this.dragging = true;
    this.preview = null;
    this.#armDragSafety();
  }

  #armDragSafety(): void {
    if (this.#disarmDrag || typeof window === 'undefined') return;
    const clear = (): void => this.endDrag();
    window.addEventListener('dragend', clear);
    window.addEventListener('drop', clear);
    window.addEventListener('blur', clear);
    this.#disarmDrag = () => {
      window.removeEventListener('dragend', clear);
      window.removeEventListener('drop', clear);
      window.removeEventListener('blur', clear);
    };
  }

  #clearDrag(): void {
    this.#disarmDrag?.();
    this.#disarmDrag = null;
    this.#dragging = null;
    this.#pendingFavorite = null;
    this.dragging = false;
    this.preview = null;
  }

  hoverCell(row: number, col: number | null): void {
    if (!this.#dragging) return;
    this.pointerHover(row < 0 ? null : row, col);
  }

  // ── pointer drag (M12 sidecar) ──
  // The sidecar drags with pointer capture (no HTML5 drag): the grid preview and the drop use the same
  // per-cell rule. A shunt is a VALID target (the grid's `place` replaces it in one undoable step).
  #kindAt = (row: number, col: number): QuickBuildCellKind => {
    if (editor.layout.cells.some((cell) => cell.row === row && cell.col === col)) return 'block';
    if (editor.layout.shunts.some((cell) => cell.row === row && cell.col === col)) return 'shunt';
    return 'empty';
  };

  /** The sidecar's drop verdict for one cell (empty | shunt | occupied | out-of-range). */
  dropTargetAt(row: number, col: number): QuickBuildDrop {
    return quickBuildDropAt(editor.layout.rows, editor.layout.cols, this.#kindAt, row, col);
  }

  /** Pointer drag hovering a cell (null = left the grid): show the grid's ＋/✕ preview. */
  pointerHover(row: number | null, col: number | null): void {
    if (row == null || col == null) {
      this.preview = null;
      return;
    }
    this.preview = { row, col, valid: this.dropTargetAt(row, col).valid };
  }

  /**
   * Pointer drop: place on an empty cell or REPLACE a shunt (same `editor.place` path, one undo step).
   * An occupied block cell / off-grid point is refused with a toast. The sidecar stays OPEN so the next
   * drag can follow immediately — never close it here.
   */
  pointerDrop(card: QuickBuildCardView, row: number, col: number): boolean {
    // a drag supersedes any click-armed card, exactly like `pick()` does
    this.cancelArm();
    const target = this.dropTargetAt(row, col);
    this.preview = null;
    if (!target.valid) {
      editor.showToast(
        target.reason === 'out-of-range' ? 'Drop the block on a grid cell' : 'That cell already holds a block',
        'var(--danger)'
      );
      return false;
    }
    void editor.place(row, col, card.page + card.instance - 1, card.name).finally(() => void this.refresh());
    return true;
  }

  /** Drop-out (HTML5 drag, favourites): commit on an empty cell or a shunt; anything else cancels silently. */
  drop(row: number, col: number): void {
    const card = this.#dragging;
    this.#clearDrag();
    if (!card) return;
    if (!this.dropTargetAt(row, col).valid) return;
    void editor.place(row, col, card.page + card.instance - 1, card.name).finally(() => void this.refresh());
  }

  endDrag(): void {
    // A lost/ended HTML5 drag only clears the drag state. A drag or drop somewhere else never closes the
    // sidecar (only ✕ / Esc / a click outside it do).
    this.#clearDrag();
  }
}

export const quickBuild = new QuickBuildStore();
