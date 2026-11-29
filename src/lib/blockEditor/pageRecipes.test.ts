import { describe, expect, it } from 'vitest';
import { eqPageRecipe, recipeFor } from './pageRecipes';
import { buildCatalog } from './catalog';
import { phoneWrap, type BeItem } from './boardModel';
import type { BeCtl } from './catalog';
import type { LayoutEntry } from './layoutPlacement';
import type { BlockVisual, DeviceLayout, LayoutControl, LayoutPage } from '../types';

const knob = (name: string, id: number): LayoutControl => ({ label: name, paramName: name, paramId: id, widget: 'knob', rawWidget: 'knob' });
const sel = (name: string, id: number): LayoutControl => ({ label: name, paramName: name, paramId: id, widget: 'dropdown', rawWidget: 'dropdown1' });
const btn = (name: string, pseudo: number, bound: number): LayoutControl => ({ label: name, paramName: name, paramId: pseudo, widget: 'button', rawWidget: 'btn', boundParamId: bound });

const visuals: BlockVisual[] = [
  { key: 'dynaCab', kind: 'dynaCab', title: 'DynaCab mic', roles: { position: 9, distance: 10, cabType: 1, mic: 2 } },
  { key: 'dynaCab2', kind: 'dynaCab', title: 'DynaCab mic 2', roles: { position: 29, distance: 30, cabType: 21, mic: 22 } }
];

const page = (controls: LayoutControl[], name = 'Cab'): LayoutPage => ({ name, rows: [{ section: 'parameters', controls }] });

/** The catalog for a page: every referenced id a continuous param (plus the two mic visuals). */
function catalogue(pg: LayoutPage): BeCtl[] {
  const ids = new Set<number>();
  for (const c of pg.rows.flatMap((r) => r.controls)) {
    if (/PICKER/i.test(c.paramName ?? '')) continue; // the editor's picker buttons have a pseudo id, no catalog entry
    if (c.paramId != null) ids.add(c.paramId);
    if (c.boundParamId != null) ids.add(c.boundParamId);
  }
  const layout: DeviceLayout = { family: 'CABINET', pages: [pg] };
  return buildCatalog({ layout, params: [...ids].map((id) => ({ id, name: `P${id}` })), enums: [], visuals });
}

const dynaPage = (): LayoutPage => page([
  sel('CABINET_DYNACAB_TYPE1', 1), sel('CABINET_DYNACAB_MIC1', 2), btn('CABINET_BTN_MUTE1', 91, 3), btn('CABINET_BTN_SOLO1', 92, 4),
  knob('CABINET_PAN1', 5), sel('CABINET_LOSLOPE1', 6), sel('CABINET_HISLOPE1', 7), knob('CABINET_LEVEL1', 8), knob('CABINET_DYNACAB_R1', 9),
  knob('CABINET_DYNACAB_Z1', 10), knob('CABINET_LOCUT1', 11), knob('CABINET_HICUT1', 12),
  sel('CABINET_DYNACAB_TYPE2', 21), sel('CABINET_DYNACAB_MIC2', 22), btn('CABINET_BTN_MUTE2', 93, 23), btn('CABINET_BTN_SOLO2', 94, 24),
  knob('CABINET_PAN2', 25), sel('CABINET_LOSLOPE2', 26), sel('CABINET_HISLOPE2', 27), knob('CABINET_LEVEL2', 28), knob('CABINET_DYNACAB_R2', 29),
  knob('CABINET_DYNACAB_Z2', 30), knob('CABINET_LOCUT2', 31), knob('CABINET_HICUT2', 32)
]);

const legacyPage = (): LayoutPage => page([
  sel('CABINET_BANK1', 41), sel('CABINET_TYPE1', 42), btn('CABINET_BTN_MUTE1', 91, 43), btn('CABINET_BTN_SOLO1', 92, 44),
  { label: 'Pick', paramName: 'CABINET_PICKER1', paramId: 95, widget: 'button', rawWidget: 'btnPicker' },
  sel('CABINET_LENGTH1', 46), knob('CABINET_PROXIMITY1', 47), knob('CABINET_PAN1', 48), sel('CABINET_LOSLOPE1', 49), sel('CABINET_HISLOPE1', 50),
  knob('CABINET_LEVEL1', 51), knob('CABINET_LOCUT1', 52), knob('CABINET_HICUT1', 53),
  sel('CABINET_BANK2', 61), sel('CABINET_TYPE2', 62), btn('CABINET_BTN_MUTE2', 93, 63), btn('CABINET_BTN_SOLO2', 94, 64),
  { label: 'Pick', paramName: 'CABINET_PICKER2', paramId: 96, widget: 'button', rawWidget: 'btnPicker' },
  sel('CABINET_LENGTH2', 66), knob('CABINET_PROXIMITY2', 67), knob('CABINET_PAN2', 68), sel('CABINET_LOSLOPE2', 69), sel('CABINET_HISLOPE2', 70),
  knob('CABINET_LEVEL2', 71), knob('CABINET_LOCUT2', 72), knob('CABINET_HICUT2', 73)
]);

const itemsOf = (items: readonly BeItem[]) => items.filter((i): i is Extract<BeItem, { key: string }> => 'key' in i);
const at = (items: readonly BeItem[], key: string) => itemsOf(items).find((i) => i.key === key)!;

describe('recipeFor (WS-3)', () => {
  it('DynaCab: two columns in slot order (chips → mic graphic → slopes → values)', () => {
    const items = recipeFor(dynaPage(), catalogue(dynaPage()))!;
    const keys = itemsOf(items).map((i) => i.key);
    expect(new Set(keys).size).toBe(keys.length); // each key once
    expect(keys).toContain('picker1');
    expect(keys).toContain('picker2');
    // the pillars: column 1 at x 0..11, column 2 at 12..23
    expect(at(items, 'graph:dynaCab')).toMatchObject({ x: 0, y: 2, w: 12, h: 4 });
    expect(at(items, 'graph:dynaCab2')).toMatchObject({ x: 12, y: 2, w: 12, h: 4 });
    expect(at(items, 'k1').y).toBe(0); // the type selector heads column 1
    expect(at(items, 'k21').x).toBe(12); // column 2's type selector heads column 2
    expect(at(items, 'k9').y).toBe(8); // position below the slopes
    expect(at(items, 'k29').y).toBe(8);
    expect(at(items, 'k5').y).toBe(6); // PAN on the slopes row
    const lefts = itemsOf(items).filter((i) => i.x < 12).map((i) => i.x + i.w);
    const rights = itemsOf(items).filter((i) => i.x >= 12).map((i) => i.x);
    expect(Math.max(...lefts)).toBeLessThanOrEqual(12);
    expect(Math.min(...rights)).toBeGreaterThanOrEqual(12);
  });

  it('Legacy: BANK/TYPE in the chip row, LENGTH/PROXIMITY in place of position/distance', () => {
    const items = recipeFor(legacyPage(), catalogue(legacyPage()))!;
    expect(at(items, 'k41').y).toBe(0); // BANK 1
    expect(at(items, 'k46').y).toBe(4); // LENGTH 1
    expect(at(items, 'k47').y).toBe(4); // PROXIMITY 1
    expect(at(items, 'picker1').y).toBe(0);
    expect(at(items, 'k61').x).toBe(12); // column 2 starts at 12
    expect(itemsOf(items).some((i) => i.key.startsWith('graph:'))).toBe(false); // no DynaCab graphic here
  });

  it('every keyed control of the page is named exactly once (nothing dropped, nothing doubled)', () => {
    for (const pg of [dynaPage(), legacyPage()]) {
      const cat = catalogue(pg);
      const named = itemsOf(recipeFor(pg, cat)!).map((i) => i.key);
      const served = new Set<string>();
      for (const c of pg.rows.flatMap((r) => r.controls)) {
        const pid = c.boundParamId ?? c.paramId;
        if (pid == null) continue;
        const k = cat.some((e) => e.key === `k${pid}`) ? `k${pid}` : cat.some((e) => e.key === `e${pid}`) ? `e${pid}` : null;
        if (k) served.add(k);
      }
      expect(served.size).toBeGreaterThan(0);
      for (const k of served) expect(named.filter((n) => n === k)).toHaveLength(1);
      for (const k of named) if (!/^picker[12]$/.test(k) && !k.startsWith('graph:')) expect(served.has(k)).toBe(true);
    }
  });

  it('a page that is neither Cab shape (even with BANK 1/2, e.g. Align) gets no recipe', () => {
    const align = page([sel('CABINET_BANK1', 41), sel('CABINET_BANK2', 61), knob('CABINET_DELAY1', 80), knob('CABINET_DELAY2', 81)], 'Align');
    expect(recipeFor(align, catalogue(align))).toBeNull();
    expect(recipeFor(page([knob('X', 1)], 'Basic'), [])).toBeNull();
  });

  it('the phone reflow keeps it one column (never two 12-cell columns)', () => {
    const items = recipeFor(dynaPage(), catalogue(dynaPage()))!;
    const { pos } = phoneWrap(items);
    for (const id of Object.keys(pos)) {
      const p = pos[id]!;
      expect(p.x + p.w).toBeLessThanOrEqual(8);
    }
  });
});

describe('eqPageRecipe (WP9)', () => {
  const cat: BeCtl[] = buildCatalog({
    params: [
      { id: 1, name: 'P1' },
      { id: 2, name: 'P2' }
    ],
    enums: [{ id: 3, name: 'Type', options: [{ value: 0, label: 'a' }, { value: 1, label: 'b' }] }],
    eqViews: ['eqPeq']
  });
  const tile = (key: string, x: number, index: number, view: LayoutEntry['view'] = 'select'): LayoutEntry => ({
    kind: 'tile', row: 0, section: 'parameters', index, key, view, exact: { x, y: 0 }, col: null, dx: 0, dy: 0
  });
  const entries: LayoutEntry[] = [tile('eq', 1000, 0, 'eqPeq'), tile('e3', 100, 1), tile('k1', 210, 2, 'knob'), tile('k2', 600, 3, 'knob')];
  const bands = [
    { type: 'e3', slope: null, anchors: [100] },
    { type: null, slope: null, anchors: [200] }
  ];

  it('tile first at full width, one column per band in band order, the nearest control under its band', () => {
    const items = eqPageRecipe({ entries, catalog: cat, bands, view: 'eqPeq' })!;
    const at = (key: string) => items.find((i) => 'key' in i && i.key === key) as Extract<BeItem, { key: string }>;
    expect(at('eq')).toMatchObject({ x: 0, y: 0, w: 24, h: 4, view: 'eqPeq' });
    // band 1: its TYPE; band 2 (no TYPE of its own): the knob nearest its anchor
    expect(at('e3')).toMatchObject({ x: 0, y: 4 });
    expect(at('k1')).toMatchObject({ x: 2, y: 4 });
    // farther than half a band spacing from every anchor: after the columns in source order
    expect(at('k2')).toMatchObject({ x: 4, y: 4 });
  });

  it('no eq tile, no recipe', () => {
    expect(eqPageRecipe({ entries: entries.slice(1), catalog: cat, bands, view: 'eqPeq' })).toBeNull();
  });
});
