<script lang="ts">
  import type { NamedParam } from '$lib/api/types';
  import { paramValue, normFromValue, fmtValue } from '$lib/ui/format';
  import type { EQBand, EQShape } from './eq';
  import { isGainless, responseDb } from './filterResponse';
  import { getEditorSurface } from '$lib/editor/editorSurface';
  const editor = getEditorSurface();

  const mob = $derived(editor.isMobile);

  let {
    bands,
    gainRange = 20,
    accent = '#35c9d6',
    devicePoints,
    label = 'EQ response',
    onSet
  }: {
    bands: EQBand[];
    gainRange?: number;
    accent?: string;
    /** A curve the device computed, drawn as is in place of the bands' own: evenly spaced in log
     *  frequency across the plot, -1..+1 over its height. Empty draws no curve. */
    devicePoints?: number[];
    label?: string;
    onSet: (p: NamedParam, norm: number) => void;
  } = $props();

  let cw = $state(560); // measured → real px so nodes stay round (no aspect stretch)
  let ch = $state(210); // measured height → the graph fills its widget (scales with size)
  const H = $derived(Math.max(110, ch));
  const FMIN = 20;
  const FMAX = 20000;
  const lx = Math.log10(FMIN);
  const rx = Math.log10(FMAX);
  const xOf = (hz: number) => ((Math.log10(Math.max(FMIN, Math.min(FMAX, hz))) - lx) / (rx - lx)) * cw;
  const yOf = (db: number) => H / 2 - (db / gainRange) * (H / 2 - 12);
  const hzAt = (px: number) => Math.pow(10, lx + (Math.max(0, Math.min(cw, px)) / cw) * (rx - lx));
  const dbAt = (py: number) => ((H / 2 - py) / (H / 2 - 12)) * gainRange;

  const GRID_F = [50, 100, 500, 1000, 5000, 10000];
  const flbl = (f: number) => (f >= 1000 ? f / 1000 + 'k' : '' + f);

  const model = $derived(
    bands.map((b) => ({
      band: b,
      shape: b.shape ?? 'bell',
      gv: b.gain ? paramValue(b.gain) : 0,
      fv: b.centerHz ?? (b.freq ? paramValue(b.freq) : 1000),
      qv: b.q ? paramValue(b.q) : undefined
    }))
  );

  const bandDb = ({ shape, fv, gv, qv, band }: (typeof model)[number], f: number): number =>
    band.off ? 0 : responseDb(shape, f, fv, { gain: gv, q: qv, order: band.order, analog: band.analog });

  const STEPS = 240;
  const curve = $derived.by(() => {
    if (devicePoints) {
      const last = devicePoints.length - 1;
      if (last < 1) return '';
      return 'M' + devicePoints.map((v, i) => `${((i / last) * cw).toFixed(1)},${yOf(v * gainRange).toFixed(1)}`).join(' L');
    }
    const pts: string[] = [];
    // Sample each band's own frequency too, so a narrow peak or notch is never stepped over.
    const xs = [...Array.from({ length: STEPS + 1 }, (_, i) => (i / STEPS) * cw), ...model.map((m) => xOf(m.fv))].sort((a, b) => a - b);
    for (const px of xs) {
      const f = hzAt(px);
      let db = 0;
      for (const m of model) db += bandDb(m, f);
      // Run past the plot edge (the svg clips it) so a steep cut exits the graph instead of flattening.
      pts.push(`${px.toFixed(1)},${yOf(Math.max(-3 * gainRange, Math.min(3 * gainRange, db))).toFixed(1)}`);
    }
    return 'M' + pts.join(' L');
  });
  // composite dB at a frequency (sum of all bands) — so nodes sit ON the curve, like FabFilter
  const compAt = (f: number) => model.reduce((s, m) => s + bandDb(m, f), 0);
  const nodeY = (m: (typeof model)[number]) => yOf(Math.max(-gainRange, Math.min(gainRange, compAt(m.fv))));

  // ── drag ──
  let drag = $state<{ band: EQBand; shape: EQShape } | null>(null);
  const activeKey = $derived(drag?.band.key ?? null);

  // ── hover cursor: a vertical bar under the pointer, labelled with the frequency it points at ──
  let hoverX = $state<number | null>(null);
  const cursor = $derived.by(() => {
    if (hoverX == null || cw <= 0) return null;
    const label = fmtValue({ norm: hoverX / cw, unit: 'Hz', min: FMIN, max: FMAX, log: true });
    const w = label.length * 6 + 12; // 10px mono ≈ 6px per character
    // The label follows the bar but stops at the plot edges so it is never clipped.
    return { x: hoverX, label, w, lx: Math.max(2, Math.min(cw - w - 2, hoverX - w / 2)) };
  });
  function hover(e: PointerEvent, svg: SVGSVGElement) {
    if (e.pointerType === 'touch') return; // a finger has no hover, and would leave the bar stranded
    // Against the on-screen rect, because the device canvas draws this graph under a scale transform.
    const r = svg.getBoundingClientRect();
    hoverX = Math.max(0, Math.min(cw, ((e.clientX - r.left) / r.width) * cw));
  }
  function down(e: PointerEvent, m: (typeof model)[number]) {
    e.preventDefault();
    (e.target as Element).setPointerCapture?.(e.pointerId);
    drag = { band: m.band, shape: m.shape };
  }
  function move(e: PointerEvent, svg: SVGSVGElement) {
    if (!drag) return;
    const r = svg.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * cw;
    const py = ((e.clientY - r.top) / r.height) * H;
    const b = drag.band;
    if (b.freq) onSet(b.freq, normFromValue(hzAt(px), b.freq));
    if (!isGainless(drag.shape) && b.gain) onSet(b.gain, normFromValue(dbAt(py), b.gain));
  }
  function up() {
    drag = null;
  }
  function wheel(e: WheelEvent, b: EQBand) {
    if (!b.q) return;
    e.preventDefault();
    onSet(b.q, Math.max(0, Math.min(1, (b.q.norm ?? 0) - e.deltaY / 1200)));
  }
</script>

<div class="eqwrap" bind:clientWidth={cw} bind:clientHeight={ch}>
  <svg
    class="eq"
    width={cw}
    height={H}
    role="application"
    aria-label={label}
    onpointermove={(e) => { hover(e, e.currentTarget); move(e, e.currentTarget); }}
    onpointerup={up}
    onpointerleave={() => { hoverX = null; up(); }}
  >
    <rect x="0.5" y="0.5" width={cw - 1} height={H - 1} rx="11" fill="var(--bg)" stroke="var(--border)" stroke-width="1" />
    <line x1="0" y1={H / 2} x2={cw} y2={H / 2} style="stroke:var(--border2)" stroke-width="1" />
    {#each GRID_F as f (f)}
      <line x1={xOf(f)} y1="0" x2={xOf(f)} y2={H} style="stroke:var(--border)" stroke-width="1" />
      <text x={xOf(f) + 3} y={H - 5} style="fill:var(--textmuted)" font-size="9" font-family="var(--font-mono)">{flbl(f)}</text>
    {/each}
    {#if curve}<path d="{curve} L{cw},{H / 2} L0,{H / 2} Z" fill={accent} opacity="0.12" />
    <path class="curve" d={curve} fill="none" stroke={accent} stroke-width="2" />{/if}
    {#if cursor}
      <line class="cursor" x1={cursor.x} y1="0" x2={cursor.x} y2={H} stroke-width="1" />
    {/if}
    {#each model as m (m.band.key)}
      <g class="node" class:fixed={!m.band.freq} class:sel={activeKey === m.band.key} onpointerdown={(e) => down(e, m)} onwheel={(e) => wheel(e, m.band)} role="button" tabindex="-1" aria-label="{m.band.gain?.name ?? m.band.freq?.name ?? 'EQ'} band">
        <circle cx={xOf(m.fv)} cy={nodeY(m)} r={mob ? 22 : 13} fill="transparent" />
        {#if activeKey === m.band.key}
          <circle cx={xOf(m.fv)} cy={nodeY(m)} r={mob ? 15 : 12} fill={accent} opacity="0.18" />
        {/if}
        <circle cx={xOf(m.fv)} cy={nodeY(m)} r={mob ? 8.5 : 6.5} fill={accent} style="stroke:var(--bg)" stroke-width="2" />
      </g>
    {/each}
    {#if cursor}
      <!-- At the top, so it never covers the grid's own frequency labels along the bottom. -->
      <g class="cursorlbl" data-testid="eq-cursor">
        <rect x={cursor.lx} y="3" width={cursor.w} height="15" rx="4" stroke-width="1" />
        <text x={cursor.lx + cursor.w / 2} y="14" text-anchor="middle" font-size="10" font-family="var(--font-mono)">{cursor.label}</text>
      </g>
    {/if}
  </svg>
</div>

<style>
  .eqwrap {
    position: relative;
    width: 100%;
    height: 100%;
    min-height: 110px;
  }
  .eq {
    display: block;
    border-radius: 11px;
    touch-action: none;
  }
  .cursor {
    stroke: var(--text-mut);
    pointer-events: none;
  }
  .cursorlbl {
    pointer-events: none;
  }
  .cursorlbl rect {
    fill: var(--bg);
    stroke: var(--border2);
  }
  .cursorlbl text {
    fill: var(--text);
  }
  .node {
    cursor: grab;
  }
  .node.fixed {
    cursor: ns-resize;
  }
  .node:active {
    cursor: grabbing;
  }
</style>
