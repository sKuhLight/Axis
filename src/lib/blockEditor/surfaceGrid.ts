/**
 * The Block Editor's arrange raster geometry (dots at every cell centre + the dashed page outline), shared
 * with the Quick Controls panel so both draw the same surface at equal cell sizes.
 */
export interface SurfaceGridMetrics {
  /** Cell pitch (cell + gap). */
  st: number;
  /** Dot centre inside a cell (cell + gap/2). */
  ctr: number;
  width: number;
  height: number;
}

export function surfaceGridMetrics(cell: number, gap: number, cols: number, rows: number): SurfaceGridMetrics {
  const c = Math.max(0, cell);
  const g = Math.max(0, gap);
  const st = c + g;
  return {
    st,
    ctr: c + g / 2,
    width: Math.max(0, cols) * c + Math.max(0, cols - 1) * g,
    height: Math.max(0, rows) * c + Math.max(0, rows - 1) * g
  };
}
