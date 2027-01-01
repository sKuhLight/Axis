<script lang="ts">
  import type { NamedParam } from '$lib/api/types';
  import { paramValue, normFromValue, fmtCompact, fmtValue } from '$lib/ui/format';
  import type { EQBand, EQShape } from './eq';
  import { isGainless, responseDb } from './filterResponse';
  import { getEditorSurface } from '$lib/editor/editorSurface';
  const editor = getEditorSurface();

  const mob = $derived(editor.isMobile);

  let {
    bands,
    gainRange = 20,
    accent = '#35c9d6',
    onSet
  }: { bands: EQBand[]; gainRange?: number; accent?: string; onSet: (p: NamedParam, norm: number) => void } = $props();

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

  // ── drag + readout ──
  // On mobile there's no scroll-wheel, so a tapped node stays "selected": the readout HUD sticks
  // and exposes Q −/+ steppers. Desktop keeps the transient (drag-only) HUD + wheel-to-Q.
  let drag = $state<{ band: EQBand; shape: EQShape } | null>(null);
  let selKey = $state<string | null>(null); // mobile: persistently selected band
  const activeKey = $derived(drag?.band.key ?? (mob ? selKey : null));
  const activeM = $derived(activeKey ? model.find((x) => x.band.key === activeKey) : undefined);
  const hud = $derived.by(() => {
    const m = activeM;
    if (!m) return null;
    return {
      f: fmtCompact(m.band.freq ? m.band.freq : { norm: normFromValue(m.fv, { min: 20, max: 20000, log: true }), value: m.fv, unit: 'Hz', min: 20, max: 20000, log: true }),
      g: isGainless(m.shape) || !m.band.gain ? '—' : fmtCompact(m.band.gain),
      q: m.band.q ? fmtCompact(m.band.q) : '—',
      hasQ: !!m.band.q,
      band: m.band
    };
  });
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
    if (mob) selKey = m.band.key;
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
  function bumpQ(b: EQBand, dir: number) {
    if (!b.q) return;
    onSet(b.q, Math.max(0, Math.min(1, (b.q.norm ?? 0) + dir * 0.06)));
  }
  // tapping empty graph area clears the mobile selection
  function bgTap() {
    if (mob && !drag) selKey = null;
  }
</script>

<div class="eqwrap" bind:clientWidth={cw} bind:clientHeight={ch}>
  <svg
    class="eq"
    width={cw}
    height={H}
    role="application"
    aria-label="EQ response"
    onpointermove={(e) => { hover(e, e.currentTarget); move(e, e.currentTarget); }}
    onpointerup={up}
    onpointerleave={() => { hoverX = null; up(); }}
    onpointerdown={bgTap}
  >
    <rect x="0.5" y="0.5" width={cw - 1} height={H - 1} rx="11" fill="var(--bg)" stroke="var(--border)" stroke-width="1" />
    <line x1="0" y1={H / 2} x2={cw} y2={H / 2} style="stroke:var(--border2)" stroke-width="1" />
    {#each GRID_F as f (f)}
      <line x1={xOf(f)} y1="0" x2={xOf(f)} y2={H} style="stroke:var(--border)" stroke-width="1" />
      <text x={xOf(f) + 3} y={H - 5} style="fill:var(--textmuted)" font-size="9" font-family="var(--font-mono)">{flbl(f)}</text>
    {/each}
    <path d="{curve} L{cw},{H / 2} L0,{H / 2} Z" fill={accent} opacity="0.12" />
    <path d={curve} fill="none" stroke={accent} stroke-width="2" />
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
      <!-- On the frequency axis, over the grid labels; the top edge belongs to the title and the drag readout. -->
      <g class="cursorlbl" data-testid="eq-cursor">
        <rect x={cursor.lx} y={H - 18} width={cursor.w} height="15" rx="4" stroke-width="1" />
        <text x={cursor.lx + cursor.w / 2} y={H - 7} text-anchor="middle" font-size="10" font-family="var(--font-mono)">{cursor.label}</text>
      </g>
    {/if}
  </svg>
  {#if hud}
    <div class="rd mono" class:mob>
      <span><b>{hud.f}</b> Hz</span><span><b>{hud.g}</b> dB</span>
      {#if mob && hud.hasQ}
        <span class="qctl">Q <b>{hud.q}</b>
          <!-- svelte-ignore a11y_consider_explicit_label -->
          <button class="qbtn" onpointerdown={(e) => { e.stopPropagation(); bumpQ(hud.band, -1); }}>−</button>
          <button class="qbtn" onpointerdown={(e) => { e.stopPropagation(); bumpQ(hud.band, 1); }}>+</button>
        </span>
      {:else}
        <span>Q <b>{hud.q}</b></span>
      {/if}
    </div>
  {/if}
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
  /* Top-RIGHT: the host overlays the widget's title on the top-left corner of the graph,
     so a top-left readout would sit under it while dragging. */
  .rd {
    position: absolute;
    top: 8px;
    right: 10px;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 5px 10px;
    background: color-mix(in srgb, var(--bg) 82%, transparent);
    border: 1px solid var(--border2);
    border-radius: 8px;
    font-size: 11px;
    color: var(--text-mut);
    pointer-events: none;
  }
  /* mobile: dock the readout to the TOP so it never covers the frequency-axis labels along the
     bottom edge, and re-enable pointer events so the Q steppers are tappable */
  .rd.mob {
    top: 6px;
    bottom: auto;
    right: 6px;
    justify-content: flex-end;
    padding: 7px 10px;
    font-size: 12px;
    pointer-events: auto;
  }
  .rd b {
    color: var(--text);
    font-weight: 700;
  }
  .qctl {
    display: inline-flex;
    align-items: center;
    gap: 7px;
  }
  .qbtn {
    width: 30px;
    height: 30px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: var(--surface2);
    border: 1px solid var(--border2);
    border-radius: 8px;
    color: var(--text);
    font-size: 17px;
    line-height: 1;
    cursor: pointer;
    touch-action: manipulation;
  }
  .qbtn:active {
    background: var(--accent);
    color: var(--accentink, #04242a);
  }
</style>
