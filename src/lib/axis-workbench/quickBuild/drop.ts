/**
 * Quick Build pointer-drop validity (M12, pure): a cell takes a card when it is EMPTY or holds a SHUNT (the
 * grid's `place` replaces a shunt in one undoable step); a block cell and an out-of-grid point are refused.
 * The sidecar's pointer drag and the store's drop both use this one rule.
 */
export type QuickBuildCellKind = 'empty' | 'shunt' | 'block';

export interface QuickBuildDrop {
  row: number;
  col: number;
  valid: boolean;
  reason: 'empty' | 'shunt' | 'occupied' | 'out-of-range';
}

/** The kind of one cell (the caller reads the layout). */
export type QuickBuildCellKindAt = (row: number, col: number) => QuickBuildCellKind;

export function quickBuildDropAt(rows: number, cols: number, kindAt: QuickBuildCellKindAt, row: number, col: number): QuickBuildDrop {
  const inside = Number.isInteger(row) && Number.isInteger(col) && row >= 0 && col >= 0 && row < rows && col < cols;
  if (!inside) return { row, col, valid: false, reason: 'out-of-range' };
  const kind = kindAt(row, col);
  if (kind === 'empty') return { row, col, valid: true, reason: 'empty' };
  if (kind === 'shunt') return { row, col, valid: true, reason: 'shunt' };
  return { row, col, valid: false, reason: 'occupied' };
}
