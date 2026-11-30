import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AXIS_WIDGET_EST_WIDTHS } from '../widgets/widgetEstWidths';
import { METRONOME_LEVEL_FALLBACK, METRONOME_TEMPO_FALLBACK, METRONOME_TEMPO_TO_USE, metronomeLevelBounds, metronomeTempoBounds } from '../widgets/metronomeWidget';

// The M10 E metronome: a compact trigger widget plus a modal. Components are never mounted in the node
// suite, so the markup contract is asserted from the sources; the numeric behaviour lives in the pure model.
const WIDGET = readFileSync(new URL('../widgets/AxisWorkbenchWidget.svelte', import.meta.url), 'utf8');
const MODAL = readFileSync(new URL('../../MetronomeOverlay.svelte', import.meta.url), 'utf8');
const STORE = readFileSync(new URL('../../metronome.svelte.ts', import.meta.url), 'utf8');
const PAGE = readFileSync(new URL('../../../routes/+page.svelte', import.meta.url), 'utf8');
const ADD_PALETTE = readFileSync(new URL('../axisAddPalette.ts', import.meta.url), 'utf8');
const DEFAULTS = readFileSync(new URL('../axisWorkbenchDefaults.ts', import.meta.url), 'utf8');

const trigger = WIDGET.slice(WIDGET.indexOf("kind === 'metronome'"), WIDGET.indexOf("kind === 'view'"));

describe('metronome trigger (M10 E)', () => {
  it('is a compact trigger: 150 px, dotted state, integer BPM, ON/OFF', () => {
    expect(AXIS_WIDGET_EST_WIDTHS['axis.metronome']).toBe(150);
    expect(ADD_PALETTE).toContain("'axis.metronome': { width: 150 }");
    expect(DEFAULTS).toContain("'axis.metronome', 'top.right', 0, { state: widgetState(150) }");
    expect(trigger).toContain('data-metronome');
    expect(trigger).toContain('class="mtr-dot"');
    expect(trigger).toContain('Math.round(metronome.state.tempo)');
    expect(trigger).toContain("metronome.state?.enabled ? 'ON' : 'OFF'");
    expect(trigger).toContain('metronome.openOverlay()');
    // no inline controls left in the widget
    expect(trigger).not.toContain('type="range"');
    expect(trigger).not.toContain('type="number"');
  });
});

describe('metronome modal (M10 E)', () => {
  it('shows a 28 px mono BPM readout and steps by one integer BPM with + / -', () => {
    expect(MODAL).toMatch(/\.mtro-bpm \{[\s\S]{0,220}font: 600 28px\/1\.1 var\(--font-mono\)/);
    expect(MODAL).toContain('data-metronome-tempo');
    expect(MODAL).toContain("metronome.write('tempo', bpm - 1)");
    expect(MODAL).toContain("metronome.write('tempo', bpm + 1)");
    expect(MODAL).toContain('Math.max(1, Math.round(metronome.state.tempo))');
  });

  it('taps tempo on the readout and renders one row per served output label', () => {
    expect(MODAL).toContain('metronome.tap()');
    expect(MODAL).toContain('{#each metronome.state.levels as level (level.paramId)}');
    expect(MODAL).toContain('{level.label}');
    expect(MODAL).toContain('data-metronome-level={level.paramId}');
    // no number spinners anywhere in the modal
    expect(MODAL).not.toContain('type="number"');
  });

  it('carries the tempo-source select, the run toggle, the offline badge and scrim close', () => {
    expect(MODAL).toContain('{#each METRONOME_TEMPO_TO_USE as label, index}');
    expect(MODAL).toContain("metronome.write('tempoToUse'");
    expect(MODAL).toContain('data-metronome-toggle');
    expect(MODAL).toContain('data-metronome-offline');
    expect(MODAL).toMatch(/class="mtro-scrim"[\s\S]{0,120}onclick=\{\(\) => metronome\.close\(\)\}/);
    expect(MODAL).toMatch(/class="mtro-card"[\s\S]{0,400}event\.stopPropagation\(\)/);
  });

  it('Escape closes the modal through the app chain (before the tuner and editors)', () => {
    expect(PAGE).toMatch(/if \(metronome\.open\) metronome\.close\(\);\s*\n\s*else if \(editor\.tuner\.active\)/);
    expect(PAGE).toContain('<MetronomeOverlay />');
  });

  it('focuses the tempo readout on open, falls back to the card, and traps Tab inside the card', () => {
    expect(MODAL).toContain('bind:this={bpmEl}');
    expect(MODAL).toContain('bind:this={cardEl}');
    expect(MODAL).toMatch(/\$effect\(\(\) => \{\s*if \(!metronome\.open\) return;\s*void tick\(\)\.then\(\(\) => \{\s*if \(bpmEl\) bpmEl\.focus\(\);\s*else cardEl\?\.focus\(\);/);
    expect(MODAL).toContain('function onCardKeydown(event: KeyboardEvent)');
    expect(MODAL).toContain('onkeydown={onCardKeydown}');
    expect(MODAL).toMatch(/if \(!items\.length\) \{\s*event\.preventDefault\(\);\s*cardEl\.focus\(\);\s*return;/);
    expect(MODAL).toContain("event.preventDefault();\n      last.focus();");
    // the shared modal layer's z-index, not a private one above everything
    expect(MODAL).toMatch(/z-index: 350/);
  });

  it('reuses the pure optimistic patch / revert model and the host seam', () => {
    expect(STORE).toContain('metronomeFieldPatch(');
    expect(STORE).toContain('applyMetronomePatch(');
    expect(STORE).toContain('revertMetronomePatch(');
    expect(STORE).toContain('this.#host.apply(patch)');
    expect(STORE).toContain('this.#host.tap()');
    expect(STORE).not.toContain("from './forgefx'");
    // the read/write capability gates are the model's, not local copies
    expect(STORE).toContain('metronomeWritable(editor.caps)');
    expect(STORE).toContain('metronomeSupported(editor.caps)');
  });

  it('keeps the served bounds fallbacks for older servers', () => {
    const state = { enabled: true, tempo: 120, tempoToUse: 0, levels: [{ paramId: 7, label: 'Output 1', value: 0 }] };
    expect(metronomeTempoBounds(state)).toEqual(METRONOME_TEMPO_FALLBACK);
    expect(metronomeLevelBounds(state, 7)).toEqual(METRONOME_LEVEL_FALLBACK);
    expect(METRONOME_TEMPO_TO_USE).toEqual(['Preset', 'Global']);
  });
});
