<script lang="ts">
  import { tick } from 'svelte';
  import { metronome } from './metronome.svelte';
  import { METRONOME_TEMPO_TO_USE, metronomeLevelBounds, metronomeTempoBounds } from './axis-workbench/widgets/metronomeWidget';

  let cardEl = $state<HTMLElement | null>(null);
  let bpmEl = $state<HTMLButtonElement | null>(null);

  // Focus the tempo readout when the card opens (it is the modal's primary control); with no state yet (or
  // offline, where every control is disabled) fall back to the card, so Escape/scrim behave and the trap has
  // an anchor. Escape stays in the app's central chain (+page.svelte).
  $effect(() => {
    if (!metronome.open) return;
    void tick().then(() => {
      if (bpmEl) bpmEl.focus();
      else cardEl?.focus();
    });
  });

  const FOCUSABLE = 'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';
  /** Minimal focus trap: Tab / Shift+Tab cycle inside the card instead of leaving it (the scrim covers the
   *  app, so a focus ring on an obscured control would be invisible). With no enabled control (loading /
   *  offline) the card itself keeps the focus. */
  function onCardKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Tab' || !cardEl) return;
    const items = Array.from(cardEl.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null);
    if (!items.length) {
      event.preventDefault();
      cardEl.focus();
      return;
    }
    const first = items[0]!;
    const last = items[items.length - 1]!;
    const active = document.activeElement as HTMLElement | null;
    const outside = !active || !cardEl.contains(active);
    if (event.shiftKey && (outside || active === first)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (outside || active === last)) {
      event.preventDefault();
      first.focus();
    }
  }
</script>

{#if metronome.open}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions, a11y_no_noninteractive_element_interactions -->
  <div class="mtro-scrim" role="presentation" onclick={() => metronome.close()}>
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="mtro-card"
      role="dialog"
      aria-modal="true"
      aria-label="Metronome"
      tabindex="-1"
      data-metronome-modal
      bind:this={cardEl}
      onkeydown={onCardKeydown}
      onclick={(event) => event.stopPropagation()}
    >
      <div class="mtro-head">
        <span class="mono token">MET</span>
        {#if !metronome.online}<span class="mtro-badge" data-metronome-offline>offline</span>{/if}
        {#if metronome.error}<span class="mtro-badge err">{metronome.error}</span>{/if}
      </div>

      {#if metronome.state}
        {@const bpm = Math.max(1, Math.round(metronome.state.tempo))}
        {@const tempoBounds = metronomeTempoBounds(metronome.state)}
        <div class="mtro-tempo">
          <button class="mtro-step" type="button" aria-label="Tempo down 1 BPM" disabled={!metronome.canWrite || bpm <= tempoBounds.min} onclick={() => void metronome.write('tempo', bpm - 1)}>−</button>
          <button
            class="mtro-bpm mono"
            type="button"
            data-metronome-tempo
            bind:this={bpmEl}
            title="Tap tempo"
            aria-label={`${bpm} BPM - tap to tap tempo`}
            disabled={!metronome.canWrite}
            onclick={() => void metronome.tap()}
          >{bpm}</button>
          <button class="mtro-step" type="button" aria-label="Tempo up 1 BPM" disabled={!metronome.canWrite || bpm >= tempoBounds.max} onclick={() => void metronome.write('tempo', bpm + 1)}>+</button>
        </div>

        <div class="mtro-levels">
          {#each metronome.state.levels as level (level.paramId)}
            {@const bounds = metronomeLevelBounds(metronome.state, level.paramId)}
            <label class="mtro-level">
              <span class="mtro-lbl">{level.label}</span>
              <input
                type="range"
                min={bounds.min}
                max={bounds.max}
                step="0.5"
                aria-label={level.label}
                data-metronome-level={level.paramId}
                value={level.value}
                disabled={!metronome.canWrite}
                onchange={(event) => void metronome.write(`level:${level.paramId}`, event.currentTarget.valueAsNumber)}
              />
              <b class="mono mtro-val">{level.value.toFixed(1)}</b>
            </label>
          {/each}
        </div>

        <div class="mtro-foot">
          <label class="mtro-source">
            <span class="mtro-lbl">Tempo</span>
            <select
              aria-label="Tempo to use"
              data-metronome-tempo-to-use
              value={String(metronome.state.tempoToUse)}
              disabled={!metronome.canWrite}
              onchange={(event) => void metronome.write('tempoToUse', Number(event.currentTarget.value))}
            >
              {#each METRONOME_TEMPO_TO_USE as label, index}
                <option value={String(index)}>{label}</option>
              {/each}
            </select>
          </label>
          <button
            class="mtro-run"
            class:on={metronome.state.enabled}
            type="button"
            data-metronome-toggle
            aria-pressed={metronome.state.enabled}
            disabled={!metronome.canWrite}
            onclick={() => metronome.setEnabled(!(metronome.state?.enabled === true))}
          >{metronome.state.enabled ? 'Stop' : 'Start'}</button>
        </div>
      {:else}
        <p class="mtro-note">Reading the metronome…</p>
      {/if}
    </div>
  </div>
{/if}

<style>
  .mtro-scrim {
    position: fixed;
    inset: 0;
    z-index: 350;
    display: grid;
    place-items: center;
    background: color-mix(in srgb, var(--bg) 62%, transparent);
    backdrop-filter: blur(3px);
  }
  .mtro-card {
    width: min(360px, calc(100vw - 32px));
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 14px 16px 16px;
    border: 1px solid var(--border2);
    border-radius: 12px;
    background: var(--surface);
    box-shadow: 0 18px 48px rgba(0, 0, 0, 0.35);
    color: var(--text);
    font: 600 12px/1.2 var(--font-ui);
  }
  .mtro-head {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .mtro-badge {
    color: var(--textdim);
    font: 600 9px/1 var(--font-ui);
  }
  .mtro-badge.err {
    color: var(--danger);
  }
  .mtro-tempo {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
  }
  .mtro-bpm {
    min-width: 96px;
    padding: 2px 8px;
    border: none;
    border-radius: 8px;
    background: transparent;
    color: var(--text);
    font: 600 28px/1.1 var(--font-mono);
    letter-spacing: 0.02em;
    cursor: pointer;
  }
  .mtro-bpm:hover:not(:disabled) {
    background: var(--bg2);
  }
  .mtro-step {
    width: 30px;
    height: 30px;
    border: 1px solid var(--border2);
    border-radius: 8px;
    background: transparent;
    color: var(--textdim);
    font: 700 16px/1 var(--font-ui);
    cursor: pointer;
  }
  .mtro-step:hover:not(:disabled) {
    color: var(--text);
    border-color: var(--accent);
  }
  .mtro-levels {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .mtro-level {
    display: grid;
    grid-template-columns: 90px 1fr 42px;
    align-items: center;
    gap: 8px;
  }
  .mtro-lbl {
    color: var(--textdim);
    font: 600 10px/1.1 var(--font-ui);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .mtro-val {
    text-align: right;
    color: var(--text2);
    font: 600 10px/1 var(--font-mono);
  }
  .mtro-level input[type='range'] {
    width: 100%;
    accent-color: var(--accent);
  }
  .mtro-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding-top: 4px;
    border-top: 1px solid var(--border);
  }
  .mtro-source {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .mtro-source select {
    height: 24px;
    padding: 0 4px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--input);
    color: var(--text);
    font: 600 10px/1 var(--font-mono);
  }
  .mtro-run {
    min-width: 64px;
    height: 26px;
    border: 1px solid var(--border2);
    border-radius: 6px;
    background: transparent;
    color: var(--textdim);
    font: 700 10px/1 var(--font-ui);
    cursor: pointer;
  }
  .mtro-run.on {
    border-color: var(--accent);
    color: var(--text);
    background: color-mix(in srgb, var(--accent) 14%, transparent);
  }
  .mtro-note {
    margin: 0;
    color: var(--textdim);
    font: 600 11px/1.2 var(--font-ui);
  }
  button:disabled,
  select:disabled,
  input:disabled {
    opacity: 0.5;
    cursor: default;
  }
</style>
