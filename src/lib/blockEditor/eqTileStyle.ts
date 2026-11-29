// Per-tile EQ rendering style (M10 H): one EQ footprint, four renderings - the curve (the default), the curve
// with faders under it, faders only, or knobs only. The style is stored on the tile (`BeControl.eqStyle`), so a
// PEQ, a GEQ and an amp's Input / Output EQ can each look the way the maintainer wants; the band controls stay
// the same params. Pure (eqTileStyle.test.ts).
import type { WorkbenchMenuItem } from '../workbench';

export type EqTileStyle = 'curve' | 'curve+faders' | 'faders' | 'knobs';

/** Every style, in the order the View menu offers them (curve first: the default). */
export const EQ_TILE_STYLES: readonly EqTileStyle[] = ['curve', 'curve+faders', 'faders', 'knobs'];

export const EQ_TILE_STYLE_NAME: Readonly<Record<EqTileStyle, string>> = {
  curve: 'Curve',
  'curve+faders': 'Curve + faders',
  faders: 'Faders',
  knobs: 'Knobs'
};

/** The default: the interactive curve every eq tile had before the styles existed. */
export const DEFAULT_EQ_TILE_STYLE: EqTileStyle = 'curve';

/** The style after a ring of the four (a View menu radio, and the menu's hint). */
export function isEqTileStyle(value: unknown): value is EqTileStyle {
  return typeof value === 'string' && (EQ_TILE_STYLES as readonly string[]).includes(value);
}

/** The style a stored tile renders; anything absent or unknown is the curve (an old board loads unchanged). */
export function eqStyleOf(value: unknown): EqTileStyle {
  return isEqTileStyle(value) ? value : DEFAULT_EQ_TILE_STYLE;
}

/** The value to persist: the curve is stored as nothing (the default), an unknown value as nothing too. */
export function normalizeEqTileStyle(value: unknown): EqTileStyle | undefined {
  return isEqTileStyle(value) && value !== DEFAULT_EQ_TILE_STYLE ? value : undefined;
}

/** One radio row per style (only the current one checked, picking it does nothing) — the body of a style
 *  picker, shared by the View menu's style section and the arrange bar's ⋯ "Style" submenu. */
export function eqStyleChoices(
  current: EqTileStyle,
  pick: (style: EqTileStyle) => void,
  c: (id: string, extra?: string) => string
): WorkbenchMenuItem[] {
  return EQ_TILE_STYLES.map((style) => ({
    id: `view.style.${style}`,
    kind: 'radio' as const,
    label: EQ_TILE_STYLE_NAME[style],
    checked: style === current,
    className: c('view-style-opt'),
    run: () => {
      if (style !== current) pick(style);
    }
  }));
}

/** The View menu's style section: a header naming the current style, then one radio row per style. */
export function eqStyleRows(
  current: EqTileStyle,
  pick: (style: EqTileStyle) => void,
  c: (id: string, extra?: string) => string
): WorkbenchMenuItem[] {
  const rows: WorkbenchMenuItem[] = [{ id: 'view.style', kind: 'header', label: 'Style', hint: EQ_TILE_STYLE_NAME[current], className: c('view-style'), run: () => {} }];
  const choices = eqStyleChoices(current, pick, c);
  if (choices.length) choices[0] = { ...choices[0]!, separatorBefore: true };
  return [...rows, ...choices];
}

/** A band's caption: its fixed centre ("62", "1k") or the frequency param's label, never a bare key. */
export function eqBandCaption(centerHz: number | null | undefined, fallback: string): string {
  if (centerHz == null || !Number.isFinite(centerHz) || centerHz <= 0) return fallback;
  if (centerHz >= 1000) {
    const k = centerHz / 1000;
    return `${Number.isInteger(k) ? k : k.toFixed(1)}k`;
  }
  return String(Math.round(centerHz));
}
