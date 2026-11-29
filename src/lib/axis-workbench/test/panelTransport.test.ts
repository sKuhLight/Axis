import { describe, expect, it } from 'vitest';
import type { WidgetInstance } from '../../workbench';
import { convertPanelWidgets, isPanelTransportWidget, type PanelPinResolution } from '../panelTransport';
import { buildPanelCatalog, PANEL_BOARD_PAGE } from '../panelBoardModel';
import type { BeBoard } from '../../blockEditor/boardModel';

const param = (id: string, eid: number, pid: number, over: Partial<WidgetInstance> = {}): WidgetInstance => ({
  id,
  type: 'axis.paramControl',
  zone: 'panel:qc1',
  order: 0,
  size: 'default',
  binding: { kind: 'axis.paramControl', version: 1, target: { effectId: eid, paramId: pid, block: `Block ${eid}`, param: `P${pid}`, label: `P${pid}` } },
  state: { block: `Block ${eid}`, label: `P${pid}`, color: '#123456' },
  ...over
});

const favourite = (id: string, slug: string, instance: number, over: Partial<WidgetInstance> = {}): WidgetInstance => ({
  id,
  type: 'axis.blockFavorite',
  zone: 'panel:qc1',
  order: 0,
  size: 'default',
  state: { slug, instance, label: `${slug} ${instance}` },
  ...over
});

const divider = (id: string, label: string): WidgetInstance => ({ id, type: 'axis.divider', zone: 'panel:qc1', order: 0, size: 'default', state: { label } });

const resolver = (map: Record<number, PanelPinResolution>) => (_w: WidgetInstance, eid: number) => map[eid] ?? null;

const single = (board: BeBoard) => board.boards[PANEL_BOARD_PAGE] ?? [];

describe('panel widget conversion (M11 B1)', () => {
  it('keeps two blocks’ same param id apart and converts once', () => {
    const widgets = [param('w1', 10, 3), param('w2', 11, 3)];
    const resolve = resolver({
      10: { slug: 'amp', instance: 1, label: 'Gain', blockLabel: 'Amp 1' },
      11: { slug: 'drive', instance: 2, label: 'Drive', blockLabel: 'Drive 2' }
    });
    const first = convertPanelWidgets({ state: undefined, widgets, resolve });
    expect(first.changed).toBe(true);
    expect(single(first.board).map((it) => ('key' in it ? it.key : it.kind))).toEqual(['kamp#1:3', 'kdrive#2:3']);
    // the item carries its own block identity (never only the key)
    expect(single(first.board)[0]).toMatchObject({ effectId: 10, paramId: 3, slug: 'amp' });
    expect(single(first.board)[1]).toMatchObject({ effectId: 11, paramId: 3, slug: 'drive' });
    expect(Object.keys(first.pins)).toEqual(['kamp#1:3', 'kdrive#2:3']);
    expect(first.pins['kamp#1:3']).toMatchObject({ effectId: 10, paramId: 3, label: 'Gain', blockLabel: 'Amp 1' });
    expect(first.removeWidgetIds).toEqual(['w1', 'w2']);
    expect(first.board.variantSig).toBe('axis-quick-controls');
    // same widgets again: nothing changes, the board is the same reference
    const second = convertPanelWidgets({ state: { board: first.board, pins: first.pins }, widgets, resolve });
    expect(second.changed).toBe(false);
    expect(second.board).toBe(first.board);
    expect(single(second.board)).toHaveLength(2);
    expect(second.pins).toEqual(first.pins);
  });

  it('keeps an unresolved pin (unknown block right now) with its last label and kind, never dropped', () => {
    const w = param('w1', 58, 12, {
      binding: { kind: 'axis.paramControl', version: 1, target: { effectId: 58, paramId: 12, block: 'Amp 2', param: 'Sustain', label: 'Sustain' } },
      state: { block: 'Amp 2', label: 'Sustain' }
    });
    const r = convertPanelWidgets({ state: undefined, widgets: [w] });
    const key = 'keid:58:12';
    expect(single(r.board)[0]).toMatchObject({ key, view: 'knob' });
    expect(r.pins[key]).toMatchObject({ blockKey: 'eid:58', slug: '', instance: 0, label: 'Sustain', blockLabel: 'Amp 2' });
    // the synthetic catalog keeps it visible (normalization will not drop it)
    expect(buildPanelCatalog(r.pins, {}).byKey.get(key)).toBeDefined();
    // and a later conversion does not duplicate it
    const again = convertPanelWidgets({ state: { board: r.board, pins: r.pins }, widgets: [w] });
    expect(again.changed).toBe(false);
    expect(single(again.board)).toHaveLength(1);
  });

  it('a favourite becomes one action item per block instance (and survives a later conversion)', () => {
    const fav = favourite('f1', 'amp', 2);
    const first = convertPanelWidgets({ state: undefined, widgets: [fav] });
    expect(first.changed).toBe(true);
    const item = single(first.board)[0];
    expect(item).toMatchObject({ id: 'fav:amp#2', key: 'samp#2', view: 'action', w: 2, h: 2, slug: 'amp' });
    expect(first.actions['samp#2']).toMatchObject({ slug: 'amp', instance: 2, label: 'amp 2' });
    expect(first.removeWidgetIds).toEqual(['f1']);
    const twice = convertPanelWidgets({ state: { board: first.board, pins: {}, actions: first.actions }, widgets: [fav] });
    expect(twice.changed).toBe(false);
    expect(single(twice.board)).toHaveLength(1);
    // the duplicate rule: a second favourite widget of the same instance adds nothing
    const dup = convertPanelWidgets({ state: { board: first.board, actions: first.actions }, widgets: [favourite('f2', 'amp', 2)] });
    expect(dup.changed).toBe(false);
    expect(single(dup.board)).toHaveLength(1);
    expect(dup.removeWidgetIds).toEqual(['f2']);
  });

  it('a divider becomes an hdiv on the row its order index fell on, once', () => {
    const widgets = [param('w1', 10, 1), divider('d1', 'Lead'), param('w2', 10, 2)];
    const resolve = resolver({ 10: { slug: 'amp', instance: 1 } });
    const r = convertPanelWidgets({ state: { cols: 4 }, widgets, resolve });
    expect(single(r.board).map((it) => [it.id, it.x, it.y])).toEqual([
      ['pin:amp#1:1', 0, 0],
      ['d1', 0, 2],
      ['pin:amp#1:2', 0, 2]
    ]);
    expect(single(r.board)[1]).toMatchObject({ kind: 'hdiv', w: 4, h: 0, label: 'Lead' });
    const twice = convertPanelWidgets({ state: { board: r.board, pins: r.pins, cols: 4 }, widgets, resolve });
    expect(twice.changed).toBe(false);
    expect(single(twice.board)).toHaveLength(3);
  });

  it('a board that already holds the divider (same id) is left exactly as it is', () => {
    const board: BeBoard = { v: 2, pageOrder: [PANEL_BOARD_PAGE], page: PANEL_BOARD_PAGE, boards: { [PANEL_BOARD_PAGE]: [{ id: 'd1', kind: 'hdiv', x: 2, y: 7, w: 4, h: 0, label: 'Kept' }] } };
    const r = convertPanelWidgets({ state: { board }, widgets: [divider('d1', 'Other')], resolve: () => null });
    expect(r.changed).toBe(false);
    expect(single(r.board)[0]).toMatchObject({ id: 'd1', x: 2, y: 7, label: 'Kept' });
    expect(r.removeWidgetIds).toEqual(['d1']);
  });

  it('re-adds a registered pin whose item is gone (registry is the identity)', () => {
    const empty: BeBoard = { v: 2, pageOrder: [PANEL_BOARD_PAGE], page: PANEL_BOARD_PAGE, variantSig: 'axis-quick-controls', boards: { [PANEL_BOARD_PAGE]: [] } };
    const pins = { 'kamp#1:3': { key: 'kamp#1:3', blockKey: 'amp#1', slug: 'amp', instance: 1, effectId: 10, paramId: 3, kind: 'cont' as const, label: 'Gain', blockLabel: 'Amp 1', views: ['fader' as const] } };
    const r = convertPanelWidgets({ state: { board: empty, pins }, widgets: [param('w1', 10, 3)], resolve: resolver({ 10: { slug: 'amp', instance: 1 } }) });
    expect(r.changed).toBe(true);
    expect(single(r.board)[0]).toMatchObject({ key: 'kamp#1:3', view: 'fader' });
    expect(r.pins).toEqual(pins); // the stored pin (its label/view) wins
  });

  it('uses the widget own kind before defaulting to cont, and clamps the legacy width', () => {
    const toggle = param('w1', 58, 12, { state: { block: 'Amp 2', label: 'Sustain', kind: 'toggle' } });
    const r = convertPanelWidgets({ state: undefined, widgets: [toggle] });
    expect(r.pins['eeid:58:12']).toMatchObject({ kind: 'toggle', views: ['button', 'switch'] });
    expect(single(r.board)[0]).toMatchObject({ view: 'button' });
    // state.cols is clamped 2..24 (default 4)
    const wide = convertPanelWidgets({ state: { cols: 99 }, widgets: [divider('d1', 'A')] });
    expect(single(wide.board)[0]).toMatchObject({ kind: 'hdiv', w: 24 });
    const narrow = convertPanelWidgets({ state: { cols: 1 }, widgets: [divider('d2', 'A')] });
    expect(single(narrow.board)[0]).toMatchObject({ kind: 'hdiv', w: 2 });
  });

  it('leaves a foreign widget alone (not converted, not removed)', () => {
    const tuner: WidgetInstance = { id: 't1', type: 'axis.tuner', zone: 'panel:qc1', order: 0, size: 'default' };
    const r = convertPanelWidgets({ state: undefined, widgets: [tuner] });
    expect(r.changed).toBe(false);
    expect(r.removeWidgetIds).toEqual([]);
    expect(single(r.board)).toEqual([]);
    expect(isPanelTransportWidget(tuner)).toBe(false);
    expect(isPanelTransportWidget(param('w', 1, 1))).toBe(true);
  });
});
