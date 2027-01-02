<script lang="ts">
  import { macros } from '$lib/editor/editorClients.svelte';
  import { changeCount } from '$lib/editor/macroSteps';
  import Button from '$lib/ui/Button.svelte';
  import { getWorkbenchContext } from '../../workbench/svelte/context';
  import { axisPlacedMacroIds } from '../myControlsMacros';
  import AxisMacroButton from '../widgets/AxisMacroButton.svelte';

  // Top band of Pinned Controls: the recording bar while capturing, otherwise one button per macro
  // that isn't placed among the controls.
  const { controller } = getWorkbenchContext();
  const placed = $derived(axisPlacedMacroIds($controller.document));
  const list = $derived(macros.list.filter((macro) => !placed.has(macro.id)));
</script>

{#if macros.recording}
  <div class="band recording" role="status">
    <i aria-hidden="true"></i>
    <span class="what">Recording, {changeCount(macros.captured.length)}</span>
    <Button size="sm" variant="secondary" onclick={macros.cancelRecording}>Cancel</Button>
    <Button size="sm" variant="primary" onclick={macros.stopRecording} disabled={!macros.captured.length}>Stop</Button>
  </div>
{:else if list.length}
  <div class="band" role="group" aria-label="Macros">
    {#each list as macro (macro.id)}
      <AxisMacroButton {macro} />
    {/each}
  </div>
{/if}

<style>
  /* Bleeds over the panel's 12px padding and sticks, so macros stay put while the controls scroll. */
  .band {
    position: sticky;
    top: -12px;
    z-index: 2;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin: -12px -12px 12px;
    padding: 8px 12px;
    border-bottom: 1px solid var(--border);
    background: var(--surface);
  }
  .recording {
    gap: 8px;
    border-color: var(--danger-border);
    background: var(--danger-tint);
    font-size: 13px;
    font-weight: 600;
  }
  .recording i {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: var(--danger);
    animation: pulse 1.2s infinite;
  }
  .what {
    flex: 1;
    min-width: 0;
  }
  @keyframes pulse {
    50% { opacity: 0.3; }
  }
  @media (prefers-reduced-motion: reduce) {
    .recording i { animation: none; }
  }
</style>
