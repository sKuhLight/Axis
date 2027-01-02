// Selection, open-block data, parameter writes, tabs, swipe controls and pinned hydration. Grid
// state is reached through ParamEditingHost so this slice never imports its grid sibling.
import { forgefx, ForgeError } from '$lib/api/forgefx';
import type { Cell, Layout } from '$lib/device/grid';
import { monitorsByFamily } from '$lib/device/deviceMonitors';
import { geqBandsFromLayout } from '$lib/graphs/eq';
import { fmtControlValue, normFromValue, paramValue } from '$lib/ui/format';
import type { DecodedBlockFile, DeviceLayout, EnumParam, MeterVal, NamedParam, ResolvedTab, TabDef } from '$lib/api/types';
import { history } from './history.svelte';
import { loadLayouts, loadSwipe, newTabId, resolveTabs, saveLayouts, saveSwipe, type SwipeCtrl } from './layouts';
import type { MacroStep } from './macroSteps';
import { isMetronomeLevel, isMetronomeSwitch, isTempoKnob, metronome, METRONOME_DEVICE } from './metronome.svelte';

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

export interface ParamEditingHost {
  readonly layout: Layout;
  readonly status: 'loading' | 'ready' | 'offline';
  readonly legacyAm4: boolean;
  readonly paramsWithoutPack: boolean;
  readonly hasCursorSelect: boolean;
  readonly hasBlockMeters: boolean;
  readonly slowLink: boolean;
  loadGrid: () => Promise<void>;
  scheduleBlockStateReload: () => void;
  showToast: (text: string, accent?: string) => void;
  clearLooperWave: () => void;
  /** Record a new device tempo (BPM) with its owner — state only, no device write. */
  applyTempo: (bpm: number) => void;
  /** effectIds of the virtual effects (Setup, Controllers, …): in every preset, never on the grid. */
  readonly virtualEffectIds: ReadonlySet<number>;
  /** A user edit to a control on a placed block, whatever surface it came from. */
  onParamEdit: (step: MacroStep) => void;
}

export class ParamEditingStore {
  #host: ParamEditingHost;
  constructor(host: ParamEditingHost) {
    this.#host = host;
    // The metronome switch/level appear on two surfaces — this slice's Controllers Tempo/Pitch page
    // (via `crossParams`) and the metronome modal/widget. Mirror a modal/widget change back into the
    // hydrated cross params so the Controllers control flips immediately.
    metronome.onChange(() => this.#mirrorMetronome());
  }

  #seedMetronomeFromCross = () => {
    const global = this.crossParams[METRONOME_DEVICE.switchEid];
    if (!global) return;
    const sw = global.enums.find((e) => e.paramName === 'GLOBAL_METRONOME');
    if (sw) metronome.applySwitch(sw.value > 0);
    const lvl = global.named.find((p) => p.paramName === 'GLOBAL_METLEVEL1');
    if (lvl) metronome.applyLevel(lvl.value);
  };

  #mirrorMetronome = () => {
    const eid = METRONOME_DEVICE.switchEid;
    // GLOBAL can be loaded twice over: as the open page's cross params, and as a pinned control's copy.
    if (this.#mirrorMetronomeInto(this.crossParams[eid])) this.crossParams = { ...this.crossParams };
    if (this.#mirrorMetronomeInto(this.pinnedParams[eid])) this.pinnedParams = { ...this.pinnedParams };
  };
  #mirrorMetronomeInto = (cp: { named: NamedParam[]; enums: EnumParam[] } | undefined): boolean => {
    if (!cp) return false;
    let changed = false;
    const sw = cp.enums.find((e) => e.paramName === 'GLOBAL_METRONOME');
    const on = metronome.running ? 1 : 0;
    if (sw && sw.value !== on) { sw.value = on; changed = true; }
    const lvl = cp.named.find((p) => p.paramName === 'GLOBAL_METLEVEL1');
    if (lvl && lvl.value !== metronome.level) {
      lvl.value = metronome.level;
      if (lvl.min != null && lvl.max != null) lvl.norm = (metronome.level - lvl.min) / (lvl.max - lvl.min);
      changed = true;
    }
    return changed;
  };

  selKey = $state<string | null>(null);
  editorOpen = $state(false);
  editorH = $state(380);
  params = $state<NamedParam[]>([]);
  enums = $state<EnumParam[]>([]);
  blockType = $state<{ value: number; name: string } | null>(null);
  blockSlug = $state<string | null>(null);
  sheetState = $state<'loading' | 'ready' | 'error' | 'nopack'>('loading');
  #paramsEid: number | null = null;
  /** Bumped once the DEVICE holds a change to the open block: an edit confirmed, a value echoed back, or
   *  the block re-read. Anything the device computes from the block (the speaker curve) re-reads on it. */
  openBlockRev = $state(0);
  #confirmed = (eid: number) => { if (this.selected?.effectId === eid) this.openBlockRev++; };
  blockLayout = $state<DeviceLayout | null>(null);
  virtual = $state<{ eid: number; slug: string; name: string } | null>(null);
  /** Params of blocks a layout control cross-references (`crossBlock.effectId`), keyed by effectId.
   *  A global metronome knob on the Controllers page lives on effectId 1, not on Controllers — this is
   *  where its live params come from. Each param is tagged with `effectId` so writes route there. */
  crossParams = $state<Record<number, { named: NamedParam[]; enums: EnumParam[] }>>({});
  #crossLoading = new Set<number>();

  activePage = $state('');
  customLayouts = $state<Record<string, TabDef[]>>({});
  editingTabs = $state(false);
  swipeControls = $state<Record<string, SwipeCtrl[]>>({});
  meters = $state<Record<number, { defaultId: number; defaultName: string; typeName: string; vals: Record<number, MeterVal> }>>({});
  activeCtl = $state<Record<number, number>>({});
  pinnedParams = $state<Record<number, { named: NamedParam[]; enums: EnumParam[] }>>({});
  #pinnedRefs = new Map<number, number>();
  #hydratePinnedTimer: ReturnType<typeof setTimeout> | null = null;
  monitorParams = $state<import('$lib/api/types').MonitorParams | null>(null);
  #monitorParamsLoad: Promise<void> | null = null;
  #sendTimers: Record<string | number, ReturnType<typeof setTimeout>> = {};
  #metersTimer: ReturnType<typeof setTimeout> | null = null;

  init = () => {
    this.customLayouts = loadLayouts();
    this.swipeControls = loadSwipe();
  };

  get selected(): Cell | null {
    if (this.virtual) {
      const v = this.virtual;
      return { row: -1, col: -1, kind: 'block', effectId: v.eid, display: v.name, pack: v.slug, color: '#35c9d6', fromRows: [] };
    }
    if (!this.selKey) return null;
    return [...this.#host.layout.cells, ...this.#host.layout.shunts].find((c) => `${c.row},${c.col}` === this.selKey) ?? null;
  }
  setSelectionKey = (key: string | null) => { this.selKey = key; };
  clearVirtual = () => { this.virtual = null; };

  typeNameFor = (effectId: number): string => this.meters[effectId]?.typeName ?? '';
  loadMonitorParams = (): Promise<void> => {
    if (this.monitorParams) return Promise.resolve();
    this.#monitorParamsLoad ??= forgefx.monitors()
      .then((t) => { this.monitorParams = t ?? {}; })
      .catch(() => { this.monitorParams = {}; })
      .finally(() => { this.#monitorParamsLoad = null; });
    return this.#monitorParamsLoad;
  };
  monitorsByPid = (family: string | null | undefined): Map<number, import('$lib/api/types').MonitorEntry> =>
    monitorsByFamily(this.monitorParams, family);
  get openBlockMonitors(): Map<number, import('$lib/api/types').MonitorEntry> {
    return this.monitorsByPid(this.blockLayout?.family);
  }
  looperControl = async (action: string, on: boolean) => {
    const eid = this.selected?.effectId;
    if (eid == null) return;
    try { await forgefx.looperControl(eid, action, on); } catch { /* best-effort */ }
  };

  get familyKey(): string {
    const c = this.selected;
    return c?.pack ? c.pack.toLowerCase() : '';
  }
  get tabs(): ResolvedTab[] {
    const eqIds = this.selected?.pack === 'Amp' ? geqBandsFromLayout(this.blockLayout).map((b) => b.paramId) : [];
    return resolveTabs(this.params, this.enums, this.customLayouts[this.familyKey] ?? [], eqIds);
  }
  #persistLayouts = () => {
    this.customLayouts = { ...this.customLayouts };
    saveLayouts(this.customLayouts);
  };
  addTab = () => {
    const fam = this.familyKey;
    if (!fam) return;
    const tab: TabDef = { id: newTabId(), name: 'New Tab', paramIds: [] };
    this.customLayouts[fam] = [...(this.customLayouts[fam] ?? []), tab];
    this.#persistLayouts();
    this.activePage = tab.id;
    this.editingTabs = true;
  };
  renameTab = (id: string, name: string) => {
    const t = this.customLayouts[this.familyKey]?.find((x) => x.id === id);
    if (!t) return;
    t.name = name.trim() || t.name;
    this.#persistLayouts();
  };
  deleteTab = (id: string) => {
    const fam = this.familyKey;
    const list = this.customLayouts[fam];
    if (!list) return;
    this.customLayouts[fam] = list.filter((x) => x.id !== id);
    if (this.activePage === id) this.activePage = '__ideal';
    this.#persistLayouts();
  };
  toggleParamInTab = (id: string, paramId: number) => {
    const t = this.customLayouts[this.familyKey]?.find((x) => x.id === id);
    if (!t) return;
    t.paramIds = t.paramIds.includes(paramId) ? t.paramIds.filter((x) => x !== paramId) : [...t.paramIds, paramId];
    this.#persistLayouts();
  };

  slugOf = (c: Cell) => (c.pack ?? '').toLowerCase();
  swipeFor = (slug: string): SwipeCtrl[] => this.swipeControls[slug] ?? [];
  isSwipeControl = (paramId: number) => this.swipeFor(this.familyKey).some((c) => c.id === paramId);
  toggleSwipeControl = (p: NamedParam) => {
    if (p.id == null) return;
    const fam = this.familyKey;
    if (!fam) return;
    const list = this.swipeControls[fam] ?? [];
    this.swipeControls[fam] = list.some((c) => c.id === p.id) ? list.filter((c) => c.id !== p.id) : [...list, { id: p.id, name: p.name }];
    this.swipeControls = { ...this.swipeControls };
    saveSwipe(this.swipeControls);
    this.fetchMeters();
  };
  controlsFor = (cell: Cell): SwipeCtrl[] => {
    const user = this.swipeFor(this.slugOf(cell));
    if (user.length) return user;
    const m = this.meters[cell.effectId];
    return m ? [{ id: m.defaultId, name: m.defaultName }] : [];
  };
  meterFor = (cell: Cell): { norm: number; value: number; unit?: string; min?: number; max?: number; log?: boolean; count: number; active: number; name: string } | null => {
    const ctrls = this.controlsFor(cell);
    if (!ctrls.length) return null;
    const active = Math.min(this.activeCtl[cell.effectId] ?? 0, ctrls.length - 1);
    const v = this.meters[cell.effectId]?.vals[ctrls[active].id];
    return { norm: v?.norm ?? 0, value: v?.value ?? 0, unit: v?.unit, min: v?.min, max: v?.max, log: v?.log, count: ctrls.length, active, name: ctrls[active].name };
  };
  cycleControl = (cell: Cell, dir: number) => {
    const n = this.controlsFor(cell).length;
    if (n <= 1) return;
    this.activeCtl[cell.effectId] = (((this.activeCtl[cell.effectId] ?? 0) + dir) % n + n) % n;
    this.activeCtl = { ...this.activeCtl };
  };
  adjustSwipe = (cell: Cell, deltaNorm: number) => {
    const ctrls = this.controlsFor(cell);
    if (!ctrls.length) return;
    const active = Math.min(this.activeCtl[cell.effectId] ?? 0, ctrls.length - 1);
    const ctl = ctrls[active];
    const m = this.meters[cell.effectId] ?? { defaultId: ctl.id, defaultName: ctl.name, typeName: '', vals: {} as Record<number, MeterVal> };
    const prev = m.vals[ctl.id];
    const norm = clamp01((prev?.norm ?? 0.5) + deltaNorm);
    m.vals = { ...m.vals, [ctl.id]: { ...(prev ?? { value: 0 }), norm, value: paramValue({ norm, min: prev?.min, max: prev?.max, unit: prev?.unit, log: prev?.log }) } };
    this.meters = { ...this.meters, [cell.effectId]: m };
    if (this.selected?.effectId === cell.effectId) {
      const p = this.params.find((x) => x.id === ctl.id);
      if (p) p.norm = norm;
    }
    this.#reportEdit(cell.effectId, { id: ctl.id, name: ctl.name, ...m.vals[ctl.id] }, norm);
    const swipeKey = `${cell.effectId}:${ctl.id}`;
    clearTimeout(this.#sendTimers[swipeKey]);
    this.#sendTimers[swipeKey] = setTimeout(() => forgefx.setParam(cell.effectId, ctl.id, norm, true).catch(() => {}), 50);
  };
  fetchMeters = () => {
    if (!this.#host.hasBlockMeters || this.#host.slowLink) return;
    if (this.#metersTimer) clearTimeout(this.#metersTimer);
    this.#metersTimer = setTimeout(async () => {
      const wants: Record<string, number[]> = {};
      for (const [slug, list] of Object.entries(this.swipeControls)) if (list.length) wants[slug] = list.map((c) => c.id);
      try {
        const rows = await forgefx.meters(wants);
        const next: typeof this.meters = {};
        for (const r of rows) next[r.effectId] = { defaultId: r.defaultId, defaultName: r.defaultName, typeName: r.typeName, vals: r.vals };
        this.meters = next;
      } catch { /* meters are best-effort */ }
    }, 350);
  };

  registerPinnedBlock = (effectId: number | undefined): (() => void) => {
    if (effectId == null || effectId < 0) return () => {};
    this.#pinnedRefs.set(effectId, (this.#pinnedRefs.get(effectId) ?? 0) + 1);
    this.#scheduleHydratePinned();
    return () => {
      const next = (this.#pinnedRefs.get(effectId) ?? 1) - 1;
      if (next > 0) { this.#pinnedRefs.set(effectId, next); return; }
      this.#pinnedRefs.delete(effectId);
      if (this.pinnedParams[effectId]) {
        const { [effectId]: _drop, ...rest } = this.pinnedParams;
        this.pinnedParams = rest;
      }
    };
  };
  pinnedView = (effectId: number | undefined): { named: NamedParam[]; enums: EnumParam[] } => {
    if (effectId != null && this.selected?.effectId === effectId) return { named: this.params, enums: this.enums };
    return (effectId != null && this.pinnedParams[effectId]) || { named: [], enums: [] };
  };
  #scheduleHydratePinned = () => {
    if (this.#hydratePinnedTimer) clearTimeout(this.#hydratePinnedTimer);
    this.#hydratePinnedTimer = setTimeout(() => void this.#hydratePinned(), 250);
  };
  invalidatePinned = () => {
    if (Object.keys(this.pinnedParams).length) this.pinnedParams = {};
    if (this.#pinnedRefs.size) this.#scheduleHydratePinned();
  };
  onGridLoaded = () => {
    this.fetchMeters();
    this.invalidatePinned();
    // A preset change can move the cross-referenced blocks' values, so refetch them — a bare clear
    // would blank a cross control (the metronome) until the page was reopened. Reuses the open layout.
    this.crossParams = {};
    const c = this.selected;
    if (c && this.blockLayout) void this.#hydrateCrossParams(c.effectId ?? null, this.blockLayout);
  };
  /** Resolve a cross-block control's param by its owner effectId + editor symbol. Pid is NEVER used to
   *  join across families — the same pid exists in several (GLOBAL pid 119 is METLEVEL1, CONTROLLERS
   *  pid 119 is LFO1BETA). */
  crossParamFor = (effectId: number, paramName: string | null | undefined): NamedParam | EnumParam | undefined => {
    if (!paramName) return undefined;
    const cp = this.crossParams[effectId];
    if (!cp) return undefined;
    return cp.named.find((p) => p.paramName === paramName) ?? cp.enums.find((e) => e.paramName === paramName);
  };
  /** Fetch the params of every block this layout's controls cross-reference (deduped, once each, and
   *  never the open block itself). `observe:false` keeps the device-edit poll target on the open block.
   *  Best-effort: a failed cross read leaves its controls display-only rather than failing the open. */
  #hydrateCrossParams = async (ownerEid: number | null, layout: DeviceLayout | null): Promise<void> => {
    if (this.#host.legacyAm4 || !layout) return;
    const ids = new Set<number>();
    for (const page of layout.pages ?? [])
      for (const row of page.rows ?? [])
        for (const ctl of row.controls ?? []) {
          const eid = ctl.crossBlock?.effectId;
          if (typeof eid === 'number' && eid !== ownerEid) ids.add(eid);
        }
    await Promise.all([...ids].map(async (eid) => {
      if (this.crossParams[eid] || this.#crossLoading.has(eid)) return;
      this.#crossLoading.add(eid);
      try {
        const r = await forgefx.blockParams(eid, { observe: false });
        this.crossParams = {
          ...this.crossParams,
          [eid]: {
            named: (r.named ?? []).map((p) => ({ ...p, effectId: eid })),
            enums: (r.enums ?? []).map((e) => ({ ...e, effectId: eid }))
          }
        };
        this.#seedMetronomeFromCross();
      } catch { /* cross params are best-effort */ }
      finally { this.#crossLoading.delete(eid); }
    }));
  };
  #hydratePinned = async () => {
    this.#hydratePinnedTimer = null;
    if (!this.#pinnedRefs.size || this.#host.slowLink || this.#host.status !== 'ready') return;
    const placed = new Set([...this.#host.layout.cells, ...this.#host.layout.shunts].map((c) => c.effectId));
    // A virtual effect (Setup, Controllers, …) is in every preset without being on the grid.
    const virtualIds = this.#host.virtualEffectIds;
    for (const eid of this.#pinnedRefs.keys()) {
      if (eid === this.selected?.effectId) continue;
      if ((!placed.has(eid) && !virtualIds.has(eid)) || this.pinnedParams[eid]) continue;
      try {
        const r = this.#host.legacyAm4 ? await forgefx.am4BlockParams(eid) : await forgefx.blockParams(eid);
        this.pinnedParams = {
          ...this.pinnedParams,
          [eid]: { named: r.named.filter((p) => !['type', 'bypass'].includes(p.name.toLowerCase())), enums: r.enums ?? [] }
        };
      } catch { /* best-effort */ }
    }
  };
  #cellFor = (effectId: number): Cell | undefined =>
    [...this.#host.layout.cells, ...this.#host.layout.shunts].find((c) => c.effectId === effectId);
  /** A param whose owner effect is one of the preset's grid blocks (or untagged, i.e. the open block)
   *  is preset content. A cross param owned by a block NOT in the grid is a device-global setting — the
   *  metronome lives on GLOBAL (effectId 1) — so editing it must not mark the preset dirty or enter the
   *  preset's undo stack. */
  #isPresetParam = (p: { effectId?: number }): boolean =>
    p.effectId == null || this.#cellFor(p.effectId) != null;
  /** Report a user edit for macro recording. Device-global settings (no grid cell) are left out. */
  #reportEdit = (eid: number, p: NamedParam | EnumParam, value: number) => {
    const block = this.#cellFor(eid)?.display;
    if (block == null || p.id == null) return;
    const options = 'options' in p ? p.options : null;
    const display = options ? options.find((o) => o.value === value)?.label ?? String(value) : fmtControlValue({ ...p, norm: value });
    this.#host.onParamEdit({ eid, paramId: p.id, continuous: !options, value, block, param: p.name, display });
  };
  setPinnedParam = (effectId: number, p: NamedParam, v: number) => {
    if (this.selected?.effectId === effectId) { this.setParam(p, v); return; }
    if (p.id == null) return;
    const from = p.norm ?? 0;
    p.norm = v;
    this.#reportEdit(effectId, p, v);
    this.pinnedParams = { ...this.pinnedParams };
    const cell = this.#cellFor(effectId);
    // Judge by the bound effect: a pinned Setup/Controllers control is a device setting, not preset content.
    if (this.#isPresetParam({ effectId })) history.recordGesture({ kind: 'param', eid: effectId, paramId: p.id, continuous: true, from, to: v, block: cell?.display ?? p.name, param: p.name, min: p.min, max: p.max, unit: p.unit, log: p.log });
    if (isMetronomeLevel(effectId, p.paramName))
      metronome.applyLevel(p.min != null && p.max != null ? p.min + v * (p.max - p.min) : metronome.level);
    if (isTempoKnob(effectId, p.paramName) && p.min != null && p.max != null)
      this.#host.applyTempo(Math.round(paramValue({ norm: v, min: p.min, max: p.max, unit: p.unit, log: p.log })));
    const pinnedKey = `${effectId}:${p.id}`;
    clearTimeout(this.#sendTimers[pinnedKey]);
    this.#sendTimers[pinnedKey] = setTimeout(() => forgefx.setParam(effectId, p.id as number, v, true).catch(() => {}), 60);
  };
  setPinnedEnum = (effectId: number, e: EnumParam, value: number) => {
    if (this.selected?.effectId === effectId) { this.setEnum(e, value); return; }
    const from = e.value;
    e.value = value;
    this.#reportEdit(effectId, e, value);
    this.pinnedParams = { ...this.pinnedParams };
    const cell = this.#cellFor(effectId);
    if (from !== value && this.#isPresetParam({ effectId })) history.record({ kind: 'param', eid: effectId, paramId: e.id, continuous: false, from, to: value, block: cell?.display ?? e.name, param: e.name, fromLabel: e.options.find((o) => o.value === from)?.label, toLabel: e.options.find((o) => o.value === value)?.label });
    if (isMetronomeSwitch(effectId, e.paramName)) metronome.applySwitch(value > 0);
    forgefx.setParam(effectId, e.id, value, false).catch(() => {});
  };

  selectCellOnDevice = (row: number, col: number) => {
    if (!this.#host.hasCursorSelect) return;
    forgefx.selectCell(row + 1, col + 1).catch(() => {});
  };
  openCell = async (c: Cell) => {
    this.virtual = null;
    this.selectCellOnDevice(c.row, c.col);
    if (c.kind === 'shunt') {
      this.selKey = `${c.row},${c.col}`;
      this.editorOpen = false;
      return;
    }
    this.selKey = `${c.row},${c.col}`;
    this.editorOpen = true;
    this.editingTabs = false;
    this.activePage = '__ideal';
    if (!c.pack && !this.#host.paramsWithoutPack) {
      this.sheetState = 'nopack';
      this.#paramsEid = null;
      this.params = [];
      this.enums = [];
      return;
    }
    await this.reloadParams();
  };
  closeEditor = () => { this.editorOpen = false; };
  openVirtual = async (eid: number, slug: string, name: string) => {
    this.virtual = { eid, slug, name };
    this.selKey = null;
    this.editorOpen = false;
    this.editingTabs = false;
    this.activePage = '';
    await this.reloadParams();
  };
  reloadParams = async () => {
    const c = this.selected;
    if (!c || (!c.pack && !this.#host.paramsWithoutPack)) return;
    if (this.#paramsEid !== c.effectId) {
      this.#paramsEid = null;
      this.sheetState = 'loading';
    }
    try {
      const [r] = await Promise.all([
        this.#host.legacyAm4 ? forgefx.am4BlockParams(c.effectId) : forgefx.blockParams(c.effectId),
        this.loadMonitorParams()
      ]);
      this.params = r.named.filter((p) => !['type', 'bypass'].includes(p.name.toLowerCase()));
      this.enums = r.enums ?? [];
      this.blockType = r.type ?? null;
      this.blockSlug = r.slug ?? null;
      if (this.blockSlug !== 'looper') this.#host.clearLooperWave();
      this.blockLayout = r.layout ?? null;
      // Hydrate any cross-referenced blocks' params (the Controllers page's global metronome lives on
      // effectId 1). Not awaited by callers: the canvas binds each control as its param arrives.
      void this.#hydrateCrossParams(c.effectId ?? null, r.layout ?? null);
      if (c.effectId != null) {
        const fallback = this.params[0];
        const m = this.meters[c.effectId] ?? { defaultId: fallback?.id ?? -1, defaultName: fallback?.name ?? '', typeName: '', vals: {} as Record<number, MeterVal> };
        if (r.type?.name) m.typeName = r.type.name;
        for (const p of this.params)
          if (p.id != null && (p.id === m.defaultId || this.swipeFor(this.slugOf(c)).some((x) => x.id === p.id)))
            m.vals[p.id] = { norm: p.norm ?? 0, value: p.value ?? 0, unit: p.unit, min: p.min, max: p.max, log: p.log };
        this.meters = { ...this.meters, [c.effectId]: { ...m } };
      }
      this.#paramsEid = c.effectId ?? null;
      this.sheetState = 'ready';
      this.openBlockRev++;
    } catch (e) {
      this.#paramsEid = null;
      this.sheetState = 'error';
      if (e instanceof ForgeError) console.warn(e.message);
    }
  };

  setParam = (p: NamedParam, v: number) => {
    const from = p.norm ?? 0;
    p.norm = v;
    const c = this.selected;
    if (!c || (!c.pack && !this.#host.paramsWithoutPack)) return;
    // A cross-block param carries its owner effectId — write THERE, never to the open block (its pid
    // would address a different parameter: GLOBAL pid 119 is METLEVEL1, CONTROLLERS pid 119 is LFO1BETA).
    const eid = p.effectId ?? c.effectId;
    if (p.id != null && eid != null && eid === c.effectId) {
      const m = this.meters[eid];
      if (m && m.vals[p.id]) {
        m.vals[p.id] = { ...m.vals[p.id], norm: v, value: paramValue({ norm: v, min: p.min, max: p.max, unit: p.unit, log: p.log }) };
        this.meters = { ...this.meters, [eid]: { ...m } };
      }
    }
    if (p.id == null || eid == null) return;
    this.#reportEdit(eid, p, v);
    if (this.#isPresetParam(p)) history.recordGesture({ kind: 'param', eid, paramId: p.id, continuous: true, from, to: v, block: c.display, param: p.name, min: p.min, max: p.max, unit: p.unit, log: p.log });
    const pid = p.id as number;
    if (isMetronomeLevel(eid, p.paramName))
      metronome.applyLevel(p.min != null && p.max != null ? p.min + v * (p.max - p.min) : metronome.level);
    // The Tempo knob IS the device tempo: tell its owner, so the top-bar Tempo widget and the
    // metronome follow a change made here (a param write raises no `tempo` event).
    if (isTempoKnob(eid, p.paramName) && p.min != null && p.max != null)
      this.#host.applyTempo(Math.round(paramValue({ norm: v, min: p.min, max: p.max, unit: p.unit, log: p.log })));
    const key = `${eid}:${pid}`;
    clearTimeout(this.#sendTimers[key]);
    this.#sendTimers[key] = setTimeout(() => (this.#host.legacyAm4 ? forgefx.am4SetParamNorm(eid, pid, v) : forgefx.setParam(eid, pid, v, true)).then(() => this.#confirmed(eid)).catch(() => {}), 60);
  };
  setEnum = (e: EnumParam, value: number) => {
    const from = e.value;
    e.value = value;
    const c = this.selected;
    if (!c || (!c.pack && !this.#host.paramsWithoutPack)) return;
    const eid = e.effectId ?? c.effectId;
    if (eid == null) return;
    this.#reportEdit(eid, e, value);
    if (from !== value && this.#isPresetParam(e)) history.record({ kind: 'param', eid, paramId: e.id, continuous: false, from, to: value, block: c.display, param: e.name, fromLabel: e.options.find((o) => o.value === from)?.label, toLabel: e.options.find((o) => o.value === value)?.label });
    if (isMetronomeSwitch(eid, e.paramName)) metronome.applySwitch(value > 0);
    (this.#host.legacyAm4 ? forgefx.am4SetParamValue(eid, e.id, value) : forgefx.setParam(eid, e.id, value, false)).then(() => {
      this.#confirmed(eid);
      // Picking a speaker makes the device rewrite the LF/HF resonance knobs: show them now rather than
      // on the next device-edit poll, seconds later.
      if (e.paramName === 'DISTORT_SPKRMODEL' && this.selected?.effectId === eid) return this.reloadParams();
    }).catch(() => {});
  };
  toggleBypass = async (cell?: Cell) => {
    const c = cell ?? this.selected;
    if (!c?.pack) return;
    const next = !(c.bypassed ?? false);
    c.bypassed = next;
    try {
      await forgefx.setBypass(c.effectId, next);
      history.record({ kind: 'bypass', eid: c.effectId, block: c.display, from: !next, to: next });
      this.#host.showToast(next ? 'Bypassed' : 'Engaged', next ? '#d6543f' : '#5fc46b');
    } catch { c.bypassed = !next; }
  };
  setChannel = async (ch: string) => {
    const c = this.selected;
    if (!c?.pack || c.channel === ch) return;
    const prev = c.channel;
    c.channel = ch;
    try {
      await forgefx.setChannel(c.effectId, ch);
      if (prev) history.record({ kind: 'channel', eid: c.effectId, block: c.display, from: prev, to: ch });
      this.#host.scheduleBlockStateReload();
    } catch { c.channel = prev; }
  };
  retype = async (value: number) => {
    const c = this.selected;
    if (!c?.pack) return;
    const from = this.blockType;
    try {
      await forgefx.setType(c.effectId, value);
      await this.reloadParams();
      if (from && from.value !== value) history.record({ kind: 'retype', eid: c.effectId, block: c.display, from: from.value, to: value, fromName: from.name, toName: this.blockType?.name ?? String(value) });
      await this.#host.loadGrid();
      this.#host.showToast('Type changed', '#35c9d6');
    } catch (e) {
      this.#host.showToast('Type change rejected by device', '#d6543f');
      if (e instanceof ForgeError) console.warn(e.message);
    }
  };
  applyBlockLibrarySource = async (block: DecodedBlockFile): Promise<boolean> => {
    const c = this.selected;
    if (!c?.pack || block.slug.toLowerCase() !== c.pack.toLowerCase()) return false;
    try {
      await forgefx.applyBlockLibrarySource(c.effectId, block);
      history.checkpoint(`${block.name} applied to ${c.display}`, false);
      await this.reloadParams();
      await this.#host.loadGrid();
      this.#host.showToast(`${block.name} applied`, '#5fc46b');
      return true;
    } catch (e) {
      const message = e instanceof ForgeError ? e.message.replace(/^POST \/preset\/blocks\/\d+\/apply → \d+:?\s*/, '') : 'Block apply rejected by device';
      this.#host.showToast(message || 'Block apply rejected by device', '#d6543f');
      if (e instanceof ForgeError) console.warn(e.message);
      return false;
    }
  };
  cabState = (eid: number) => forgefx.cabState(eid);
  applyCab = async (writes: { paramId: number; value: number }[]) => {
    const c = this.selected;
    if (!c?.pack) return;
    for (const w of writes) await forgefx.setParam(c.effectId, w.paramId, w.value, false).catch(() => {});
    history.checkpoint(`${c.display} cab changed`, false);
    await this.reloadParams();
  };

  /** The device tempo changed on another surface (top-bar widget, metronome, tap tempo, a device
   *  push): move the Controllers Tempo knob to match wherever it is loaded. A knob already showing
   *  that BPM is left alone, so the echo of a drag on the knob itself never nudges it. */
  mirrorTempo = (bpm: number) => {
    const eid = METRONOME_DEVICE.tempoEid;
    const knob =
      (this.selected?.effectId === eid ? this.params.find((p) => isTempoKnob(eid, p.paramName)) : undefined) ??
      this.crossParams[eid]?.named.find((p) => isTempoKnob(eid, p.paramName)) ??
      this.pinnedParams[eid]?.named.find((p) => isTempoKnob(eid, p.paramName));
    if (!knob || knob.id == null || knob.min == null || knob.max == null) return;
    if (Math.round(paramValue({ norm: knob.norm ?? 0, min: knob.min, max: knob.max, unit: knob.unit, log: knob.log })) === bpm) return;
    this.applyParamEcho(eid, knob.id, normFromValue(bpm, knob));
  };

  applyParamEcho = (effectId: number, paramId: number, norm: number) => {
    if (this.selected?.effectId === effectId) {
      const p = this.params.find((x) => x.id === paramId);
      if (p && p.norm !== norm) { p.norm = norm; this.params = [...this.params]; this.openBlockRev++; }
    } else {
      // A cross-referenced block (e.g. GLOBAL) echoed back — refresh its hydrated param in place.
      const cp = this.crossParams[effectId];
      if (cp) {
        const p = cp.named.find((x) => x.id === paramId);
        if (p && p.norm !== norm) { p.norm = norm; this.crossParams = { ...this.crossParams }; }
      }
      // …and any pinned copy of it, so a pinned control follows the same change.
      const pp = this.pinnedParams[effectId];
      if (pp) {
        const p = pp.named.find((x) => x.id === paramId);
        if (p && p.norm !== norm) { p.norm = norm; this.pinnedParams = { ...this.pinnedParams }; }
      }
    }
    const m = this.meters[effectId];
    if (m) {
      const prev = m.vals[paramId];
      const value = prev ? paramValue({ norm, min: prev.min, max: prev.max, unit: prev.unit, log: prev.log }) : 0;
      m.vals = { ...m.vals, [paramId]: { ...(prev ?? { value: 0 }), norm, value } };
      this.meters = { ...this.meters, [effectId]: { ...m } };
    }
  };
  /** The discrete counterpart of `applyParamEcho`: a dropdown or switch the device now holds at `value`. */
  applyEnumEcho = (effectId: number, paramId: number, value: number) => {
    const set = (enums: EnumParam[] | undefined): boolean => {
      const e = enums?.find((x) => x.id === paramId);
      if (!e || e.value === value) return false;
      e.value = value;
      return true;
    };
    if (this.selected?.effectId === effectId && set(this.enums)) { this.enums = [...this.enums]; this.openBlockRev++; }
    if (set(this.crossParams[effectId]?.enums)) this.crossParams = { ...this.crossParams };
    if (set(this.pinnedParams[effectId]?.enums)) this.pinnedParams = { ...this.pinnedParams };
  };
  applyRemoteConfig = (id: 'swipe' | 'layouts', data: object) => {
    const key = id === 'swipe' ? 'axis.swipe.v1' : 'axis.layouts.v1';
    if (id === 'swipe') this.swipeControls = data as Record<string, SwipeCtrl[]>;
    else this.customLayouts = data as Record<string, TabDef[]>;
    try { localStorage.setItem(key, JSON.stringify(data)); } catch { /* */ }
  };
}
