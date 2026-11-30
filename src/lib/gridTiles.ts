/**
 * The Signal Grid's block-tile colours, shared with the Quick Build cards/favourites so a dragged card
 * looks like the cell it becomes. `accent` is the block family colour (`statusColor`).
 */
import { shade } from './catalog';

/** Tile background gradient for a family accent (dark: deepened, light: softly tinted). */
export function gridTileBackground(accent: string, light: boolean): string {
  return light
    ? `linear-gradient(180deg, ${shade(accent, 0.66)}, ${shade(accent, 0.5)})`
    : `linear-gradient(180deg, ${shade(accent, -0.42)}, ${shade(accent, -0.62)})`;
}

/** Main tile ink (block label). */
export function gridTileInk(accent: string, light: boolean): string {
  return light ? shade(accent, -0.52) : 'rgba(255,255,255,0.94)';
}

/** Secondary tile ink (type/second line). */
export function gridTileInkDim(accent: string, light: boolean): string {
  return light ? shade(accent, -0.3) : 'rgba(255,255,255,0.6)';
}
