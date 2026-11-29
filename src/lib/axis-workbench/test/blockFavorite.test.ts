import { describe, expect, it } from 'vitest';
import { createEmptyWorkbenchDocument, createWorkbenchController, selectActiveLayout } from '../../workbench';
import { AXIS_WORKBENCH_WIDGET_TYPES } from '../axisWorkbenchRegistryManifest';
import { AXIS_WIDGET_EST_WIDTHS, axisWidgetEstWidth } from '../widgets/widgetEstWidths';
import {
  BLOCK_FAVORITE_TYPE,
  QUICK_BUILD_DRAG_MIME,
  addFavoriteCommands,
  favoriteCard,
  favoriteFromPayload,
  favoriteState,
  findFavoriteWidget,
  favoriteArmPlan,
  favoriteDropPlan,
  nextFavoriteWidgetId
} from '../quickBuild/favorites';
import { quickBuildCards } from '../quickBuild/cards';
import { IDLE_QUICK_BUILD_ARM, armQuickBuildCard, quickBuildPlaceOp } from '../quickBuild/arm';
import type { BlockSummary } from '../../types';

const zone = 'panel:axis.customPanel' as const;
const block = (slug: string, name: string, page: number): BlockSummary => ({ slug, name, page, paramCount: 0, typeCount: 0 });
const BLOCKS: BlockSummary[] = [block('amp', 'Amp 1', 58), block('amp', 'Amp 2', 59)];
const CARDS = quickBuildCards(BLOCKS, []);

describe('block favourites (M8c)', () => {
  it('is a registered widget with an estimated width', () => {
    expect(AXIS_WORKBENCH_WIDGET_TYPES).toContain(BLOCK_FAVORITE_TYPE);
    expect(AXIS_WIDGET_EST_WIDTHS[BLOCK_FAVORITE_TYPE]).toBe(120);
    expect(axisWidgetEstWidth(BLOCK_FAVORITE_TYPE)).toBe(120);
  });

  it('parses the drag payload (JSON, and the legacy slug:instance form)', () => {
    expect(QUICK_BUILD_DRAG_MIME).toBe('application/x-axis-quick-build');
    expect(favoriteFromPayload(JSON.stringify({ slug: 'amp', instance: 2, label: 'Amp 2' }))).toEqual({ slug: 'amp', instance: 2, label: 'Amp 2' });
    expect(favoriteFromPayload(JSON.stringify({ slug: 'amp', instance: 2 }))).toEqual({ slug: 'amp', instance: 2, label: 'amp 2' });
    expect(favoriteFromPayload('amp:2')).toEqual({ slug: 'amp', instance: 2, label: 'amp 2' });
    expect(favoriteFromPayload('')).toBeNull();
    expect(favoriteFromPayload(JSON.stringify({ slug: '', instance: 2 }))).toBeNull();
    expect(favoriteFromPayload(JSON.stringify({ slug: 'amp', instance: 0 }))).toBeNull();
  });

  it('normalises the persisted state and keeps the empty card disabled', () => {
    expect(favoriteState({ slug: 'amp', instance: 2, label: 'Amp 2' })).toEqual({ slug: 'amp', instance: 2, label: 'Amp 2' });
    expect(favoriteState(undefined)).toEqual({ slug: '', instance: 1, label: '' });
    expect(favoriteState({ slug: '', instance: 9, label: '' })).toEqual({ slug: '', instance: 9, label: '' });
    expect(favoriteState({ slug: 'amp' })).toEqual({ slug: 'amp', instance: 1, label: 'amp 1' });
  });

  it('finds an existing favourite of the same slug+instance (the duplicate rule focuses it)', () => {
    const widgets = [
      { id: 'a', type: BLOCK_FAVORITE_TYPE, state: { slug: 'amp', instance: 2, label: 'Amp 2' } },
      { id: 'b', type: 'axis.preset' },
      { id: 'c', type: BLOCK_FAVORITE_TYPE, state: { slug: 'amp', instance: 1, label: 'Amp 1' } }
    ];
    expect(findFavoriteWidget(widgets, 'amp', 2)).toBe('a');
    expect(findFavoriteWidget(widgets, 'amp', 3)).toBeNull();
  });

  it('matches slug+instance, never the label', () => {
    const widgets = [
      { id: 'a', type: BLOCK_FAVORITE_TYPE, state: { slug: 'amp', instance: 2, label: 'Custom' } },
      { id: 'b', type: BLOCK_FAVORITE_TYPE, state: { slug: 'amp', instance: 1, label: 'Amp 2' } }
    ];
    expect(findFavoriteWidget(widgets, 'amp', 2)).toBe('a'); // label says "Custom" but slug+instance match
    expect(findFavoriteWidget(widgets, 'amp', 2)).not.toBe('b'); // label "Amp 2" must not win instance 1
  });

  it('arms the server eid from the catalog, and nothing for an unknown card', () => {
    const known = favoriteArmPlan({ slug: 'amp', instance: 2, label: 'Amp 2' }, CARDS);
    expect(known).toMatchObject({ blockId: 59, card: { name: 'Amp 2' } });
    expect(favoriteArmPlan({ slug: 'amp', instance: 9, label: 'Amp 9' }, CARDS)).toBeNull();
    expect(favoriteArmPlan({ slug: '', instance: 1, label: '' }, CARDS)).toBeNull();
  });

  it('plans the drop: malformed payload adds nothing, a hidden favourite is unhidden/moved, a new one is added', () => {
    const widgets = [
      { id: 'hidden', type: BLOCK_FAVORITE_TYPE, zone: 'hidden', state: { slug: 'amp', instance: 2, label: 'Amp 2' } },
      { id: 'other', type: BLOCK_FAVORITE_TYPE, zone: 'panel:other', state: { slug: 'amp', instance: 1, label: 'Amp 1' } }
    ];
    expect(favoriteDropPlan('not json', widgets, zone)).toBeNull();
    expect(favoriteDropPlan('', widgets, zone)).toBeNull();
    expect(favoriteDropPlan(JSON.stringify({ slug: 'amp', instance: 2 }), widgets, zone)).toEqual({ kind: 'focus', id: 'hidden', move: true });
    expect(favoriteDropPlan(JSON.stringify({ slug: 'amp', instance: 1 }), widgets, zone)).toEqual({ kind: 'focus', id: 'other', move: true });
    expect(favoriteDropPlan('amp:2', widgets, zone)).toEqual({ kind: 'focus', id: 'hidden', move: true });
    expect(favoriteDropPlan(JSON.stringify({ slug: 'cab', instance: 1, label: 'Cab 1' }), widgets, zone)).toEqual({
      kind: 'add',
      state: { slug: 'cab', instance: 1, label: 'Cab 1' }
    });
    // a same-zone favourite is focused in place (no move)
    expect(favoriteDropPlan(JSON.stringify({ slug: 'amp', instance: 3 }), [
      { id: 'here', type: BLOCK_FAVORITE_TYPE, zone, state: { slug: 'amp', instance: 3, label: 'Amp 3' } }
    ], zone)).toEqual({ kind: 'focus', id: 'here', move: false });
  });

  it('mints a collision-free id and adds the widget at the drop index', () => {
    expect(nextFavoriteWidgetId([])).toBe('axis.favorite.1');
    expect(nextFavoriteWidgetId(['axis.favorite.1', 'axis.favorite.3'])).toBe('axis.favorite.2');
    const [cmd] = addFavoriteCommands(zone, 2, { slug: 'amp', instance: 2, label: 'Amp 2' }, ['axis.favorite.1']);
    expect(cmd).toMatchObject({
      type: 'widget.add',
      zone,
      index: 2,
      widget: { id: 'axis.favorite.2', type: BLOCK_FAVORITE_TYPE, zone, order: 2, state: { slug: 'amp', instance: 2, label: 'Amp 2' } }
    });
  });

  it('arms the same place op as a flyout card', () => {
    const state = { slug: 'amp', instance: 2, label: 'Amp 2' };
    const card = favoriteCard(state, CARDS)!;
    expect(card.name).toBe('Amp 2');
    const armed = armQuickBuildCard(IDLE_QUICK_BUILD_ARM, card);
    const op = quickBuildPlaceOp(armed, { row: 1, col: 3, valid: true, reason: 'empty' });
    expect(op).toEqual({ kind: 'place', row: 1, col: 3, blockId: 59, display: 'Amp 2' });
    expect(favoriteCard({ slug: 'amp', instance: 9, label: 'Amp 9' }, CARDS)).toBeNull();
  });

  it('adds the favourite through the reducer at the requested zone index', () => {
    const controller = createWorkbenchController(createEmptyWorkbenchDocument({ profileId: 'p', layoutId: 'l' }));
    controller.dispatch({ type: 'zone.ensure', zone: { id: zone, label: 'Panel', orientation: 'horizontal', acceptsGroups: true } });
    controller.dispatchMany(addFavoriteCommands(zone, 0, { slug: 'amp', instance: 2, label: 'Amp 2' }, []));
    const widget = selectActiveLayout(controller.document)!.widgets['axis.favorite.1']!;
    expect(widget).toMatchObject({ type: BLOCK_FAVORITE_TYPE, zone, order: 0, state: { slug: 'amp', instance: 2, label: 'Amp 2' } });
  });
});
