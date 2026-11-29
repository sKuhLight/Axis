import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// M10 H: the four EQ render styles live in the tile and are chosen from its View menu. Components are never
// mounted in the node suite, so the wiring is read from the sources; the style rules are covered by
// eqTileStyle.test.ts and the board by boardModel.test.ts.
const CONTROL = readFileSync(new URL('./BeControl.svelte', import.meta.url), 'utf8');
const GRAPH = readFileSync(new URL('../EQGraph.svelte', import.meta.url), 'utf8');
const SURFACE = readFileSync(new URL('./BeSurface.svelte', import.meta.url), 'utf8');
const ARRANGE = readFileSync(new URL('./beArrange.svelte.ts', import.meta.url), 'utf8');
const HOST = readFileSync(new URL('./beHost.ts', import.meta.url), 'utf8');
const BAR = readFileSync(new URL('./BeArrangeBar.svelte', import.meta.url), 'utf8');
const PANEL = readFileSync(new URL('../axis-workbench/panels/AxisCustomPanel.svelte', import.meta.url), 'utf8');

describe('EQ render styles in the tile (M10 H)', () => {
  it('reads the style from the tile and renders curve / curve+faders / faders / knobs', () => {
    expect(CONTROL).toContain("const eqTile = $derived(eqStyleOf((item as BeControl).eqStyle))");
    expect(CONTROL).toContain("eqTile === 'faders'");
    expect(CONTROL).toContain("eqTile === 'knobs'");
    expect(CONTROL).toContain("eqTile === 'curve+faders'");
    // the curve branch is the default (no style / the curve)
    expect(CONTROL).toMatch(/<EQGraph bands=\{eqBands\}/);
  });

  it('keeps every band control in each style: the same bands feed curve, faders and knobs', () => {
    expect(CONTROL).toMatch(/const eqBandControls = \$derived\.by\(\(\) =>\s*eqBands\.flatMap/);
    expect(CONTROL).toContain('data-eq-fader={band.key}');
    expect(CONTROL).toContain('data-eq-knob={band.key}');
    expect(CONTROL).toContain('onInput={(v) => host.eqSet(band.gain, v)}');
    expect(CONTROL).toContain('function eqDown(e: PointerEvent, p: NamedParam)');
    expect(CONTROL).toContain('host.eqSet(eqDrag.p,');
    // the band faders/knobs are disabled while arranging, like the curve
    expect(CONTROL.match(/style:pointer-events=\{ed \? 'none' : 'auto'\}/g)!.length).toBeGreaterThanOrEqual(3);
  });

  it('the Style segment lives in the Arrange bar (like View and Size), not on the tile (M15 chip removed)', () => {
    // no per-tile chip / popover any more: the tile only renders the style it is given
    expect(CONTROL).not.toContain('data-eq-style-chip');
    expect(CONTROL).not.toContain('data-eq-style-menu');
    expect(CONTROL).not.toContain('EQ_TILE_STYLES');
    // the bar's segment sits after View and before Size, one button per style, current pressed
    expect(BAR).toContain('aria-label="Style"');
    expect(BAR).toContain('data-be-ab-style');
    expect(BAR).toContain('data-be-ab-style-${style}');
    expect(BAR).toContain('{#each sel.styles as style (style)}');
    expect(BAR).toContain('aria-pressed={style === sel.style}');
    expect(BAR).toContain('actions.style(style)');
    // the hook stays opt-in (the control menu still uses it) and the block editor wires it through the
    // arrange history; the quick-controls panel cannot host an eq tile, so it deliberately has no hook
    expect(HOST).toContain('eqStyle?(item: BeItem, style: EqTileStyle): void');
    expect(SURFACE).toContain('eqStyle: (target, style) => arr.eqStyle(style, target.id)');
    expect(SURFACE).toContain('style: (style) => arr.eqStyle(style)');
    expect(PANEL).not.toContain('eqStyle:');
  });

  it('the control menu passes the tile style and sets it through the arrange history', () => {
    expect(SURFACE).toContain("...(c.kind === 'eq' && it ? { eqStyle: eqStyleOf(it.eqStyle) } : {})");
    expect(SURFACE).toContain('eqStyle: (style) => arr.eqStyle(style, itemId)');
    expect(ARRANGE).toContain('eqStyle(style: EqTileStyle, id: string | null = this.sel)');
    expect(ARRANGE).toContain('this.run((d) => setEqStyle(d, id, style))');
  });

  it('keeps touch-sized targets: a ≥ 40 px knob dial (the row wraps) and a padded fader hit box', () => {
    expect(CONTROL).toContain('const eqKnob = $derived(eqBandControls.length >= 8 ? 40 : 48)');
    expect(CONTROL).toMatch(/\.be-eqknobs \{[\s\S]{0,200}flex-wrap: wrap/);
    // the visual track stays 12 px, the pointer target is padded inside the column (22 px, no overlap)
    expect(CONTROL).toMatch(/\.be-eqftrack \{[\s\S]{0,200}width: 12px/);
    expect(CONTROL).toMatch(/\.be-eqftrack::before \{[\s\S]{0,120}inset: -3px -5px/);
  });
});

// WP3: an EQ view is one tile chrome for all four style views — the padding / background / border of
// `.be-tile.eq`, no label strip (the tile draws no label) and a plot that fills the cell.
describe('the EQ tile fills its grid cell (WP3)', () => {
  it('every eq view takes the eq tile chrome and reserves no label strip', () => {
    expect(CONTROL).toContain("class:eq={ctl?.kind === 'eq'}");
    expect(CONTROL).toContain("class:lbl={showLabel && ctl?.kind !== 'eq'}");
    expect(CONTROL).toMatch(/\.be-tile\.eq \{[\s\S]{0,120}padding: 0/);
    // the hover tint stays off the eq tiles (they paint their own background)
    expect(CONTROL).toContain('.be-tile:not(.edit):not(.div):not(.eq):hover');
  });

  it('the plot keeps a horizontal margin (20 Hz / 20 kHz dots inside) and fills the tile height', () => {
    expect(GRAPH).toContain('const PADX = $derived(mob ? 14 : 10)');
    expect(GRAPH).toMatch(/const xOf = \(hz: number\) => PADX \+/);
    // hzAt is xOf's exact inverse: the clamp is the same margin
    expect(GRAPH).toContain('Math.max(PADX, Math.min(cw - PADX, px))');
    expect(GRAPH).toContain('const H = $derived(Math.max(72, ch))');
    expect(GRAPH).toMatch(/\.eqwrap \{[\s\S]{0,160}min-height: 72px/);
    // the drag readout sits in the top-right corner, clear of the tile title
    expect(GRAPH).toMatch(/\.rd \{[\s\S]{0,120}right: 10px;\s*left: auto;/);
  });
});
