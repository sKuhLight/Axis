// The shared drag ghost (F6): components are never unit-mounted (node-env vitest), so this guards the
// load-bearing markup contract — portalled layer, zoom compensation, tile colours and the two consumers
// swapping their private ghosts for it.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const GHOST = readFileSync(new URL('./BlockDragGhost.svelte', import.meta.url), 'utf8');
const GRID = readFileSync(new URL('./SignalGrid.svelte', import.meta.url), 'utf8');
const QUICK_BUILD = readFileSync(new URL('./QuickBuildGrid.svelte', import.meta.url), 'utf8');

describe('BlockDragGhost', () => {
  it('is a fixed, inert, viewport-wide layer portalled to <body>', () => {
    expect(GHOST).toMatch(/import \{ portal \} from '\.\/portal'/);
    expect(GHOST).toContain('use:portal');
    expect(GHOST).toMatch(/\.bdg-layer \{[\s\S]{0,200}position: fixed;[\s\S]{0,80}inset: 0;[\s\S]{0,80}z-index: 1000;[\s\S]{0,60}pointer-events: none/);
  });

  it('compensates the <html> zoom twice-measured (gBCR / offsetWidth), on mount and on resize', () => {
    expect(GHOST).toMatch(/zoom = visual \/ layerEl\.offsetWidth/);
    expect(GHOST).toMatch(/getBoundingClientRect\(\)\.width/);
    expect(GHOST).toContain('translate({x / zoom}px, {y / zoom}px)');
    expect(GHOST).toMatch(/addEventListener\('resize', onResize\)/);
  });

  it('draws a grid tile: family gradient/ink, accent border shade, glyph + label, tilted with a shadow', () => {
    expect(GHOST).toMatch(/gridTileBackground\(accent, light\)/);
    expect(GHOST).toMatch(/gridTileInk\(accent, light\)/);
    expect(GHOST).toMatch(/shade\(accent, light \? 0\.2 : -0\.3\)/);
    expect(GHOST).toContain('<BlockGlyph {glyph} />');
    expect(GHOST).toContain('rotate(-3deg)');
    expect(GHOST).toMatch(/\.bdg-chip \{[\s\S]{0,400}box-shadow/);
  });

  it('spreads `attrs` onto the chip, so data-quick-build-ghost survives', () => {
    expect(GHOST).toMatch(/\{\.\.\.attrs\}/);
  });

  it('has no hex colour literals (accent colours are computed, theme inks are tokens)', () => {
    const style = GHOST.slice(GHOST.indexOf('<style>'));
    expect(style.match(/#[0-9a-fA-F]{3,8}\b/gu) ?? []).toEqual([]);
  });
});

describe('the grid and Quick Build share the ghost', () => {
  it('SignalGrid renders BlockDragGhost for a move and keeps the dimmed source tile', () => {
    expect(GRID).toMatch(/import BlockDragGhost from '\.\/BlockDragGhost\.svelte'/);
    expect(GRID).toMatch(/<BlockDragGhost[\s\S]{0,240}label=\{moveCell\.kind === 'shunt' \? 'Shunt' : cat\.short\}/);
    expect(GRID).not.toMatch(/\.ghost \{/);
    expect(GRID).toContain('class:moving={moveMode && moveCell === cell}');
  });

  it('QuickBuildGrid renders BlockDragGhost with the flyout guard attribute and dims the dragged card', () => {
    expect(QUICK_BUILD).toMatch(/import BlockDragGhost from '\.\/BlockDragGhost\.svelte'/);
    expect(QUICK_BUILD).toMatch(/<BlockDragGhost[\s\S]{0,320}attrs=\{\{ 'data-quick-build-ghost': '' \}\}/);
    expect(QUICK_BUILD).not.toMatch(/\.qb-ghost \{/);
    expect(QUICK_BUILD).toContain("class:dragging={!!ghost && ghost.card === card}");
    expect(QUICK_BUILD).toMatch(/\.qb-card\.dragging \{\s*opacity: 0\.3;/);
  });
});
