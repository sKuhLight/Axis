// Macros: record a handful of parameter edits once, replay them on any preset with one click. Edits
// arrive from the parameter slice through `capture`; a run writes straight to `forgefx` (never through
// the slice's setters, which would record one history step per control) and logs ONE composite entry.
import { forgefx } from '$lib/api/forgefx';
import type { Layout } from '$lib/device/grid';
import { history, type HistoryOp } from './history.svelte';
import { changeCount, mergeStep, missingBlocks, parseMacros, type Macro, type MacroStep } from './macroSteps';
import { notifyMutation } from './syncBus';

const STORE_KEY = 'axis.macros.v1';

export interface MacrosHost {
  readonly layout: Layout;
  readonly status: 'loading' | 'ready' | 'offline';
  readonly legacyAm4: boolean;
  /** Short model name of the attached unit, or null while none is known. */
  readonly model: string | null;
  /** Reflect a value the device now holds in every loaded copy of that control. */
  echo: (step: Pick<MacroStep, 'eid' | 'paramId' | 'value' | 'continuous'>) => void;
  /** Re-read the open block when it is one of these. */
  reloadOpenBlock: (effectIds: ReadonlySet<number>) => Promise<void>;
  showToast: (text: string, accent?: string) => void;
}

/** A macro under review: just recorded (`id` null) or opened for editing. */
export interface MacroDraft { id: string | null; name: string; model: string; steps: MacroStep[] }

type ParamOp = Extract<HistoryOp, { kind: 'param' }>;

export class MacroStore {
  #host: MacrosHost;
  constructor(host: MacrosHost) { this.#host = host; }

  #all = $state<Macro[]>(load());
  recording = $state(false);
  /** Steps captured so far in the recording under way. */
  captured = $state<MacroStep[]>([]);
  draft = $state<MacroDraft | null>(null);
  running = $state(false);
  /** The macro a recording or review started from; null for a new one. */
  #source: { id: string; name: string } | null = null;
  #recordModel = '';

  /** This model's macros. With no unit known yet they all show (and none can run). */
  get list(): Macro[] {
    const model = this.#host.model;
    return model ? this.#all.filter((m) => m.model === model) : this.#all;
  }
  /** Any stored macro, whatever unit it was recorded on. */
  find = (id: string | null): Macro | undefined => this.#all.find((m) => m.id === id);
  get canRecord(): boolean {
    return this.#host.status === 'ready' && !!this.#host.model && !this.recording && !this.draft && !this.running;
  }

  /** Why this macro cannot run right now, or null when it can. */
  blockedReason = (m: Macro): string | null => {
    if (this.#host.status !== 'ready' || !this.#host.model) return 'Device not connected';
    if (this.#host.model !== m.model) return `Recorded on ${m.model}`;
    const missing = missingBlocks(m.steps, this.#placed());
    if (missing.length) return `Not in this preset: ${missing.join(', ')}`;
    if (this.recording) return 'Stop recording first';
    return null;
  };
  #placed = () => new Set(this.#host.layout.cells.map((c) => c.effectId));

  // ── record ──
  startRecording = (source: { id: string; name: string } | null = null) => {
    if (this.#host.status !== 'ready' || !this.#host.model || this.recording || this.running) return;
    this.#source = source;
    this.#recordModel = this.#host.model;
    this.draft = null;
    this.captured = [];
    this.recording = true;
  };
  capture = (step: MacroStep) => {
    if (this.recording) this.captured = mergeStep(this.captured, step);
  };
  /** An undo/redo moved a control: keep a captured value honest, but never capture a new control. */
  amend = (eid: number, paramId: number, value: number, display: string) => {
    if (!this.recording) return;
    this.captured = this.captured.map((s) => (s.eid === eid && s.paramId === paramId ? { ...s, value, display } : s));
  };
  cancelRecording = () => {
    this.recording = false;
    this.captured = [];
  };
  stopRecording = () => {
    if (!this.recording || !this.captured.length) return;
    this.draft = { id: this.#source?.id ?? null, name: this.#source?.name ?? '', model: this.#recordModel, steps: this.captured };
    this.cancelRecording();
  };

  // ── review / edit ──
  edit = (m: Macro) => {
    if (this.recording || this.running) return;
    this.draft = { id: m.id, name: m.name, model: m.model, steps: [...m.steps] };
  };
  removeDraftStep = (index: number) => {
    if (this.draft) this.draft = { ...this.draft, steps: this.draft.steps.filter((_, i) => i !== index) };
  };
  discardDraft = () => { this.draft = null; };
  /** Returns the saved macro's id, or null when the draft can't be saved yet. */
  saveDraft = (): string | null => {
    const d = this.draft;
    const name = d?.name.trim();
    if (!d || !name || !d.steps.length) return null;
    const macro: Macro = { id: d.id ?? newId(), name, model: d.model, steps: $state.snapshot(d.steps) };
    this.#all = this.#all.some((m) => m.id === macro.id)
      ? this.#all.map((m) => (m.id === macro.id ? macro : m))
      : [...this.#all, macro];
    this.draft = null;
    this.#persist();
    return macro.id;
  };
  remove = (id: string) => {
    this.#all = this.#all.filter((m) => m.id !== id);
    if (this.draft?.id === id) this.draft = null;
    this.#persist();
  };

  // ── run ──
  run = async (m: Macro): Promise<void> => {
    if (this.running || this.blockedReason(m)) return;
    this.running = true;
    const legacy = this.#host.legacyAm4;
    const historyKey = history.key;
    const done: ParamOp[] = [];
    let failure: string | null = null;
    try {
      // Read every target first: undo needs the values being replaced, and a control that isn't there
      // must stop the run before anything is written.
      const ops: ParamOp[] = [];
      for (const eid of new Set(m.steps.map((s) => s.eid))) {
        const r = legacy ? await forgefx.am4BlockParams(eid) : await forgefx.blockParams(eid, { observe: false });
        for (const s of m.steps.filter((x) => x.eid === eid)) {
          const base = { kind: 'param' as const, eid, paramId: s.paramId, continuous: s.continuous, to: s.value, block: s.block, param: s.param };
          if (s.continuous) {
            const p = r.named.find((x) => x.id === s.paramId);
            if (p?.norm == null) throw new Error(`${s.block} has no ${s.param}`);
            ops.push({ ...base, from: p.norm, min: p.min, max: p.max, unit: p.unit, log: p.log });
          } else {
            const e = (r.enums ?? []).find((x) => x.id === s.paramId);
            if (!e) throw new Error(`${s.block} has no ${s.param}`);
            const label = (v: number) => e.options.find((o) => o.value === v)?.label;
            ops.push({ ...base, from: e.value, fromLabel: label(e.value), toLabel: label(s.value) });
          }
        }
      }
      for (const s of m.steps) {
        // The buffer was swapped under us: the rest belongs to a preset the user has left.
        if (history.key !== historyKey || !this.#placed().has(s.eid)) throw new Error('the preset changed');
        if (legacy) await (s.continuous ? forgefx.am4SetParamNorm(s.eid, s.paramId, s.value) : forgefx.am4SetParamValue(s.eid, s.paramId, s.value));
        else await forgefx.setParam(s.eid, s.paramId, s.value, s.continuous);
        done.push(ops.find((o) => o.eid === s.eid && o.paramId === s.paramId)!);
        this.#host.echo(s);
      }
    } catch (e) {
      failure = e instanceof Error ? e.message : String(e);
    }
    try {
      if (done.length && history.key === historyKey) {
        history.recordComposite(`Macro “${m.name}” · ${failure ? `${done.length} of ${m.steps.length} changes` : changeCount(done.length)}`, done);
        await this.#host.reloadOpenBlock(new Set(done.map((o) => o.eid)));
      }
      if (!failure) this.#host.showToast(`${m.name} applied`, '#5fc46b');
      else if (done.length) this.#host.showToast(`${m.name}: only ${done.length} of ${m.steps.length} changes applied (${failure})`, '#d6543f');
      else this.#host.showToast(`${m.name} not applied: ${failure}`, '#d6543f');
    } finally {
      this.running = false;
    }
  };

  // ── persistence ──
  #persist = () => {
    const data = $state.snapshot(this.#all);
    cache(data);
    forgefx.putDoc('config', 'macros', data).catch(() => {});
    notifyMutation();
  };
  /** A config push from another UI: adopt it without re-publishing (that would loop). */
  applyRemoteConfig = (data: unknown) => {
    if (!Array.isArray(data)) return;
    this.#all = parseMacros(data);
    cache(this.#all);
  };
}

const newId = () => globalThis.crypto?.randomUUID?.() ?? `m-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6)}`;
function load(): Macro[] {
  if (typeof localStorage === 'undefined') return [];
  try { return parseMacros(JSON.parse(localStorage.getItem(STORE_KEY) ?? '[]')); } catch { return []; }
}
function cache(macros: Macro[]): void {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(macros)); } catch { /* quota: in-memory only */ }
}
