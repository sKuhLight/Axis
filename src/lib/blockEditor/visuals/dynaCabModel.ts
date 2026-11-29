// DynaCab mic graphic geometry (M14): a side-view cone whose inner end is the speaker centre (Position 0) and
// whose rim is the edge (1). The dot's x maps linearly to Position; Distance is a depth cue (the closer the mic,
// the larger and more solid its head). Pure, so the mapping and its clamp are unit-tested (dynaCabModel.test.ts).

/** The cone in view-box units (0..100 wide, 0..60 tall). */
export const DYNA_CAB = {
  apexX: 12,
  rimX: 62,
  midY: 30,
  halfApex: 3,
  halfRim: 26,
  /** The hit band around the cone (>= 40 px on any tile tall enough to draw it). */
  hitTop: 2,
  hitBottom: 58
} as const;

export const clamp01 = (value: number): number => (Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0);

/** The Position norm a pointer x lands on (0 = cone centre, 1 = rim), clamped. */
export function positionForX(x: number, g = DYNA_CAB): number {
  return clamp01((x - g.apexX) / (g.rimX - g.apexX));
}

/** The x a Position norm is drawn at (inverse of `positionForX`, clamped). */
export function xForPosition(position: number, g = DYNA_CAB): number {
  return g.apexX + clamp01(position) * (g.rimX - g.apexX);
}

/** Distance as a depth cue: a near mic has a larger, more solid head. */
export function depthScale(distance: number): { radius: number; opacity: number } {
  const d = clamp01(distance);
  return { radius: 2.6 + 2.4 * (1 - d), opacity: 0.5 + 0.5 * (1 - d) };
}

/** The readout text ("P 0.42 · D 0.30"), from the two norms (null renders a dash). */
export function dynaReadout(position: number | null | undefined, distance: number | null | undefined): string {
  const p = position == null ? '–' : clamp01(position).toFixed(2);
  const d = distance == null ? '–' : clamp01(distance).toFixed(2);
  return `P ${p} · D ${d}`;
}

/**
 * The device param a visual role names: only the ROLE OF THIS VISUAL counts (never a global "current param"
 * lookup that could belong to another block instance). Null when the role is absent or not a valid id.
 */
export function roleParamId(visual: { roles?: Record<string, number> | null } | null | undefined, role: string): number | null {
  const id = visual?.roles?.[role];
  return typeof id === 'number' && Number.isInteger(id) && id >= 0 ? id : null;
}
