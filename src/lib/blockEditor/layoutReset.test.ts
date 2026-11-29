// "Reset all editor layouts": both persistence families are dropped, and nothing else in the surface document.
import { describe, expect, it } from 'vitest';
import { LAYOUT_RESET_PREFIXES, resetAllLayouts } from './layoutReset';

/** A surface document with one entry per key family, plus keys the reset must keep. */
const doc = (): Record<string, string> => ({
  'axs.be1meta.amp': 'm1',
  'axs.be1seed.amp': 's1',
  'axs.be1.amp.Default.desktop': 'b1',
  'axs.be2meta.fm3:amp': 'm2',
  'axs.be2seed.fm3:amp': 's2',
  'axs.be2.fm3:amp@sel.Default.desktop': 'b2',
  'axs.surface3.amp.Default': 'legacy source',
  'axs.workbench.doc': '{}'
});

const removePrefix = (data: Record<string, string>) => (prefix: string) => {
  const hit = Object.keys(data).filter((k) => k.startsWith(prefix));
  for (const k of hit) delete data[k];
  return hit.length;
};

describe('resetAllLayouts', () => {
  it('removes every be1 AND be2 layout entry (the device scope included)', () => {
    const data = doc();
    expect(resetAllLayouts(removePrefix(data))).toBe(6);
    expect(Object.keys(data).sort()).toEqual(['axs.surface3.amp.Default', 'axs.workbench.doc']);
  });

  it('needs all six families: a document of nothing but layouts ends up empty', () => {
    const data = doc();
    for (const k of Object.keys(data)) if (!k.startsWith('axs.be')) delete data[k];
    expect(Object.keys(data)).toHaveLength(6);
    resetAllLayouts(removePrefix(data));
    expect(data).toEqual({});
    // one entry per family, no duplicates and no family missing its board/meta/seed prefix
    expect(new Set(LAYOUT_RESET_PREFIXES).size).toBe(LAYOUT_RESET_PREFIXES.length);
    for (const prefix of ['axs.be1', 'axs.be2']) {
      for (const kind of ['meta.', 'seed.', '.']) {
        if (kind === '.') expect(LAYOUT_RESET_PREFIXES).toContain(`${prefix}.`);
        else expect(LAYOUT_RESET_PREFIXES).toContain(`${prefix}${kind}`);
      }
    }
  });

  it('reports 0 for a document without layouts', () => {
    const data = { 'axs.workbench.doc': '{}' };
    expect(resetAllLayouts(removePrefix(data))).toBe(0);
    expect(data).toEqual({ 'axs.workbench.doc': '{}' });
  });
});
