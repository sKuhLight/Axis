import { describe, it, expect } from 'vitest';
import { buildCatalog, CONT_VIEWS, meterLabel, TOG_VIEWS, viewsByKey } from './catalog';

const opts = (n: number) => Array.from({ length: n }, (_, i) => ({ value: i, label: `o${i}` }));

describe('buildCatalog', () => {
  const cat = buildCatalog({
    params: [{ id: 1, name: 'Gain' }, { id: 2, name: 'Bass' }, { name: 'No id' }, { id: 9, name: 'Cab level' }],
    enums: [
      { id: 4, name: 'Bright', options: opts(2) },
      { id: 5, name: 'Mode', options: opts(4) },
      { id: 9, name: 'Hidden enum', options: opts(2) }
    ],
    eqBandCount: 8,
    eqTitle: 'Graphic EQ',
    hideIds: [9],
    monitors: [{ role: 'gainReduction' }, { role: 'vu' }],
    hasWave: true
  });

  it('keeps the previous keys and order', () => {
    expect(cat.map((c) => c.key)).toEqual(['eq', 'k1', 'k2', 'e4', 'e5', 'bypass', 'meter', 'wave']);
  });

  it('assigns kinds, views and cell sizes', () => {
    const by = new Map(cat.map((c) => [c.key, c]));
    expect(by.get('eq')).toMatchObject({ kind: 'eq', label: 'Graphic EQ', id: -1, view: 'eq', w: 8, h: 4 });
    expect(by.get('k1')).toMatchObject({ kind: 'cont', label: 'Gain', id: 1, view: 'knob', w: 2, h: 2, views: CONT_VIEWS });
    expect(by.get('e4')).toMatchObject({ kind: 'toggle', view: 'button', w: 2, h: 2, views: TOG_VIEWS });
    expect(by.get('e5')).toMatchObject({ kind: 'select', view: 'select', views: ['select'] });
    expect(by.get('bypass')).toMatchObject({ kind: 'action', id: -2, view: 'action', w: 2, h: 1 });
    expect(by.get('meter')).toMatchObject({ kind: 'meter', label: 'Gain Reduction', id: -3, w: 2, h: 4 });
    expect(by.get('wave')).toMatchObject({ kind: 'wave', label: 'Loop', id: -4, w: 8, h: 4 });
  });

  it('leaves out EQ, meter and wave when the block has none, and hidden ids', () => {
    const bare = buildCatalog({ params: [{ id: 1, name: 'A' }], enums: [], hideIds: [1] });
    expect(bare.map((c) => c.key)).toEqual(['bypass']);
  });

  it('lists the block’s EQ styles as views of the one eq tile, first one default', () => {
    const styles = buildCatalog({ params: [], enums: [], eqViews: ['eqIn', 'eqOut'] });
    const eq = styles.find((c) => c.key === 'eq')!;
    expect(eq).toMatchObject({ kind: 'eq', view: 'eqIn', views: ['eqIn', 'eqOut'], w: 8, h: 4 });
    expect(viewsByKey(styles).get('eq')).toEqual(['eqIn', 'eqOut']);

    // a block with its own EQ bands and a served style keeps both, the plain view first
    const both = buildCatalog({ params: [{ id: 0, name: 'Gain' }], enums: [], eqBandCount: 1, eqViews: ['eqOut'] });
    expect(both.find((c) => c.key === 'eq')).toMatchObject({ view: 'eq', views: ['eq', 'eqOut'] });
    // no bands and no styles: no eq tile at all
    expect(buildCatalog({ params: [], enums: [] }).some((c) => c.key === 'eq')).toBe(false);
  });

  it('names meters by role', () => {
    expect(meterLabel('vu')).toBe('VU');
    expect(meterLabel('level')).toBe('Meter');
    expect(meterLabel(undefined)).toBe('Meter');
  });

  it('exposes allowed views per key', () => {
    expect(viewsByKey(cat).get('k1')).toEqual(CONT_VIEWS);
  });

  it('F-18: a layout meter param becomes a METER tile, not a knob', () => {
    const layout = { family: 'CABINET', pages: [{ name: 'Align', rows: [{ controls: [
      { label: '', paramName: 'CABINET_VUMETER', paramId: 61, widget: 'meter' as const, rawWidget: 'meterVuVert' }
    ] }] }] };
    const served = buildCatalog({ layout, params: [{ id: 61, name: 'VU', admitted: 'meter' }], enums: [] });
    expect(served.find((c) => c.key === 'k61')).toMatchObject({ kind: 'meter', view: 'meter', label: 'VU', meterParamName: 'CABINET_VUMETER', admitted: 'meter' });
    // without the layout meter it stays the dial the param list made of it
    expect(buildCatalog({ params: [{ id: 61, name: 'VU' }], enums: [] }).find((c) => c.key === 'k61')).toMatchObject({ kind: 'cont', view: 'knob' });
  });

  it('F-17: an admitted float-row selector keeps its marker on the toggle', () => {
    const served = buildCatalog({
      params: [],
      enums: [{ id: 7, name: 'Kill Dry', options: [{ value: 0, label: 'OFF' }, { value: 1, label: 'ON' }], admitted: 'floatRow' }]
    });
    expect(served.find((c) => c.key === 'e7')).toMatchObject({ kind: 'toggle', view: 'button', admitted: 'floatRow' });
    // a pre-existing selector carries no marker
    expect(buildCatalog({ params: [], enums: [{ id: 8, name: 'Bright', options: [{ value: 0, label: 'OFF' }, { value: 1, label: 'ON' }] }] }).find((c) => c.key === 'e8')!.admitted).toBeUndefined();
  });

  it('F-04: a declared layout size overrides the view default, clamped to its limits', () => {
    const layout = { family: 'GEQ', pages: [{ name: 'Graphic EQ', rows: [{ controls: [
      // three slots wide, one tall
      { label: 'Band', paramName: 'GEQ_GAIN1', paramId: 1, widget: 'knob' as const, rawWidget: 'knob', size: { w: 3, h: 1 } },
      // absurdly large: clamped to the knob's own max
      { label: 'Band', paramName: 'GEQ_GAIN2', paramId: 2, widget: 'knob' as const, rawWidget: 'knob', size: { w: 40, h: 9 } },
      // a graph slot: ten slots wide, one tall → 20×2 cells (never one line)
      { label: '', paramName: null, paramId: null, widget: 'graph' as const, rawWidget: 'graph_cab', graphKey: 'cabAlign', size: { w: 10, h: 1 } }
    ] }] }] };
    const served = buildCatalog({
      layout,
      params: [{ id: 1, name: 'Band 1' }, { id: 2, name: 'Band 2' }],
      enums: [],
      visuals: [{ key: 'cabAlign', kind: 'cabAlign', title: 'Cab Align', roles: {} }]
    });
    expect(served.find((c) => c.key === 'k1')).toMatchObject({ w: 6, h: 2 });
    expect(served.find((c) => c.key === 'k2')).toMatchObject({ w: 6, h: 6 }); // maxW 6 / maxH 6
    // The catalog sizes for the LEGACY builder, which keeps the frozen pre-WP10 graph floor (4)
    expect(served.find((c) => c.key === 'graph:cabAlign')).toMatchObject({ w: 20, h: 4 });
    // no declared size: the view's own default
    expect(buildCatalog({ params: [{ id: 1, name: 'Band 1' }], enums: [] }).find((c) => c.key === 'k1')).toMatchObject({ w: 2, h: 2 });
  });

  it('WS-3: a CABINET block with a Cab page gets the two picker actions, others none', () => {
    const cab = (name: string, id: number) => ({ label: name, paramName: name, paramId: id, widget: 'dropdown' as const, rawWidget: 'dropdown1' });
    const layout = { family: 'CABINET', pages: [{ name: 'Cab', rows: [{ controls: [cab('CABINET_BANK1', 1), cab('CABINET_BANK2', 2), cab('CABINET_LENGTH1', 3), cab('CABINET_PROXIMITY1', 4)] }] }] };
    const cat = buildCatalog({ layout, params: [1, 2, 3, 4].map((id) => ({ id, name: `P${id}` })), enums: [] });
    expect(cat.filter((c) => /^picker[12]$/.test(c.key)).map((c) => `${c.key}:${c.kind}:${c.view}:${c.id}`)).toEqual(['picker1:action:action:-5', 'picker2:action:action:-6']);
    // without a Cab page (or without a CABINET family) no picker tiles are offered
    expect(buildCatalog({ params: [{ id: 1, name: 'A' }], enums: [] }).some((c) => /^picker/.test(c.key))).toBe(false);
    // a partial trigger (no LENGTH/PROXIMITY, e.g. an Align-only layout) never strands pickers on More
    const partial = { family: 'CABINET', pages: [{ name: 'Align', rows: [{ controls: [cab('CABINET_BANK1', 1), cab('CABINET_BANK2', 2)] }] }] };
    expect(buildCatalog({ layout: partial, params: [{ id: 1, name: 'A' }], enums: [] }).some((c) => /^picker/.test(c.key))).toBe(false);
    const other = buildCatalog({ layout: { family: 'DELAY', pages: layout.pages }, params: [{ id: 1, name: 'Bank' }], enums: [] });
    expect(other.some((c) => /^picker/.test(c.key))).toBe(false);
  });

  it('a response graph is never under 4 cells tall (2 knob slots) (its frequency axis needs the room)', () => {
    const slot = (key: string, size: { w: number; h: number }) => ({ label: '', paramName: null, paramId: null, widget: 'graph' as const, rawWidget: 'graph4', graphKey: key, size, placement: { positionExact: '305,18' } });
    const layout = { family: 'DISTORT', pages: [{ name: 'Speaker', rows: [{ controls: [slot('speaker', { w: 4, h: 1 })] }] }] };
    const cat = buildCatalog({
      layout,
      params: [],
      enums: [],
      visuals: [
        { key: 'speaker', kind: 'response', mode: 'impedance', title: 'Speaker impedance', roles: {} },
        { key: 'lfo', kind: 'lfo', title: 'LFO', roles: {} }
      ]
    });
    // 4 slots wide / 1 tall: 8 cells, floored to 3 — never BeGraph's tick-less "small" tile
    expect(cat.find((c) => c.key === 'graph:speaker')).toMatchObject({ w: 8, h: 4, minH: 4 });
    // a non-response graph keeps the LEGACY floor (pre-WP10 graph minH 4)
    const lfoLayout = { family: 'DISTORT', pages: [{ name: 'Mod', rows: [{ controls: [slot('lfo', { w: 4, h: 1 })] }] }] };
    const lfoCat = buildCatalog({ layout: lfoLayout, params: [], enums: [], visuals: [{ key: 'lfo', kind: 'lfo', title: 'LFO', roles: {} }] });
    expect(lfoCat.find((c) => c.key === 'graph:lfo')).toMatchObject({ w: 8, h: 4 });
  });
});
