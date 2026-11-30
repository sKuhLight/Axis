import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// M14: the DynaCab visual is the interactive mic graphic; both surfaces write through the same host hook.
const GRAPH = readFileSync(new URL('./BeGraph.svelte', import.meta.url), 'utf8');
const MIC = readFileSync(new URL('./BeDynaCab.svelte', import.meta.url), 'utf8');
const HOST = readFileSync(new URL('./beHost.ts', import.meta.url), 'utf8');
const SURFACE = readFileSync(new URL('./BeSurface.svelte', import.meta.url), 'utf8');
const PANEL = readFileSync(new URL('../axis-workbench/panels/AxisCustomPanel.svelte', import.meta.url), 'utf8');

describe('interactive DynaCab mic (M14)', () => {
  it('BeGraph renders the interactive graphic for the dynaCab visual and the generic plot otherwise', () => {
    expect(GRAPH).toContain("import BeDynaCab from './BeDynaCab.svelte'");
    expect(GRAPH).toContain("visual.kind === 'dynaCab'");
    expect(GRAPH).toContain('<BeDynaCab {visual} edit={edit} />');
    // the branch returns before the generic plot markup
    expect(GRAPH.indexOf('BeDynaCab {visual}')).toBeLessThan(GRAPH.indexOf('class="be-graph"'));
  });

  it('the dot writes Position through the host; the graphic is inert while arranging', () => {
    expect(MIC).toContain('data-be-graph="dynaCab"');
    expect(MIC).toContain('role="img"');
    expect(MIC).toContain('data-be-graph-caption');
    expect(MIC).toContain('host.graphSet?.(visual, \'position\', positionForX(svgX(clientX)))');
    expect(MIC).toContain("const interactive = $derived(!edit && !!host.graphSet && positionId != null)");
    expect(MIC).toContain('class="be-dynahit"');
    expect(MIC).toContain("onpointerdown={down}");
    expect(MIC).toContain('setPointerCapture');
    // every release path ends the gesture and releases the capture (pointerup / cancel / lost capture /
    // unmount / a lost window pointer): a captured pointer must never swallow the next grid click
    expect(MIC).toContain('onpointerup={end}');
    expect(MIC).toContain('onpointercancel={end}');
    expect(MIC).toContain('onlostpointercapture={end}');
    expect(MIC).toContain("window.addEventListener('pointerup', stop)");
    expect(MIC).toContain('releasePointerCapture');
    expect(MIC).not.toContain('onpointerup={up}');
  });

  it('the interactive band only exists outside Arrange and swallows the gesture (no long-press, no board move)', () => {
    expect(MIC).toContain("const interactive = $derived(!edit && !!host.graphSet && positionId != null)");
    expect(MIC).toContain('{#if interactive}');
    // the band's pointerdown stops propagation before writing: the tile long-press and the board pan never see it
    expect(MIC).toContain('event.stopPropagation();');
    expect(MIC).toContain('event.preventDefault();');
    // the band is a child of the graphic, not of the board grid: no arrange tileDown path
    expect(MIC).not.toContain('host.tileDown');
    // the continuous write reverts when the device refuses it (the enum path's pattern)
    const EDITOR = readFileSync(new URL('../editor.svelte.ts', import.meta.url), 'utf8');
    expect(EDITOR).toContain('if (p.norm !== v) return;');
    expect(EDITOR).toContain('p.norm = from;');
  });

  it('both surfaces wire the hook to the live param (the knob path)', () => {
    expect(HOST).toContain('graphSet?(visual: BlockVisual, role: string, norm: number): void');
    expect(SURFACE).toContain('graphSet: (visual, role, norm) =>');
    expect(SURFACE).toContain('editor.setParam(param, norm)');
    // the quick-controls panel can never host a graph/dynaCab tile (its pins are cont/toggle/select), so it
    // has no graphSet hook: only the block editor can produce the write.
    expect(PANEL).not.toContain('graphSet:');
    expect(PANEL).not.toContain('roleParamId');
  });

  it('the mic resolves every role through the visual itself (roleParamId), never a loose roles read', () => {
    expect(MIC).toContain("import { DYNA_CAB, depthScale, dynaReadout, positionForX, roleParamId, xForPosition }");
    expect(MIC).toContain("const positionId = $derived(roleParamId(visual, 'position'))");
    expect(MIC).toContain("const distanceId = $derived(roleParamId(visual, 'distance'))");
    expect(MIC).toContain("const cabTypeId = $derived(roleParamId(visual, 'cabType'))");
    expect(MIC).toContain("const micId = $derived(roleParamId(visual, 'mic'))");
    expect(MIC).not.toContain('visual.roles ??');
  });
});
