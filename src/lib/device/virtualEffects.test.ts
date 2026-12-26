import { describe, expect, it } from 'vitest';
import { fallbackVirtualEid, FALLBACK_VIRTUAL_EFFECTS, virtualEffectIds, virtualEffectsOf } from './virtualEffects';

describe('virtual effects', () => {
  it('falls back to the known effects when caps are absent or list none', () => {
    expect(virtualEffectsOf(null)).toBe(FALLBACK_VIRTUAL_EFFECTS);
    expect(virtualEffectsOf({})).toBe(FALLBACK_VIRTUAL_EFFECTS);
    expect(virtualEffectsOf({ virtualEffects: [] })).toBe(FALLBACK_VIRTUAL_EFFECTS);
    expect([...virtualEffectIds(undefined)]).toEqual([1, 2, 3, 199]);
  });

  it('uses the advertised list when the server sends one', () => {
    const caps = { virtualEffects: [{ eid: 1, slug: 'global', name: 'Setup' }, { eid: 2, slug: 'controllers', name: 'Controllers' }] };
    expect([...virtualEffectIds(caps)]).toEqual([1, 2]);
  });

  it('maps a slug to its fallback effectId', () => {
    expect(fallbackVirtualEid('global')).toBe(1);
    expect(fallbackVirtualEid('controllers')).toBe(2);
    expect(fallbackVirtualEid('nope')).toBeUndefined();
  });
});
