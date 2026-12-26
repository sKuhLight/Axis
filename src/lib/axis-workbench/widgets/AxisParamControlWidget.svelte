<script lang="ts">
  import { deviceSession, gridEditing, paramEditing } from '$lib/editor/editorClients.svelte';
  import { fmtControlValue, normFromValue, paramValue } from '$lib/ui/format';
  import { enumKnobLabel, enumKnobNorm, enumKnobValueAt } from '$lib/ui/enumKnob';
  import Knob from '$lib/ui/Knob.svelte';
  import Dropdown from '$lib/ui/Dropdown.svelte';
  import Toggle from '$lib/ui/Toggle.svelte';
  import { isPanelWidgetZone } from '../../workbench';
  import { resolveParamWidgetState } from './paramWidgetState';
  import type { AxisWorkbenchWidgetProps } from './widgetProps';

  let { widget, size, editMode = false }: AxisWorkbenchWidgetProps = $props();
  const mini = $derived(size === 'mini');
  const compact = $derived(size === 'compact');

  function readString(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim() ? value : undefined;
  }

  function readNumber(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
  }

  function clamp01(value: number): number {
    return Math.max(0, Math.min(1, value));
  }

  const paramTarget = $derived(widget.binding?.target ?? {});
  const paramBlock = $derived(readString(paramTarget.block) ?? readString(widget.state?.block) ?? 'Block');
  const paramLabel = $derived(readString(paramTarget.param) ?? readString(paramTarget.label) ?? readString(widget.state?.label) ?? 'Parameter');
  const paramColor = $derived(readString(widget.state?.color) ?? readString(paramTarget.color) ?? 'var(--accent)');
  // Display mode: pinned params default to the square control-tile look when they
  // live in a custom panel (touch-friendly, name-labelled), and to the compact
  // horizontal chip in bars/rails (where a tall tile won't fit). `state.display`
  // ('tile' | 'ring') overrides the per-context default. `mini` always collapses
  // to the chip so an auto-fit bar stays a single row.
  const paramDisplayPref = $derived(readString(widget.state?.display));
  const paramInPanel = $derived(isPanelWidgetZone(widget.zone));
  const paramTile = $derived(!mini && (paramDisplayPref === 'tile' || (paramDisplayPref !== 'ring' && paramInPanel)));
  const paramEffectId = $derived(readNumber(paramTarget.effectId) ?? readNumber(paramTarget.eid));
  const paramId = $derived(readNumber(paramTarget.paramId) ?? readNumber(paramTarget.pid));
  // Live param/enum data for the bound block: its own arrays when it's the open
  // block, else the hydrated pinned copy (T20 bug #4 — a pinned control must read
  // and write live regardless of what, if anything, is selected). Registering the
  // block below drives that on-demand hydration.
  const paramView = $derived(paramEffectId != null ? paramEditing.pinnedView(paramEffectId) : { named: [], enums: [] });
  const paramNamed = $derived(paramId != null ? paramView.named.find((param) => param.id === paramId) : undefined);
  const paramEnum = $derived(paramId != null ? paramView.enums.find((param) => param.id === paramId) : undefined);
  // Keep the bound block hydrated for as long as this pinned control is mounted.
  $effect(() => {
    if (paramEffectId == null) return;
    return paramEditing.registerPinnedBlock(paramEffectId);
  });
  const paramPreview = $derived(readNumber(widget.state?.previewValue));
  const paramNorm = $derived(paramNamed?.norm ?? (paramPreview != null ? Math.max(0, Math.min(1, paramPreview / 100)) : undefined));
  // effectIds present in the current preset — undefined until a preset is loaded so we
  // never falsely flag a bound block as "missing" during a cold boot. The virtual effects
  // (Setup, Controllers, …) are in every preset without being grid cells, so a control
  // pinned from those pages is never "missing".
  const paramPresetIds = $derived(
    deviceSession.preset
      ? new Set([
          ...[...gridEditing.layout.cells, ...gridEditing.layout.shunts].map((cell) => cell.effectId),
          ...deviceSession.virtualEffectIds
        ])
      : undefined
  );
  // Explicit binding state: live (block open, read/write), readonly (block exists
  // but isn't open — click to open), missing (block not in this preset).
  const paramState = $derived(
    resolveParamWidgetState({
      boundEffectId: paramEffectId,
      openEffectId: paramEditing.selected?.effectId,
      presetEffectIds: paramPresetIds,
      hasLiveData: !!paramNamed || !!paramEnum
    })
  );
  const paramLive = $derived(paramState === 'live');
  const paramReadonly = $derived(paramState === 'readonly');
  const paramMissing = $derived(paramState === 'missing');
  // The device control's authored kind, carried into the pin from the canvas
  // (`state.view`). Only a LIVE enum becomes an interactive dropdown/toggle; a
  // locked or missing binding stays the non-interactive ring + badge. Anything
  // else with live data renders the SAME control the Block Editor draws: a Knob
  // (named params, and enums the device authored as knobs).
  const paramViewPref = $derived(readString(widget.state?.view));
  const paramDropdown = $derived(
    paramViewPref === 'dropdown' && paramLive && paramEffectId != null && !!paramEnum && paramEnum.options.length > 0
  );
  const paramSwitch = $derived(
    paramViewPref === 'toggle' && paramLive && paramEffectId != null && !!paramEnum && paramEnum.options.length > 0
  );
  const paramKnob = $derived(!paramDropdown && !paramSwitch && (!!paramNamed || !!paramEnum));
  const paramRenderKind = $derived(paramDropdown ? 'dropdown' : paramSwitch ? 'toggle' : paramKnob ? 'knob' : 'ring');
  // Match the Block Editor's dial size. It sizes a knob from the device's own
  // control box (`85 x 112` device px for a full knob) via
  // `max(20, min(w - 8, h - 46))` → ~66px, so a pinned knob is the SAME dial the
  // canvas draws, not a shrunk-down tile ring. Chip mode uses a smaller dial.
  const paramKnobSize = $derived(paramTile ? (compact ? 52 : 64) : 30);
  const paramKnobValue = $derived(paramNamed ? (paramNamed.norm ?? 0) : paramEnum ? enumKnobNorm(paramEnum) : 0);
  // Which grid cell the binding points at (used to open it when read-only).
  const paramCell = $derived(
    paramEffectId == null ? undefined : [...gridEditing.layout.cells, ...gridEditing.layout.shunts].find((cell) => cell.effectId === paramEffectId)
  );
  const paramValueText = $derived.by(() => {
    if (paramNamed) return fmtControlValue(paramNamed);
    if (paramEnum) return enumKnobLabel(paramEnum);
    return paramPreview == null ? '--' : String(Math.round(paramPreview));
  });
  const paramTip = $derived.by(() => {
    const head = `${paramBlock} · ${paramLabel}`;
    if (paramLive) {
      if (paramDropdown) return `${head} · choose from list`;
      if (paramSwitch) return `${head} · toggle on/off`;
      if (paramNamed) return `${head} · drag, or click the value to type`;
      return `${head} · drag to edit`;
    }
    if (paramReadonly) return paramCell ? `${head} · read-only · click to open block` : head;
    return `${head} · block not in this preset`;
  });
  const paramDash = $derived(`${Math.max(0, Math.min(56.5, (paramNorm ?? 0.5) * 56.5)).toFixed(1)} 150`);

  // ── inline value editing (named params) ──
  // Mirrors the Block Editor: clicking the readout chip types a value in the same
  // spot while the dial stays put.
  let editOpen = $state(false);
  let editText = $state('');
  const paramPlainValue = $derived.by(() => {
    const p = paramNamed;
    if (!p) return '';
    const v = p.min != null && p.max != null ? paramValue(p) : (p.value ?? 0);
    return Number.isFinite(v) ? parseFloat(v.toFixed(3)).toString() : '';
  });
  function beginParamEdit() {
    if (editMode || !paramLive || !paramNamed) return;
    editText = paramPlainValue;
    editOpen = true;
  }
  function commitParamEdit() {
    if (!editOpen) return;
    const p = paramNamed;
    const v = parseFloat(editText);
    if (p && paramEffectId != null && Number.isFinite(v)) paramEditing.setPinnedParam(paramEffectId, p, clamp01(normFromValue(v, p)));
    editOpen = false;
  }
  function cancelParamEdit() {
    editOpen = false;
  }
  // A different binding (or a different param on the same block) must close any
  // in-progress edit so a stale value is never committed to the new target.
  $effect(() => {
    void paramEffectId;
    void paramId;
    editOpen = false;
  });

  // Knob input: a named param writes a normalized value; an enum knob maps the
  // dial position back to the nearest option, exactly like the Block Editor.
  function setParamFromKnob(value: number) {
    if (editMode || paramEffectId == null) return;
    if (paramNamed) {
      paramEditing.setPinnedParam(paramEffectId, paramNamed, clamp01(value));
      return;
    }
    if (paramEnum) {
      const next = enumKnobValueAt(paramEnum, value);
      if (next != null && next !== paramEnum.value) paramEditing.setPinnedEnum(paramEffectId, paramEnum, next);
    }
  }

  function setEnumValue(value: number) {
    if (paramEffectId == null || !paramEnum) return;
    paramEditing.setPinnedEnum(paramEffectId, paramEnum, value);
  }

  // Tooltip state. Hide it the instant the control is acted on; it returns on the
  // next pointerenter/focus.
  let paramInteracting = $state(false);
  let paramEl = $state<HTMLElement | null>(null);
  let paramTipEl = $state<HTMLElement | null>(null);
  let paramTipHover = $state(false);
  let paramTipFocus = $state(false);
  const paramTipVisible = $derived(!paramInteracting && (paramTipHover || paramTipFocus));
  let paramTipPos = $state<{ left: number; top: number } | null>(null);

  $effect(() => {
    if (!paramTipVisible || !paramEl || !paramTipEl) return;
    const rect = paramEl.getBoundingClientRect();
    const width = paramTipEl.offsetWidth;
    const height = paramTipEl.offsetHeight;
    const left = Math.max(8, Math.min(rect.left + rect.width / 2 - width / 2, window.innerWidth - width - 8));
    const top = Math.min(rect.bottom + 6, window.innerHeight - height - 8);
    paramTipPos = { left, top };
  });

  function openParamBlock() {
    if (editMode || !paramCell) return;
    void paramEditing.openCell(paramCell);
  }
</script>

<!-- A plain container, not a button: the control bodies (Knob / Dropdown /
     Toggle) are the same components the Block Editor draws, and they own their
     own interaction. The container only carries the layout, the tooltip and the
     read-only/missing fallback ring (shown only when there is no live data). -->
<div
  class="axis-widget param axtipwrap"
  class:param-tile={paramTile}
  class:readonly={paramReadonly}
  class:missing={paramMissing}
  data-size={size}
  data-param-mode={paramTile ? 'tile' : 'chip'}
  data-param-state={paramState}
  data-param-view={paramRenderKind}
  style:--param-color={paramColor}
  role="group"
  bind:this={paramEl}
  onpointerdown={() => (paramInteracting = true)}
  onpointerup={() => (paramInteracting = false)}
  onpointerenter={() => (paramTipHover = true)}
  onpointerleave={() => {
    paramTipHover = false;
    paramInteracting = false;
  }}
  onpointercancel={() => (paramInteracting = false)}
  onfocusin={() => (paramTipFocus = true)}
  onfocusout={() => (paramTipFocus = false)}
>
  <!-- tooltip: which block this control belongs to + how to act -->
  <span
    class="axtip"
    class:show={paramTipVisible && paramTipPos !== null}
    bind:this={paramTipEl}
    style:left={paramTipPos ? `${paramTipPos.left}px` : undefined}
    style:top={paramTipPos ? `${paramTipPos.top}px` : undefined}
  >{paramTip}</span>
  {#if paramDropdown}
    <Dropdown
      label={paramLabel}
      value={paramEnum?.value ?? 0}
      options={paramEnum?.options ?? []}
      accent={paramColor}
      fixedWidth={paramTile ? 112 : 132}
      fieldHeight={paramTile ? 34 : 28}
      onChange={setEnumValue}
    />
  {:else if paramSwitch}
    <Toggle dense label={paramLabel} value={paramEnum?.value ?? 0} options={paramEnum?.options ?? []} onChange={setEnumValue} />
  {:else if paramKnob}
    <Knob
      value={paramKnobValue}
      label={paramLabel}
      valueText={paramValueText}
      color={paramColor}
      size={paramKnobSize}
      bpm={deviceSession.bpm}
      formatValue={paramNamed ? (norm) => fmtControlValue({ ...paramNamed, norm }, 1) : null}
      onInput={setParamFromKnob}
      onEdit={beginParamEdit}
      editing={editOpen}
      {editText}
      onEditInput={(v) => (editText = v)}
      onEditCommit={commitParamEdit}
      onEditCancel={cancelParamEdit}
    />
  {:else}
    <button class="param-fallback" type="button" aria-label={paramTip} disabled={paramMissing} onclick={openParamBlock}>
      <span class="param-ring" style:--param-dash={paramDash} style:width={`${paramKnobSize}px`} style:height={`${paramKnobSize}px`}>
        <svg width={paramKnobSize} height={paramKnobSize} viewBox="0 0 32 32" aria-hidden="true">
          <circle cx="16" cy="16" r="12" class="param-track" transform="rotate(135 16 16)"></circle>
          <circle cx="16" cy="16" r="12" class="param-value" transform="rotate(135 16 16)"></circle>
        </svg>
        {#if paramReadonly}
          <!-- lock affordance: this binding is a read-only preview until its block is opened -->
          <svg class="param-badge lock" width="9" height="9" viewBox="0 0 12 12" aria-hidden="true">
            <rect x="2.5" y="5" width="7" height="5.2" rx="1" fill="currentColor"></rect>
            <path d="M4 5 V3.6 a2 2 0 0 1 4 0 V5" fill="none" stroke="currentColor" stroke-width="1.2"></path>
          </svg>
        {:else if paramMissing}
          <!-- missing: the bound block isn't in the current preset -->
          <svg class="param-badge warn" width="9" height="9" viewBox="0 0 12 12" aria-hidden="true">
            <path d="M6 1.5 L11 10.5 H1 Z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"></path>
            <path d="M6 5 V7.4" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"></path>
            <circle cx="6" cy="9" r="0.7" fill="currentColor"></circle>
          </svg>
        {/if}
      </span>
      <span class="mono strong param-val">{paramMissing ? '--' : paramValueText}</span>
      {#if !mini}<span class="mono token param-name">{paramLabel}</span>{/if}
    </button>
  {/if}
</div>

<style>
  .param {
    position: relative;
    /* let the hover tooltip (.axtip, positioned below) escape the chip/tile */
    overflow: visible;
    /* Pinned controls are chrome-less — the control body (Knob/Dropdown/Toggle)
       carries the look, so the container draws no border and no fill. */
    border: 0;
    background: transparent;
  }
  /* read-only preview: block is in the preset but its live values aren't hydrated
     yet (a brief flash) or hydration is disabled on a slow link — dimmed, lock
     badge, click opens the block. */
  .param.readonly .param-ring svg:first-child,
  .param.readonly .strong {
    opacity: 0.55;
  }
  .param.readonly:hover .param-ring svg:first-child,
  .param.readonly:hover .strong {
    opacity: 0.78;
  }
  /* missing: bound block not in this preset — inert, warning badge. */
  .param.missing {
    cursor: default;
  }
  .param.missing .param-ring svg:first-child,
  .param.missing .strong,
  .param.missing .token {
    opacity: 0.4;
  }
  /* The read-only/missing fallback body — a borderless button so a click can open
     the block. Live controls never use it; Knob/Dropdown/Toggle do. */
  .param-fallback {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    border: 0;
    background: transparent;
    padding: 0;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }
  .param-fallback:disabled {
    cursor: default;
  }
  .param-badge {
    position: absolute;
    right: -3px;
    bottom: -3px;
  }
  .param-badge.lock {
    color: var(--aw-text-muted, var(--textmuted));
  }
  .param-badge.warn {
    color: var(--amber, #f5a623);
  }
  .param-ring {
    position: relative;
    width: 24px;
    height: 24px;
    flex: none;
  }
  .param-track,
  .param-value {
    fill: none;
    stroke-width: 3.4;
    stroke-linecap: round;
    stroke-dasharray: 56.5 150;
  }
  .param-track {
    stroke: var(--border2);
  }
  .param-value {
    stroke: var(--param-color);
    stroke-dasharray: var(--param-dash);
  }
  .param .param-name {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--text2);
  }
  /* hover/focus tooltip (design axtip): source block · param */
  .axtipwrap {
    position: relative;
  }
  .axtip {
    position: fixed;
    white-space: nowrap;
    background: var(--aw-surface-2, var(--surface2));
    border: 1px solid var(--aw-border-3, var(--border3));
    color: var(--text);
    font: 600 10px/1 var(--font-mono);
    letter-spacing: 0.04em;
    padding: 6px 9px;
    border-radius: 7px;
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.1s ease;
    z-index: 400;
    box-shadow: 0 8px 20px rgba(0, 0, 0, 0.5);
  }
  .axtip.show {
    opacity: 1;
  }
  /* Square control-tile layout: the control body is centred, name supplied by the
     body itself (Knob caption / Dropdown label / Toggle caption). */
  .param.param-tile {
    flex-direction: column;
    justify-content: center;
    height: auto;
    min-height: 84px;
    min-width: 0;
    max-width: 100%;
    width: 100%;
    gap: 4px;
    padding: 10px 8px;
    border-radius: 12px;
    text-align: center;
    touch-action: none;
  }
  .param.param-tile[data-size='compact'] {
    min-height: 76px;
    min-width: 72px;
    padding: 9px 8px;
  }
  /* The fallback ring is the only body with its own value/name text; the value can
     be a long enum name, so clamp it exactly like the name below. */
  .param.param-tile .param-val {
    font-size: 13px;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .param.param-tile .param-name {
    font-size: 10px;
    letter-spacing: 0.06em;
    color: color-mix(in srgb, var(--param-color) 55%, var(--text2));
  }
</style>
