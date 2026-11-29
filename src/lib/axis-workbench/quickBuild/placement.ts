/**
 * Quick Build click-to-place spots (pure, M8b): one spot per grid cell, valid when the cell is empty
 * and inside the grid. The DOM adapter (`quickBuild.svelte.ts`) measures each spot's client rect and feeds
 * the list to the workbench placement session (`beginPlacement({ kind: 'cell', spots })`).
 */
export interface QuickBuildSpot {
  row: number;
  col: number;
  valid: boolean;
  reason: 'empty' | 'occupied' | 'out-of-range';
}

/** `occupancy(row, col)` is true when the cell already holds a block or shunt. */
export function cellPlacementSpots(rows: number, cols: number, occupancy: (row: number, col: number) => boolean): QuickBuildSpot[] {
  const spots: QuickBuildSpot[] = [];
  for (let row = 0; row < Math.max(0, rows); row += 1) {
    for (let col = 0; col < Math.max(0, cols); col += 1) {
      const occupied = occupancy(row, col);
      spots.push({ row, col, valid: !occupied, reason: occupied ? 'occupied' : 'empty' });
    }
  }
  return spots;
}

/** The spot at (row, col); an out-of-grid request is an invalid spot (never dropped silently). */
export function cellPlacementSpotAt(rows: number, cols: number, occupancy: (row: number, col: number) => boolean, row: number, col: number): QuickBuildSpot {
  const inside = Number.isInteger(row) && Number.isInteger(col) && row >= 0 && col >= 0 && row < rows && col < cols;
  if (!inside) return { row, col, valid: false, reason: 'out-of-range' };
  const occupied = occupancy(row, col);
  return { row, col, valid: !occupied, reason: occupied ? 'occupied' : 'empty' };
}
