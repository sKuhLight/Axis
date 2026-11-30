import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BE_PRESETS, BE_SPEC } from './boardModel';
import { graphGrStrip } from './visuals/graphModel';

const GRAPH = readFileSync(new URL('./BeGraph.svelte', import.meta.url), 'utf8');
const CONTROL = readFileSync(new URL('./BeControl.svelte', import.meta.url), 'utf8');

describe('graph tile: sizing + label placement (A)', () => {
  it('the spec is one knob slot wide, default 8×4', () => {
    // WP10 (P10): the floor is two cells, so a source graph slot three cells tall keeps its height.
    expect(BE_SPEC.graph).toMatchObject({ w: 8, h: 4, minW: 2, minH: 2, maxW: 24, maxH: 8 });
    expect(BE_PRESETS.graph.map((p) => `${p.w}x${p.h}`)).toEqual(['6x4', '8x4', '12x6']);
  });

  it('the name renders BELOW the plot, with the caption and the badge on the caption line', () => {
    const plot = GRAPH.indexOf('class="be-gplot"');
    const foot = GRAPH.indexOf('data-be-graph-foot');
    const name = GRAPH.indexOf('data-be-graph-name');
    const caption = GRAPH.indexOf('data-be-graph-caption');
    const badge = GRAPH.indexOf('data-be-graph-badge');
    expect(plot).toBeGreaterThan(0);
    expect(foot).toBeGreaterThan(plot);
    expect(name).toBeGreaterThan(plot);
    expect(caption).toBeGreaterThan(name);
    expect(badge).toBeGreaterThan(name);
    // the old header block (name above the plot) is gone
    expect(GRAPH).not.toContain('class="be-gtitle"');
  });

  it('the GR bar is a full bar only from 12 cells wide, else a 3 px strip', () => {
    expect(GRAPH).toContain('class:strip={!wideGr}');
    expect(GRAPH).toMatch(/\.be-ggr\.strip \{[^}]*height: 3px/s);
  });

  it('exercises the real GR width helper (strip below 12 cells, full bar from 12)', () => {
    expect(graphGrStrip(2)).toBe(true);
    expect(graphGrStrip(8)).toBe(true);
    expect(graphGrStrip(11)).toBe(true);
    expect(graphGrStrip(12)).toBe(false);
    expect(graphGrStrip(24)).toBe(false);
    expect(GRAPH).toContain('graphGrStrip(cellsW)');
  });

  it('BeControl passes the tile width in cells to the graph (the strip decision input)', () => {
    expect(CONTROL).toContain('cellsW={item.w}');
  });
});
