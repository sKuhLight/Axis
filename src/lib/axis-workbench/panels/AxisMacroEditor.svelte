<script lang="ts">
  import { onMount } from 'svelte';
  import { macros } from '$lib/editor/editorClients.svelte';
  import Button from '$lib/ui/Button.svelte';
  import { getWorkbenchContext } from '../../workbench/svelte/context';
  import { axisMacroPlaceOptions, axisPlaceMacroCommands, axisPlacedMacroIds } from '../myControlsMacros';

  // Names, trims and places a macro: the step after Stop, and the same view again behind a macro's ⋯ button.
  let nameEl = $state<HTMLInputElement | null>(null);
  let confirmDelete = $state(false);
  const draft = $derived(macros.draft);
  const canSave = $derived(!!draft?.name.trim() && !!draft.steps.length);

  const { controller } = getWorkbenchContext();
  const placed = $derived(!!draft?.id && axisPlacedMacroIds($controller.document).has(draft.id));
  const places = $derived(axisMacroPlaceOptions($controller.document, draft?.id ?? null, (id) => macros.find(id)?.name));
  /** Empty until another place is picked: saving must not move a button the user left alone. */
  let place = $state('');

  onMount(() => nameEl?.select());

  function save() {
    const id = macros.saveDraft();
    if (id && place) controller.dispatchMany(axisPlaceMacroCommands(controller.document, id, place));
  }
  function remove(id: string) {
    if (!confirmDelete) { confirmDelete = true; return; }
    controller.dispatchMany(axisPlaceMacroCommands(controller.document, id, 'strip'));
    macros.remove(id);
  }
</script>

{#if draft}
  <form class="editor" aria-label={draft.id ? 'Edit macro' : 'New macro'} onsubmit={(e) => { e.preventDefault(); save(); }}>
    <label>
      <span>Macro name</span>
      <input bind:this={nameEl} value={draft.name} oninput={(e) => { if (macros.draft) macros.draft.name = e.currentTarget.value; }} maxlength="40" placeholder="My usual" />
    </label>
    <label>
      <span>Show it in</span>
      <select bind:value={place}>
        <option value="">{placed ? 'Where it is now' : 'Strip at the top'}</option>
        {#if placed}<option value="strip">Strip at the top</option>{/if}
        <option value="start">Before the first control</option>
        <option value="end">After the last control</option>
        {#if places.sections.length}
          <optgroup label="Section or divider">
            {#each places.sections as option (option.value)}<option value={option.value}>{option.label}</option>{/each}
          </optgroup>
        {/if}
        {#if places.after.length}
          <optgroup label="Right after">
            {#each places.after as option (option.value)}<option value={option.value}>{option.label}</option>{/each}
          </optgroup>
        {/if}
      </select>
    </label>
    <ul>
      {#each draft.steps as step, i (`${step.eid}:${step.paramId}`)}
        <li>
          <span class="what">{step.param} <small>{step.block}</small></span>
          <span class="value">{step.display}</span>
          <button type="button" class="drop" aria-label={`Remove ${step.param}, ${step.block}`} onclick={() => macros.removeDraftStep(i)}>✕</button>
        </li>
      {/each}
    </ul>
    {#if !draft.steps.length}<p>A macro needs at least one change.</p>{/if}
    <div class="actions">
      {#if draft.id}
        {@const id = draft.id}
        <Button size="sm" variant="secondary" onclick={() => remove(id)}>
          {confirmDelete ? 'Confirm delete' : 'Delete'}
        </Button>
        <Button size="sm" variant="secondary" onclick={() => macros.startRecording({ id, name: draft.name })}>Record again</Button>
      {/if}
      <span class="gap"></span>
      <Button size="sm" variant="secondary" onclick={macros.discardDraft}>{draft.id ? 'Cancel' : 'Discard'}</Button>
      <Button size="sm" variant="primary" type="submit" disabled={!canSave}>Save macro</Button>
    </div>
  </form>
{/if}

<style>
  label + label {
    display: block;
    margin-top: 10px;
  }
  label span {
    display: block;
    margin-bottom: 4px;
    color: var(--textdim);
    font-size: 12px;
    font-weight: 600;
  }
  input,
  select {
    width: 100%;
    height: 36px;
    padding: 0 10px;
    border: 1px solid var(--border2);
    border-radius: 8px;
    background: var(--input);
    color: var(--text);
    font: inherit;
    font-size: 13px;
  }
  ul {
    margin: 10px 0 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 0;
    border-bottom: 1px solid var(--border);
    font-size: 13px;
  }
  .what {
    flex: 1;
    min-width: 0;
  }
  small {
    color: var(--textdim);
    font-size: 12px;
  }
  .value {
    font: 500 12px/1 var(--font-mono);
    white-space: nowrap;
  }
  .drop {
    flex: none;
    width: 28px;
    height: 28px;
    border: 0;
    border-radius: 7px;
    background: transparent;
    color: var(--textdim);
    cursor: pointer;
  }
  .drop:hover {
    background: var(--surface2);
    color: var(--text);
  }
  p {
    margin: 10px 0 0;
    color: var(--textdim);
    font-size: 12px;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 12px;
  }
  .gap {
    flex: 1;
  }
</style>
