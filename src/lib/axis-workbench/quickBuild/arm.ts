/**
 * Quick Build arm state machine (pure, M8b): one armed card at a time, a second arm swaps it, Escape
 * cancels, and a commit is once-only. The commit emits the EXISTING place op (`HistoryOp {kind:'place'}`)
 * the editor already records/runs — no second write path.
 */
import type { QuickBuildCardView } from './cards';
import type { QuickBuildSpot } from './placement';

export interface QuickBuildPlaceOp {
  kind: 'place';
  row: number;
  col: number;
  /** The instance's effect id (the card row's `page`). */
  blockId: number;
  /** The card label incl. instance ("Amp 1"). */
  display: string;
}

export interface QuickBuildArmState {
  /** The card waiting for a cell (null = idle). */
  card: QuickBuildCardView | null;
  /** True after a commit; the arm is spent and can never commit twice. */
  committed: boolean;
}

export const IDLE_QUICK_BUILD_ARM: QuickBuildArmState = { card: null, committed: false };

/** Arm a card (arming another swaps; the previous arm is dropped). */
export function armQuickBuildCard(state: QuickBuildArmState, card: QuickBuildCardView): QuickBuildArmState {
  return { card, committed: false };
}

/** Escape / outside press / closing the flyout. */
export function cancelQuickBuildArm(state: QuickBuildArmState): QuickBuildArmState {
  return state.card === null && !state.committed ? state : IDLE_QUICK_BUILD_ARM;
}

/** The op a valid spot commits; null when idle, spent, or the spot is invalid. */
export function quickBuildPlaceOp(state: QuickBuildArmState, spot: QuickBuildSpot): QuickBuildPlaceOp | null {
  if (!state.card || state.committed || !spot.valid) return null;
  return { kind: 'place', row: spot.row, col: spot.col, blockId: state.card.page + state.card.instance - 1, display: state.card.name };
}

/** Commit once: the returned state is spent (an idle arm stays idle). */
export function commitQuickBuildArm(state: QuickBuildArmState, spot: QuickBuildSpot): { state: QuickBuildArmState; op: QuickBuildPlaceOp | null } {
  const op = quickBuildPlaceOp(state, spot);
  if (!op) return { state, op: null };
  return { state: { card: null, committed: true }, op };
}
