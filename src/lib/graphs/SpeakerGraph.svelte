<script lang="ts">
  // The amp's Speaker page graph: the curve the device computes, re-read after every edit to the block.
  // Falls back to the curve drawn from the page's own parameters when the device has none to give.
  import { untrack } from 'svelte';
  import type { NamedParam } from '$lib/api/types';
  import { getEditorSurface } from '$lib/editor/editorSurface';
  import type { EqGraphSpec } from './eqGraphs';
  import EQGraph from './EQGraph.svelte';

  const editor = getEditorSurface();

  let { graph, accent, onSet }: { graph: EqGraphSpec; accent: string; onSet: (p: NamedParam, norm: number) => void } = $props();

  const eid = $derived(editor.selected?.effectId ?? null);
  const points = $derived(editor.hasSpeakerCurve ? editor.speakerCurveFor(eid) : null);

  $effect(() => {
    void editor.openBlockRev;
    const id = eid;
    if (id != null && editor.hasSpeakerCurve) untrack(() => void editor.refreshSpeakerCurve(id));
  });
</script>

{#if points === null}
  <EQGraph bands={graph.bands} gainRange={graph.gainRange} {accent} {onSet} />
{:else}
  <!-- Not read yet → an empty plot, so the approximate curve never flashes up first. -->
  <EQGraph bands={[]} devicePoints={points ?? []} label="Speaker impedance curve" {accent} {onSet} />
{/if}
