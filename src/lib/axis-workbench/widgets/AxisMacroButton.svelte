<script lang="ts">
  import { macros } from '$lib/editor/editorClients.svelte';
  import { changeCount, type Macro } from '$lib/editor/macroSteps';

  // One macro: press to run, ⋯ to edit. `tile` is the version that sits among pinned controls: it copies
  // Knob.svelte's anatomy (readout, dial, caption) so it lines up with the knobs beside it, and as on a
  // knob, pressing the readout is how you edit.
  // The reason a macro can't run sits on the wrapper, because a disabled button shows no tooltip.
  let { macro, tile = false }: { macro: Macro; tile?: boolean } = $props();
  const blocked = $derived(macros.blockedReason(macro));
</script>

<span class="macro" class:tile class:blocked={!!blocked} title={blocked ?? `${macro.name}: apply ${changeCount(macro.steps.length)}`}>
  <button
    type="button"
    class="run"
    disabled={!!blocked || macros.running}
    aria-label={blocked ? `${macro.name}. ${blocked}` : `Run macro ${macro.name}`}
    onclick={() => macros.run(macro)}
  >
    <span class="face"><svg width={tile ? 13 : 8} height={tile ? 16 : 10} viewBox="0 0 8 10" aria-hidden="true"><path d="M0 0 L8 5 L0 10 Z" fill="currentColor"></path></svg></span>
    <span class="name">{macro.name}</span>
  </button>
  <button type="button" class="edit" aria-label={`Edit macro ${macro.name}`} title="Edit macro" disabled={macros.running || macros.recording} onclick={() => macros.edit(macro)}>{tile ? changeCount(macro.steps.length) : '⋯'}</button>
</span>

<style>
  .macro {
    position: relative;
    display: flex;
    min-width: 0;
    max-width: 100%;
    height: 30px;
    border: 1px solid var(--accent-border);
    border-radius: 8px;
    background: var(--accent-tint);
  }
  .macro:hover:not(.blocked) {
    border-color: var(--accent);
  }
  button {
    border: 0;
    background: transparent;
    color: var(--text);
    font-family: inherit;
    cursor: pointer;
  }
  .run {
    display: flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
    padding: 0 2px 0 11px;
    font-size: 12px;
    font-weight: 700;
  }
  .face {
    display: grid;
    flex: none;
    place-items: center;
    color: var(--accent);
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .edit {
    flex: none;
    width: 26px;
    padding: 0;
    color: var(--textdim);
  }
  .edit:hover:not(:disabled) {
    color: var(--text);
  }
  .blocked {
    border-color: var(--border2);
    background: transparent;
  }
  .blocked .run {
    color: var(--textfaint);
    cursor: default;
  }
  .blocked .face {
    color: inherit;
  }
  .macro.tile {
    flex-direction: column-reverse;
    align-items: center;
    gap: 4px;
    height: auto;
    /* Level with the knobs, whose widget box centres them in a taller tile. */
    margin-top: 10px;
    border: 0;
    background: none;
  }
  .tile .edit {
    width: auto;
    min-width: 64px;
    padding: 2px 5px;
    border-radius: 3px;
    background: var(--input);
    color: var(--textdim);
    font: 500 10px/1.4 var(--font-mono);
  }
  .tile .run {
    flex-direction: column;
    gap: 4px;
    padding: 0;
    color: var(--textdim);
    font-weight: 600;
    line-height: 1.1;
  }
  /* The knob's ring is 45px across inside a 64px box. */
  .tile .face {
    width: 46px;
    height: 46px;
    margin: 9px;
    border: 2px solid var(--accent);
    border-radius: 50%;
    background: var(--accent-tint);
    transition: background 0.12s;
  }
  .tile .face svg {
    margin-left: 3px;
  }
  .tile .run:hover:not(:disabled) .face {
    background: var(--accent);
    color: var(--bg);
  }
  .tile .run:active:not(:disabled) .face {
    transform: scale(0.95);
  }
  .tile .name {
    display: -webkit-box;
    max-width: 80px;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    white-space: normal;
    overflow-wrap: anywhere;
    text-align: center;
  }
  .tile.blocked .run {
    color: var(--textfaint);
  }
  .tile.blocked .face {
    border-color: var(--border2);
    background: none;
  }
</style>
