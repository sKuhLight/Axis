/**
 * Quick Build store pieces that need no DOM (M8b): occupancy derivation, the placement session plan,
 * the `/blocks` catalog latch, and the `data-idx` cell parsing. The store keeps the reactive state; these
 * functions are unit-tested in the node environment.
 */
import type { QuickBuildCardView } from './cards';
import type { QuickBuildSpot } from './placement';

export interface QuickBuildGridRef {
  row: number;
  col: number;
}

/** Occupancy keys ("r,c") of the placed cells and shunts. */
export function occupancyKeys(entries: readonly QuickBuildGridRef[]): Set<string> {
  return new Set(entries.map((entry) => `${entry.row},${entry.col}`));
}

/** True when (row, col) is taken (a block or a shunt). */
export function isOccupied(keys: ReadonlySet<string>, row: number, col: number): boolean {
  return keys.has(`${row},${col}`);
}

/** The label + spot validity for arming `card` on a rows×cols grid. */
export function quickBuildSessionPlan(
  card: QuickBuildCardView,
  rows: number,
  cols: number,
  occupied: (row: number, col: number) => boolean
): { label: string; spots: QuickBuildSpot[] } {
  const spots: QuickBuildSpot[] = [];
  for (let row = 0; row < Math.max(0, rows); row += 1) {
    for (let col = 0; col < Math.max(0, cols); col += 1) {
      const taken = occupied(row, col);
      spots.push({ row, col, valid: !taken, reason: taken ? 'occupied' : 'empty' });
    }
  }
  return { label: `Place ${card.name}`, spots };
}

/** The connection/model signature the `/blocks` catalog is valid for. */
export function catalogSignature(connState: string, modelId: number | null | undefined): string {
  return `${connState}:${modelId ?? ''}`;
}

/** Load the catalog when nothing is loaded yet, or when the connection/model changed (reconnect/swap). */
export function needsCatalogRefresh(cards: number, loadedFor: string, signature: string): boolean {
  return cards === 0 || loadedFor !== signature;
}

/** Parse a grid cell's `data-idx` attribute ("row,col"); null for anything else. */
export function cellFromIdx(idx: string | undefined): QuickBuildGridRef | null {
  const [row = '', col = ''] = (idx ?? '').split(',');
  if (!row.trim() || !col.trim()) return null;
  const r = Number(row);
  const c = Number(col);
  return Number.isInteger(r) && Number.isInteger(c) ? { row: r, col: c } : null;
}
