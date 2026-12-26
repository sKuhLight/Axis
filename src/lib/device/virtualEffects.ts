// Virtual effects: the device "effects" that are not blocks on the signal grid — Setup (GLOBAL),
// Controllers, Modifier and the Foot Controller. They exist in every preset, so anything bound to
// one (a pinned control, say) must never be judged by the preset's grid roster.
import type { DeviceCaps } from '$lib/api/types';

export interface VirtualEffect {
  eid: number;
  slug: string;
  name: string;
}

/** The known virtual effects, used until (or unless) the server advertises `caps.virtualEffects`. */
export const FALLBACK_VIRTUAL_EFFECTS: readonly VirtualEffect[] = [
  { eid: 1, slug: 'global', name: 'Setup' },
  { eid: 2, slug: 'controllers', name: 'Controllers' },
  { eid: 3, slug: 'mod', name: 'Modifier' },
  { eid: 199, slug: 'fc', name: 'Footswitches' }
];

/** The device's virtual effects: the advertised list when there is one, else the known fallback. */
export function virtualEffectsOf(caps: Pick<DeviceCaps, 'virtualEffects'> | null | undefined): readonly VirtualEffect[] {
  const advertised = caps?.virtualEffects;
  return advertised?.length ? advertised : FALLBACK_VIRTUAL_EFFECTS;
}

/** effectIds of the device's virtual effects. */
export function virtualEffectIds(caps: Pick<DeviceCaps, 'virtualEffects'> | null | undefined): ReadonlySet<number> {
  return new Set(virtualEffectsOf(caps).map((effect) => effect.eid));
}

/** The fallback effectId for a virtual-effect slug, when caps don't name it. */
export function fallbackVirtualEid(slug: string): number | undefined {
  return FALLBACK_VIRTUAL_EFFECTS.find((effect) => effect.slug === slug)?.eid;
}
