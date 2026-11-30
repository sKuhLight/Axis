import { describe, expect, it } from 'vitest';
import type { BeBoard } from '../../blockEditor/boardModel';
import {
  groupBoardByBlock,
  rekeyPanelBoard,
  rekeyPanelPins,
  PANEL_BOARD_PAGE,
  PANEL_BOARD_VARIANT,
  PANEL_LEGACY_COLS,
  buildPanelCatalog,
  isPanelPinKind,
  panelActionKey,
  panelBlockKey,
  panelPinKey,
  panelPinViews,
  parsePanelPinKey,
  sanitizePanelActions,
  sanitizePanelPins,
  type PanelPin
} from '../panelBoardModel';

const pin = (over: Partial<PanelPin> = {}): PanelPin => ({
  key: 'kamp#2:12',
  blockKey: 'amp#2',
  slug: 'amp',
  instance: 2,
  effectId: 58,
  paramId: 12,
  kind: 'cont',
  label: 'Gain',
  blockLabel: 'Amp 2',
  views: ['knob', 'fader', 'slider', 'number'],
  ...over
});

describe('panel pin identity (M11 B1)', () => {
  it('names the block by slug + 1-based instance and the parameter after it', () => {
    expect(panelBlockKey('amp', 2)).toBe('amp#2');
    expect(panelPinKey('cont', 'amp#2', 12)).toBe('kamp#2:12');
    expect(panelPinKey('toggle', 'drive#1', 3)).toBe('edrive#1:3');
    expect(panelPinKey('select', 'amp#2', 7)).toBe('eamp#2:7');
    expect(panelActionKey('amp', 2)).toBe('samp#2');
  });

  it('round-trips a pin key and rejects anything else', () => {
    expect(parsePanelPinKey('kamp#2:12')).toEqual({ prefix: 'k', blockKey: 'amp#2', paramId: 12 });
    expect(parsePanelPinKey('eeid:58:3')).toEqual({ prefix: 'e', blockKey: 'eid:58', paramId: 3 });
    expect(parsePanelPinKey('xamp#2:12')).toBeNull();
    expect(parsePanelPinKey('kamp#2')).toBeNull();
    expect(parsePanelPinKey('kamp#2:x')).toBeNull();
    expect(parsePanelPinKey('')).toBeNull();
  });

  it('keeps the two blocks’ same param id apart', () => {
    expect(panelPinKey('cont', 'amp#1', 3)).not.toBe(panelPinKey('cont', 'drive#2', 3));
  });

  it('offers the block-editor view lists per kind', () => {
    expect(panelPinViews('cont')).toEqual(['knob', 'fader', 'slider', 'number']);
    expect(panelPinViews('toggle')).toEqual(['button', 'switch']);
    expect(panelPinViews('select')).toEqual(['select']);
    expect(isPanelPinKind('cont')).toBe(true);
    expect(isPanelPinKind('graph')).toBe(false);
  });
});

describe('the panel catalog (M11 B1)', () => {
  it('has a panel-local numeric id per entry and reverse maps for the host', () => {
    const c = buildPanelCatalog(
      { 'kamp#1:3': pin({ key: 'kamp#1:3', blockKey: 'amp#1', slug: 'amp', instance: 1, effectId: 10, paramId: 3 }), 'kdrive#2:3': pin({ key: 'kdrive#2:3', blockKey: 'drive#2', slug: 'drive', instance: 2, effectId: 11, paramId: 3, label: 'Drive' }) },
      { 'samp#2': { key: 'samp#2', slug: 'amp', instance: 2, label: 'Amp 2' } }
    );
    expect(c.catalog.map((x) => [x.key, x.id, x.kind, x.label])).toEqual([
      ['kamp#1:3', -1000, 'cont', 'Gain'],
      ['kdrive#2:3', -1001, 'cont', 'Drive'],
      ['samp#2', -1002, 'action', 'Amp 2']
    ]);
    expect(c.pinsById.get(-1001)!.blockKey).toBe('drive#2');
    expect(c.pinsById.get(-1000)!.effectId).toBe(10);
    expect(c.actionsById.get(-1002)).toMatchObject({ slug: 'amp', instance: 2, label: 'Amp 2' });
    expect(c.byKey.get('samp#2')!.views).toEqual(['action']);
    // stable across calls (ids follow the sorted keys), and independent per panel
    expect(buildPanelCatalog({ 'kdrive#2:3': pin({ key: 'kdrive#2:3', kind: 'cont', label: 'Drive' }) }, {}).catalog[0]!.id).toBe(-1000);
    // every panel id is disjoint from the device parameter ids (>= 0) and from the block editor's reserved ids
    for (const ctl of c.catalog) expect(ctl.id).toBeLessThan(-100);
  });

  it('keeps an unresolved pin visible with its last label and kind', () => {
    const unresolved = pin({ key: 'keid:58:12', blockKey: 'eid:58', slug: '', instance: 0, label: 'Sustain', kind: 'toggle', views: ['button', 'switch'] });
    const c = buildPanelCatalog({ [unresolved.key]: unresolved }, {});
    expect(c.catalog).toHaveLength(1);
    expect(c.catalog[0]).toMatchObject({ key: 'keid:58:12', kind: 'toggle', label: 'Sustain', view: 'button' });
    expect(c.pinsById.get(-1000)).toEqual(unresolved);
  });
});

describe('persisted registries are read tolerantly (M11 B1)', () => {
  it('drops malformed pins and infers the kind from the key prefix when it is missing', () => {
    const raw = {
      'kamp#2:12': { blockKey: 'amp#2', slug: 'amp', instance: 2, effectId: 58, paramId: 12, label: 'Gain' },
      'edrive#1:3': { blockKey: 'drive#1', slug: 'drive', instance: 1, effectId: 20, paramId: 3, label: 'On', kind: 'toggle', views: ['switch'] },
      'eselect#1:4': { blockKey: 'select#1', slug: 'select', instance: 1, effectId: 21, paramId: 4, label: 'Mode', views: ['select'] },
      'not-a-key': { label: 'x' },
      'kamp#2:oops': { label: 'x' },
      junk: 5
    };
    const pins = sanitizePanelPins(raw);
    expect(Object.keys(pins)).toEqual(['kamp#2:12', 'edrive#1:3', 'eselect#1:4']);
    // an enum entry without a stored kind follows its VIEWS (select), not a blanket toggle
    expect(pins['eselect#1:4']!.kind).toBe('select');
    expect(pins['kamp#2:12']!.kind).toBe('cont');
    expect(pins['kamp#2:12']!.views).toEqual(['knob', 'fader', 'slider', 'number']);
    expect(pins['edrive#1:3']!.kind).toBe('toggle');
    expect(pins['edrive#1:3']!.views).toEqual(['switch']);
    expect(sanitizePanelPins(null)).toEqual({});
  });

  it('drops malformed favourites and keeps a label fallback', () => {
    const actions = sanitizePanelActions({
      'samp#2': { slug: 'amp', instance: 2 },
      'sbad': { slug: '', instance: 1 },
      'xout': { slug: 'amp', instance: 1 }
    });
    expect(actions).toEqual({ 'samp#2': { key: 'samp#2', slug: 'amp', instance: 2, label: 'amp 2' } });
  });

  it('names the single page and the constant variant fingerprint', () => {
    expect(PANEL_BOARD_PAGE).toBe('Page 1');
    expect(PANEL_BOARD_VARIANT).toBe('axis-quick-controls');
    expect(PANEL_LEGACY_COLS).toBe(4);
  });
});

describe('re-keying the eid fallback (M11 B1 review)', () => {
  it('moves an eid pin to slug#instance once the block resolves, and rewrites the board key', () => {
    const pins = {
      'keid:58:12': pin({ key: 'keid:58:12', blockKey: 'eid:58', slug: '', instance: 0, effectId: 58, paramId: 12, label: 'Gain' })
    };
    const board: BeBoard = { v: 2, pageOrder: ['Page 1'], page: 'Page 1', boards: { 'Page 1': [{ id: 'pin:58:12', key: 'keid:58:12', view: 'knob', x: 0, y: 0, w: 2, h: 2, effectId: 58, paramId: 12 }] } };
    const r = rekeyPanelPins(pins, () => ({ slug: 'amp', instance: 2, label: 'Gain', blockLabel: 'Amp 2' }));
    expect(r.changed).toBe(true);
    expect(r.keyMap).toEqual({ 'keid:58:12': 'kamp#2:12' });
    expect(r.pins['kamp#2:12']).toMatchObject({ blockKey: 'amp#2', slug: 'amp', instance: 2, paramId: 12 });
    const next = rekeyPanelBoard(board, r.keyMap);
    expect((next.boards['Page 1']![0] as { key: string }).key).toBe('kamp#2:12');
    expect(next.boards['Page 1']![0]!.id).toBe('pin:58:12'); // the id (selection) stays
    // already composite pins are left alone, and a second pass is a no-op
    expect(rekeyPanelPins(r.pins, () => ({ slug: 'amp', instance: 2 })).changed).toBe(false);
    expect(rekeyPanelBoard(next, {})).toBe(next);
  });
});

describe('Tidy (group by block) (M11 B2)', () => {
  const item = (id: string, key: string, x: number, y: number) => ({ id, key, view: 'knob' as const, x, y, w: 2, h: 2 });
  const board: BeBoard = {
    v: 2,
    pageOrder: ['Page 1'],
    page: 'Page 1',
    boards: {
      'Page 1': [
        item('a2', 'kamp#1:2', 2, 0),
        { id: 'd1', kind: 'hdiv', x: 0, y: 2, w: 4, h: 0, label: 'Lead' },
        item('b1', 'kdrive#2:1', 0, 2),
        item('a1', 'kamp#1:1', 0, 0)
      ]
    }
  };
  const pins = {
    'kamp#1:1': pin({ key: 'kamp#1:1', blockKey: 'amp#1', paramId: 1 }),
    'kamp#1:2': pin({ key: 'kamp#1:2', blockKey: 'amp#1', paramId: 2 }),
    'kdrive#2:1': pin({ key: 'kdrive#2:1', blockKey: 'drive#2', paramId: 1 })
  };

  it('packs the controls in block order (each block in parameter order) and keeps the divider above its control', () => {
    const next = groupBoardByBlock(board, pins, 4);
    const list = next.boards['Page 1']!;
    const at = (id: string) => list.find((it) => it.id === id)!;
    // amp#1 first (params 1 then 2), then drive#2: two per row on a 4-cell page
    expect([at('a1').x, at('a1').y]).toEqual([0, 0]);
    expect([at('a2').x, at('a2').y]).toEqual([2, 0]);
    expect([at('b1').x, at('b1').y]).toEqual([0, 2]);
    // the divider preceded the 2nd control (b1 in the old order is after one control? it is after a2 and d1):
    // it keeps its position relative to the CONTROL ORDER (before the 2nd control = a2, row 0)
    expect(at('d1')).toMatchObject({ kind: 'hdiv', x: 0, y: 0, w: 4 });
    // ids and views survive; a second Tidy is a no-op (same board reference)
    expect(list.map((it) => it.id).sort()).toEqual(['a1', 'a2', 'b1', 'd1']);
    expect(groupBoardByBlock(next, pins, 4)).toBe(next);
  });

  it('packs at odd page widths (5 and 7 cells): two knobs a row, every tile inside the page', () => {
    for (const width of [5, 7]) {
      const packed = groupBoardByBlock(board, pins, width);
      const list = packed.boards['Page 1']!.filter((it) => !('kind' in it) || (it as { kind?: string }).kind !== 'hdiv');
      // the second control shares the first row (the old width/2 math put it at x = 4 on a 5-cell page)
      expect(list.find((it) => it.id === 'a2')!.x).toBe(2);
      for (const it of list) expect(it.x + it.w).toBeLessThanOrEqual(width);
      expect(groupBoardByBlock(packed, pins, width)).toBe(packed);
    }
  });

  it('clamps the page width (2..24) and leaves a single control untouched', () => {
    expect(groupBoardByBlock(board, pins, 99).boards['Page 1']!.find((it) => it.id === 'a2')).toMatchObject({ y: 0 });
    const one: BeBoard = { ...board, boards: { 'Page 1': [item('a1', 'kamp#1:1', 3, 5)] } };
    expect(groupBoardByBlock(one, pins, 4)).toBe(one);
  });
});
