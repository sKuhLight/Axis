import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { quickBuildDropAt, type QuickBuildCellKind } from '../quickBuild/drop';

const SHELL = readFileSync(new URL('../../PaletteShell.svelte', import.meta.url), 'utf8');
const FLYOUT = readFileSync(new URL('../../QuickBuildFlyout.svelte', import.meta.url), 'utf8');
// The chips, their styles and the pointer drag live in the ONE shared grid (flyout + docked panel).
const GRID = readFileSync(new URL('../../QuickBuildGrid.svelte', import.meta.url), 'utf8');
const STORE = readFileSync(new URL('../../quickBuild.svelte.ts', import.meta.url), 'utf8');

const kinds = (map: Record<string, QuickBuildCellKind>) => (row: number, col: number): QuickBuildCellKind =>
  map[`${row},${col}`] ?? 'empty';

describe('Quick Build pointer drop validity (M12)', () => {
  it('accepts an empty cell and a shunt; refuses a block cell and every off-grid point', () => {
    const k = kinds({ '0,1': 'shunt', '1,0': 'block' });
    expect(quickBuildDropAt(3, 4, k, 2, 2)).toEqual({ row: 2, col: 2, valid: true, reason: 'empty' });
    // a shunt is REPLACEABLE (the grid's place() swaps it in one undoable step)
    expect(quickBuildDropAt(3, 4, k, 0, 1)).toEqual({ row: 0, col: 1, valid: true, reason: 'shunt' });
    expect(quickBuildDropAt(3, 4, k, 1, 0)).toEqual({ row: 1, col: 0, valid: false, reason: 'occupied' });
    for (const [r, c] of [[-1, 0], [0, -1], [3, 0], [0, 4], [1.5, 1]]) {
      expect(quickBuildDropAt(3, 4, k, r, c)).toMatchObject({ valid: false, reason: 'out-of-range' });
    }
  });
});

describe('Quick Build sidecar markup (M12)', () => {
  it('is a scrim-less fixed panel: no overlay, pointer-events pass through, ✕ + Esc', () => {
    expect(FLYOUT).toMatch(/<PaletteShell[\s\S]{0,240}sidecar/);
    expect(FLYOUT).not.toContain('overlay');
    expect(FLYOUT).not.toContain('passThrough={quickBuild.dragging}');
    expect(FLYOUT).toContain('escapeAnywhere');
    expect(SHELL).toMatch(/\.bg\.sidecar \{[\s\S]{0,260}background: none/);
    expect(SHELL).toMatch(/\.bg\.sidecar \{[\s\S]{0,320}pointer-events: none/);
    expect(SHELL).toMatch(/\.bg\.sidecar \.card \{[\s\S]{0,320}pointer-events: auto/);
    // desktop: the right panel; phone: a bottom sheet
    expect(SHELL).toMatch(/\.bg\.sidecar\.mob \{/);
    expect(SHELL).toContain('aria-label="Close Quick Build"');
    // outside clicks must not close it (only ✕ / Esc)
    expect(SHELL).toContain('onclick={sidecar ? undefined : () => onClose()}');
    // a close mid-drag drops the retract state; the shared grid's unmount clears the ghost/preview
    expect(FLYOUT).toMatch(/if \(quickBuild\.open\) return;[\s\S]{0,80}retracted = false/);
    expect(GRID).toMatch(/if \(!press\) return;[\s\S]{0,160}ghost = null/);
  });

  it('a press never gets stuck: a window release/cancel or blur ends it, unmount clears it', () => {
    // capture can fail or the card can be removed mid-press; without the fallback `press` stays set and
    // both the outside-click close and the retract stay dead
    expect(GRID).toMatch(/addEventListener\('pointerup', release\)/);
    expect(GRID).toMatch(/addEventListener\('pointercancel', release\)/);
    expect(GRID).toMatch(/addEventListener\('blur', blur\)/);
    expect(GRID).toMatch(/if \(press && e\.pointerId === press\.id\) endPress\(e, false\)/);
    // the effect's cleanup clears it on unmount
    expect(GRID).toMatch(/removeEventListener\('blur', blur\);[\s\S]{0,80}press = null/);
  });

  it('tiles are the grid chip (family gradient + glyph + label); present is ✓-dimmed', () => {
    expect(GRID).toContain("import BlockGlyph from './BlockGlyph.svelte'");
    expect(GRID).toContain('catFor(packFor(card.name), baseName(card.name))');
    expect(GRID).toContain('gridTileBackground(');
    expect(GRID).toContain("class:present={card.state === 'present'}");
    expect(GRID).toMatch(/card\.state === 'present'[\s\S]{0,120}✓/);
    // a present card never starts a drag
    expect(GRID).toMatch(/if \(card\.state !== 'available' \|\| event\.button !== 0\) return;/);
  });

  it('the drag is pointer-based: capture, a ghost, elementFromPoint on [data-idx]', () => {
    expect(GRID).toContain('setPointerCapture');
    expect(GRID).toContain("closest?.('[data-idx]')");
    expect(GRID).toContain('data-quick-build-ghost');
    expect(GRID).toContain('quickBuild.pointerHover(');
    expect(GRID).toContain('quickBuild.pointerDrop(');
  });

  it('the store drop uses the shunt-aware rule and never closes the sidecar', () => {
    expect(STORE).toContain('quickBuildDropAt(');
    expect(STORE).toMatch(/pointerDrop\([\s\S]{0,1000}editor\.place\(row, col, card\.page \+ card\.instance - 1, card\.name\)/);
    const body = STORE.slice(STORE.indexOf('pointerDrop('), STORE.indexOf('endDrag(): void'));
    expect(body).toContain('this.cancelArm()');
    expect(body).not.toContain('this.open = false');
  });
});
