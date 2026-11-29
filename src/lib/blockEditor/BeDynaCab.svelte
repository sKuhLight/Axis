<script lang="ts">
  // The DynaCab mic graphic, interactive (M14): a side-view cone, the speaker centre at Position 0 and the rim
  // at 1. Dragging the dot writes Position through the host (the same param path as the knob); Distance is a
  // depth cue. Read-only while arranging or without a host write hook.
  import type { BlockVisual } from '../types';
  import { getBeHost } from './beHost';
  import { DYNA_CAB, depthScale, dynaReadout, positionForX, roleParamId, xForPosition } from './visuals/dynaCabModel';

  let { visual, edit = false }: { visual: BlockVisual; edit?: boolean } = $props();
  const host = getBeHost();
  // Resolve every role through the visual itself (`roleParamId`), never a loose `roles[...]` read that could
  // name another instance's param: the interactive Position is this graphic's own role or nothing.
  const positionId = $derived(roleParamId(visual, 'position'));
  const distanceId = $derived(roleParamId(visual, 'distance'));
  const cabTypeId = $derived(roleParamId(visual, 'cabType'));
  const micId = $derived(roleParamId(visual, 'mic'));
  const positionOf = $derived(positionId != null ? host.knob(positionId) : undefined);
  const distanceOf = $derived(distanceId != null ? host.knob(distanceId) : undefined);
  const pos = $derived(positionOf?.norm ?? null);
  const dist = $derived(distanceOf?.norm ?? null);
  const cabName = $derived.by(() => {
    const e = cabTypeId != null ? host.enm(cabTypeId) : undefined;
    return e?.options.find((o) => o.value === e.value)?.label ?? '';
  });
  const micName = $derived.by(() => {
    const e = micId != null ? host.enm(micId) : undefined;
    return e?.options.find((o) => o.value === e.value)?.label ?? '';
  });
  const interactive = $derived(!edit && !!host.graphSet && positionId != null);
  const dotX = $derived(xForPosition(pos ?? 0.5));
  const depth = $derived(depthScale(dist ?? 0.4));
  const readout = $derived(dynaReadout(pos, dist));
  const caption = $derived([cabName, micName, positionOf ? `position ${host.typeName === null ? '' : ''}${readout.split(' · ')[0]?.replace('P ', '')}` : '', distanceOf ? `distance ${readout.split(' · ')[1]?.replace('D ', '')}` : ''].filter(Boolean).join(', '));
  const aria = $derived(`${visual.title}: ${caption || 'no mic position or distance'}`);

  let root = $state<HTMLElement | null>(null);
  let dragPointer: number | null = null;

  function svgX(clientX: number): number {
    const el = root?.querySelector('svg');
    if (!el) return DYNA_CAB.apexX;
    const r = el.getBoundingClientRect();
    return ((clientX - r.left) / Math.max(1, r.width)) * 100;
  }
  function write(clientX: number): void {
    if (!interactive || positionId == null) return;
    host.graphSet?.(visual, 'position', positionForX(svgX(clientX)));
  }
  function down(event: PointerEvent): void {
    if (!interactive || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    dragPointer = event.pointerId;
    try {
      (event.currentTarget as Element).setPointerCapture?.(event.pointerId);
    } catch {
      /* the element may already be gone (a re-render): the window listener below still ends the drag */
    }
    write(event.clientX);
  }
  function move(event: PointerEvent): void {
    if (dragPointer !== event.pointerId) return;
    event.preventDefault();
    write(event.clientX);
  }
  /** Always end the gesture: pointerup, pointercancel and a lost capture all clear the flag and release. A
   *  pointer still captured after the drag would swallow the next press on the grid (a cell click). */
  function end(event?: PointerEvent): void {
    const id = dragPointer ?? event?.pointerId ?? null;
    dragPointer = null;
    if (id == null) return;
    const el = (event?.currentTarget as Element | null) ?? root?.querySelector('.be-dynahit');
    try {
      el?.releasePointerCapture?.(id);
    } catch {
      /* capture already gone */
    }
  }
  // a lost pointer (capture stolen, window blur, a press elsewhere) still ends the gesture
  $effect(() => {
    if (dragPointer == null) return;
    const stop = (): void => end();
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
    window.addEventListener('blur', stop);
    return () => {
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
      window.removeEventListener('blur', stop);
    };
  });
  // unmount (another block opened while dragging): never leave a capture behind
  $effect(() => () => end());
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="be-dynacab" bind:this={root} data-be-graph="dynaCab" role="img" aria-label={aria} title={visual.title}>
  <svg viewBox="0 0 100 60" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
    <defs>
      <linearGradient id="be-cab-cone" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stop-color="var(--accent)" stop-opacity="0.32" />
        <stop offset="1" stop-color="var(--accent)" stop-opacity="0.10" />
      </linearGradient>
    </defs>
    <!-- the cab body and the cone (apex = speaker centre, rim = edge) -->
    <rect x="2" y="4" width="94" height="52" rx="6" fill="var(--surface)" stroke="var(--border)" stroke-width="1" />
    <path
      d={`M${DYNA_CAB.apexX},${DYNA_CAB.midY - DYNA_CAB.halfApex} L${DYNA_CAB.rimX},${DYNA_CAB.midY - DYNA_CAB.halfRim} L${DYNA_CAB.rimX},${DYNA_CAB.midY + DYNA_CAB.halfRim} L${DYNA_CAB.apexX},${DYNA_CAB.midY + DYNA_CAB.halfApex} Z`}
      fill="url(#be-cab-cone)"
      stroke="var(--border2)"
      stroke-width="1"
    />
    <circle cx={DYNA_CAB.apexX} cy={DYNA_CAB.midY} r={DYNA_CAB.halfApex} fill="var(--border2)" />
    <!-- the mic axis and its dot (bound to Position) -->
    <line x1={DYNA_CAB.apexX} y1={DYNA_CAB.midY} x2={DYNA_CAB.rimX} y2={DYNA_CAB.midY} stroke="var(--border)" stroke-width="0.8" stroke-dasharray="2 2" />
    <circle cx={dotX} cy={DYNA_CAB.midY} r={depth.radius + (interactive ? 2.4 : 0)} fill="transparent" stroke={interactive ? 'var(--accent)' : 'none'} stroke-width="1" />
    <circle cx={dotX} cy={DYNA_CAB.midY} r={depth.radius} fill="var(--accent)" fill-opacity={depth.opacity} />
    <text x={DYNA_CAB.rimX + 6} y={DYNA_CAB.midY - 2} class="be-dynaval">{readout}</text>
    <text x={DYNA_CAB.rimX + 6} y={DYNA_CAB.midY + 8} class="be-dynahint">{interactive ? 'drag the dot' : ''}</text>
    {#if interactive}
      <rect
        class="be-dynahit"
        x={DYNA_CAB.apexX - 4}
        y={DYNA_CAB.hitTop}
        width={DYNA_CAB.rimX - DYNA_CAB.apexX + 8}
        height={DYNA_CAB.hitBottom - DYNA_CAB.hitTop}
        onpointerdown={down}
        onpointermove={move}
        onpointerup={end}
        onpointercancel={end}
        onlostpointercapture={end}
      />
    {/if}
  </svg>
  <div class="be-dynacap" data-be-graph-caption>{caption}</div>
</div>

<style>
  .be-dynacab {
    position: relative;
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
    padding: 18px 6px 4px;
    box-sizing: border-box;
  }
  .be-dynacab svg {
    flex: 1;
    min-height: 0;
    width: 100%;
  }
  .be-dynahit {
    fill: transparent;
    cursor: ew-resize;
    touch-action: none;
  }
  .be-dynaval {
    fill: var(--text);
    font: 700 6px/1 var(--font-mono);
  }
  .be-dynahint {
    fill: var(--textdim);
    font: 600 4.5px/1 var(--font-ui);
  }
  .be-dynacap {
    flex: none;
    overflow: hidden;
    color: var(--textdim);
    font: 600 8px/1.2 var(--font-ui);
    text-align: center;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
</style>
