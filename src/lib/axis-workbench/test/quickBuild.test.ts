import { describe, expect, it } from 'vitest';
import type { BlockSummary } from '../../types';
import { quickBuildCards, quickBuildCatalog, type QuickBuildCardView } from '../quickBuild/cards';
import { catalogSignature, cellFromIdx, isOccupied, needsCatalogRefresh, occupancyKeys, quickBuildSessionPlan } from '../quickBuild/session';
import { cellPlacementSpotAt, cellPlacementSpots } from '../quickBuild/placement';
import { spotAtPointer, type PlacementSpot } from '../../workbench/svelte/placement';
import {
  IDLE_QUICK_BUILD_ARM,
  armQuickBuildCard,
  cancelQuickBuildArm,
  commitQuickBuildArm,
  quickBuildPlaceOp
} from '../quickBuild/arm';

const block = (slug: string, name: string, page: number): BlockSummary => ({ slug, name, page, paramCount: 0, typeCount: 0 });

// GET /blocks for a small model: 4 inputs (last is USB), 3 outputs, the FX loop pair, 2 amps, 4 delays, a looper.
const BLOCKS: BlockSummary[] = [
  ...[37, 38, 39, 40].map((page, i) => block('input', `Input ${i + 1}`, page)),
  ...[42, 43, 44].map((page, i) => block('output', `Output ${i + 1}`, page)),
  block('return', 'Return', 186),
  block('send', 'Send', 182),
  block('amp', 'Amp 1', 58),
  block('amp', 'Amp 2', 59),
  ...[70, 71, 72, 73].map((page, i) => block('delay', `Delay ${i + 1}`, page)),
  block('looper', 'Looper', 166)
];

const cardOf = (cards: QuickBuildCardView[], name: string): QuickBuildCardView => cards.find((card) => card.name === name)!;

describe('Quick Build cards (M8b)', () => {
  it('derives the model counts and the roster from GET /blocks', () => {
    const catalog = quickBuildCatalog(BLOCKS);
    expect(catalog.inputs).toBe(4);
    expect(catalog.outputs).toBe(3);
    expect(catalog.instances.amp).toBe(2);
    expect(catalog.instances.delay).toBe(4);
    expect(catalog.roster.find((row) => row.slug === 'amp')).toMatchObject({ name: 'Amp', page: 58, group: 'block' });
    expect(catalog.roster.find((row) => row.slug === 'send')?.group).toBe('loop');
  });

  it('orders the cards and names the last input USB', () => {
    expect(quickBuildCards(BLOCKS, []).map((card) => card.name)).toEqual([
      'Input 1', 'Input 2', 'Input 3', 'Input USB', 'Output 1', 'Output 2', 'Output 3',
      'Amp 1', 'Amp 2', 'Delay 1', 'Delay 2', 'Delay 3', 'Delay 4', 'Return', 'Send', 'Looper'
    ]);
  });

  it('marks only the placed INSTANCE present (a family can still add its free instances)', () => {
    const cards = quickBuildCards(BLOCKS, [{ row: 1, col: 2, effectId: 59 }]); // Amp 2 placed
    expect(cardOf(cards, 'Amp 2')).toMatchObject({ state: 'present', presentCell: { row: 1, col: 2 }, baseEid: 58 });
    expect(cardOf(cards, 'Amp 1')).toMatchObject({ state: 'available' });
    expect(cardOf(cards, 'Amp 1').presentCell).toBeUndefined();
    // both instances placed: both greyed
    const all = quickBuildCards(BLOCKS, [{ row: 0, col: 0, effectId: 58 }, { row: 1, col: 2, effectId: 59 }]);
    expect(cardOf(all, 'Amp 1').state).toBe('present');
    expect(cardOf(all, 'Amp 2').state).toBe('present');
  });

});

describe('Quick Build cell spots (M8b)', () => {
  const occupied = (row: number, col: number): boolean => row === 0 && col === 1;

  it('covers every cell and marks occupied cells invalid', () => {
    const spots = cellPlacementSpots(2, 3, occupied);
    expect(spots).toHaveLength(6);
    expect(spots.filter((spot) => !spot.valid).map((spot) => `${spot.row},${spot.col}:${spot.reason}`)).toEqual(['0,1:occupied']);
    expect(spots.find((spot) => spot.row === 1 && spot.col === 2)).toEqual({ row: 1, col: 2, valid: true, reason: 'empty' });
  });

  it('answers out-of-range requests with an invalid spot', () => {
    expect(cellPlacementSpotAt(2, 3, occupied, 0, 0)).toMatchObject({ valid: true, reason: 'empty' });
    expect(cellPlacementSpotAt(2, 3, occupied, 0, 1)).toMatchObject({ valid: false, reason: 'occupied' });
    expect(cellPlacementSpotAt(2, 3, occupied, 2, 0)).toMatchObject({ valid: false, reason: 'out-of-range' });
    expect(cellPlacementSpotAt(2, 3, occupied, -1, 0)).toMatchObject({ valid: false, reason: 'out-of-range' });
    expect(cellPlacementSpotAt(2, 3, occupied, 0, 3)).toMatchObject({ valid: false, reason: 'out-of-range' });
  });
});

describe('Quick Build arm machine (M8b)', () => {
  const amp = cardOf(quickBuildCards(BLOCKS, []), 'Amp 2');
  const delay = cardOf(quickBuildCards(BLOCKS, []), 'Delay 3');
  const empty = { row: 2, col: 1, valid: true, reason: 'empty' as const };
  const taken = { row: 0, col: 0, valid: false, reason: 'occupied' as const };

  it('arms, swaps, and cancels', () => {
    const armed = armQuickBuildCard(IDLE_QUICK_BUILD_ARM, amp);
    expect(armed.card?.name).toBe('Amp 2');
    const swapped = armQuickBuildCard(armed, delay);
    expect(swapped.card?.name).toBe('Delay 3');
    expect(cancelQuickBuildArm(swapped)).toBe(IDLE_QUICK_BUILD_ARM);
    expect(cancelQuickBuildArm(IDLE_QUICK_BUILD_ARM)).toBe(IDLE_QUICK_BUILD_ARM);
  });

  it('emits the existing place op for a valid spot and refuses invalid/idle arms', () => {
    const state = armQuickBuildCard(IDLE_QUICK_BUILD_ARM, amp);
    expect(quickBuildPlaceOp(state, empty)).toEqual({ kind: 'place', row: 2, col: 1, blockId: 59, display: 'Amp 2' });
    expect(quickBuildPlaceOp(state, taken)).toBeNull();
    expect(quickBuildPlaceOp(IDLE_QUICK_BUILD_ARM, empty)).toBeNull();
  });

  it('commits once and spends the arm', () => {
    const state = armQuickBuildCard(IDLE_QUICK_BUILD_ARM, delay);
    const first = commitQuickBuildArm(state, empty);
    expect(first.op).toEqual({ kind: 'place', row: 2, col: 1, blockId: 72, display: 'Delay 3' });
    expect(first.state).toEqual({ card: null, committed: true });
    const second = commitQuickBuildArm(first.state, empty);
    expect(second.op).toBeNull();
    expect(second.state).toBe(first.state);
    expect(commitQuickBuildArm(IDLE_QUICK_BUILD_ARM, empty).op).toBeNull();
  });
});

describe('Quick Build store pieces (M8b)', () => {
  it('derives occupancy from cells + shunts', () => {
    const keys = occupancyKeys([{ row: 0, col: 1 }, { row: 2, col: 3 }]);
    expect([...keys].sort()).toEqual(['0,1', '2,3']);
    expect(isOccupied(keys, 0, 1)).toBe(true);
    expect(isOccupied(keys, 1, 1)).toBe(false);
  });

  it('plans the session label and per-cell validity', () => {
    const amp = cardOf(quickBuildCards(BLOCKS, []), 'Amp 2');
    const plan = quickBuildSessionPlan(amp, 2, 3, (row, col) => row === 0 && col === 1);
    expect(plan.label).toBe('Place Amp 2');
    expect(plan.spots).toHaveLength(6);
    expect(plan.spots.filter((spot) => !spot.valid).map((spot) => `${spot.row},${spot.col}:${spot.reason}`)).toEqual(['0,1:occupied']);
  });

  it('re-latches the /blocks catalog on reconnect or a device swap', () => {
    const fm3 = catalogSignature('online', 0x11);
    expect(needsCatalogRefresh(0, '', fm3)).toBe(true); // first load
    expect(needsCatalogRefresh(35, fm3, fm3)).toBe(false); // cached
    expect(needsCatalogRefresh(35, fm3, catalogSignature('offline', 0x11))).toBe(true); // reconnect
    expect(needsCatalogRefresh(35, fm3, catalogSignature('online', 0x12))).toBe(true); // device swap
  });

  it('commits only on a pointer that hits a spot (an off-grid click places nothing)', () => {
    const spot: PlacementSpot = { id: 'cell:0,0', kind: 'cell', rect: { left: 0, top: 0, width: 10, height: 10 }, label: 'r1c1', cell: { row: 0, col: 0 }, invalid: false };
    const card = cardOf(quickBuildCards(BLOCKS, []), 'Amp 2');
    const armed = armQuickBuildCard(IDLE_QUICK_BUILD_ARM, card);
    const hit = spotAtPointer([spot], { x: 5, y: 5 });
    expect(hit?.cell).toEqual({ row: 0, col: 0 });
    const hitOp = hit ? commitQuickBuildArm(armed, cellPlacementSpotAt(1, 1, () => false, hit.cell!.row, hit.cell!.col)).op : null;
    expect(hitOp).toMatchObject({ kind: 'place', row: 0, col: 0, display: 'Amp 2' });
    const miss = spotAtPointer([spot], { x: 50, y: 50 });
    expect(miss).toBeUndefined();
    // no spot = no commit call (the session's cellSpot returns undefined for a pointer miss)
    const missOp = miss ? commitQuickBuildArm(armed, cellPlacementSpotAt(1, 1, () => false, miss.cell!.row, miss.cell!.col)).op : null;
    expect(missOp).toBeNull();
  });

  it('parses a grid cell index (and rejects garbage)', () => {
    expect(cellFromIdx('1,2')).toEqual({ row: 1, col: 2 });
    expect(cellFromIdx('0,0')).toEqual({ row: 0, col: 0 });
    expect(cellFromIdx('')).toBeNull();
    expect(cellFromIdx('x,y')).toBeNull();
    expect(cellFromIdx(undefined)).toBeNull();
  });
});
