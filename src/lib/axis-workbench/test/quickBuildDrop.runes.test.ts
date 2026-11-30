import { afterEach, describe, expect, it } from 'vitest';
import type { Cell } from '../../grid';
import { editor } from '../../editor.svelte';
import { quickBuild } from '../../quickBuild.svelte';
import type { QuickBuildCardView } from '../quickBuild/cards';
import { IDLE_QUICK_BUILD_ARM, armQuickBuildCard } from '../quickBuild/arm';

const CARD = {
  slug: 'amp', label: 'Amp', name: 'Amp 2', group: 'block', instance: 2, page: 118,
  state: 'available', baseEid: 118
} as QuickBuildCardView;

const cell = (row: number, col: number, kind: 'block' | 'shunt'): Cell => ({
  row, col, kind, effectId: kind === 'shunt' ? 1024 : 118, display: kind === 'shunt' ? 'Shunt' : 'Amp 1',
  pack: kind === 'shunt' ? null : 'Amp', color: '', fromRows: []
});

describe('Quick Build pointer drop via the live store (M12)', () => {
  const before = editor.layout;

  afterEach(() => {
    editor.layout = before;
    editor.toast = null;
    quickBuild.open = false;
    quickBuild.preview = null;
    quickBuild.cancelArm();
  });

  it('resolves the layout: an empty cell and a shunt are valid, a block cell is not', () => {
    editor.layout = { cells: [cell(1, 0, 'block')], shunts: [cell(2, 1, 'shunt')], rows: 4, cols: 6, name: 'T', model: 'FM3', crcValid: true };
    expect(quickBuild.dropTargetAt(0, 0)).toMatchObject({ valid: true, reason: 'empty' });
    expect(quickBuild.dropTargetAt(2, 1)).toMatchObject({ valid: true, reason: 'shunt' });
    expect(quickBuild.dropTargetAt(1, 0)).toMatchObject({ valid: false, reason: 'occupied' });
    expect(quickBuild.dropTargetAt(4, 0)).toMatchObject({ valid: false, reason: 'out-of-range' });
  });

  it('hover paints the grid preview; an occupied drop toasts and keeps the sidecar open', () => {
    editor.layout = { cells: [cell(0, 0, 'block')], shunts: [cell(2, 1, 'shunt')], rows: 4, cols: 6, name: 'T', model: 'FM3', crcValid: true };
    quickBuild.open = true;
    quickBuild.pointerHover(2, 1);
    expect(quickBuild.preview).toEqual({ row: 2, col: 1, valid: true });
    quickBuild.pointerHover(0, 0);
    expect(quickBuild.preview).toEqual({ row: 0, col: 0, valid: false });
    quickBuild.pointerHover(9, 9);
    expect(quickBuild.preview).toEqual({ row: 9, col: 9, valid: false });
    quickBuild.pointerHover(null, null);
    expect(quickBuild.preview).toBeNull();

    expect(quickBuild.pointerDrop(CARD, 0, 0)).toBe(false);
    expect(editor.toast?.text).toMatch(/already holds a block/);
    expect(quickBuild.open).toBe(true); // chained drags: a failed drop never closes the sidecar
  });

  it('a pointer drop clears a click-armed card, like pick() does', () => {
    editor.layout = { cells: [cell(0, 0, 'block')], shunts: [], rows: 4, cols: 6, name: 'T', model: 'FM3', crcValid: true };
    quickBuild.arm = armQuickBuildCard(IDLE_QUICK_BUILD_ARM, CARD);
    expect(quickBuild.arm.card?.name).toBe('Amp 2');
    quickBuild.pointerDrop(CARD, 0, 0); // refused target, but the arm must still be cleared
    expect(quickBuild.arm).toEqual(IDLE_QUICK_BUILD_ARM);
  });
});
