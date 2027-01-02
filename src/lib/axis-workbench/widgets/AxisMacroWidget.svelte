<script lang="ts">
  import { macros } from '$lib/editor/editorClients.svelte';
  import { axisWidgetMacroId } from '../myControlsMacros';
  import AxisMacroButton from './AxisMacroButton.svelte';
  import type { AxisWorkbenchWidgetProps } from './widgetProps';

  // A macro placed among the pinned controls (see myControlsMacros.ts).
  let { widget }: AxisWorkbenchWidgetProps = $props();
  const macro = $derived(macros.find(axisWidgetMacroId(widget)));
</script>

<div class="macro-widget">
  {#if macro}
    <AxisMacroButton {macro} tile />
  {:else}
    <!-- Deleted from another window or layout; the widget's own menu removes it. -->
    <span class="gone">Deleted macro</span>
  {/if}
</div>

<style>
  .macro-widget {
    display: flex;
    justify-content: center;
    width: 100%;
  }
  .gone {
    padding: 12px 4px;
    color: var(--textdim);
    font-size: 12px;
    text-align: center;
  }
</style>
