import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Cell, Layout } from '$lib/device/grid';
import type { DeviceLayout, EnumParam, NamedParam } from '$lib/api/types';
import type { ParamEditingHost } from './paramEditing.svelte';

const setParamReq = vi.fn(async (..._args: unknown[]) => ({}));
const setBypass = vi.fn(async (..._args: unknown[]) => ({}));
const setChannel = vi.fn(async (..._args: unknown[]) => ({}));
type ParamsResult = { named: NamedParam[]; enums: EnumParam[]; type: { value: number; name: string } | null; slug: string | null; layout: DeviceLayout | null };
const emptyParams = (): ParamsResult => ({ named: [], enums: [], type: null, slug: null, layout: null });
const blockParams = vi.fn(async (..._args: unknown[]): Promise<ParamsResult> => emptyParams());
const monitors = vi.fn(async () => ({}));
vi.mock('$lib/api/forgefx', () => ({
  ForgeError: class ForgeError extends Error {},
  setRequestFailureReporter: vi.fn(),
  forgefx: {
    setParam: (...args: unknown[]) => setParamReq(...args),
    am4SetParamNorm: (...args: unknown[]) => setParamReq(...args),
    am4SetParamValue: (...args: unknown[]) => setParamReq(...args),
    setBypass: (...args: unknown[]) => setBypass(...args),
    setChannel: (...args: unknown[]) => setChannel(...args),
    blockParams: (...args: unknown[]) => blockParams(...args),
    am4BlockParams: (...args: unknown[]) => blockParams(...args),
    monitors: () => monitors(),
    selectCell: vi.fn(async () => ({})),
    meters: vi.fn(async () => []),
    looperControl: vi.fn(async () => ({})),
    setType: vi.fn(async () => ({})),
    applyBlockLibrarySource: vi.fn(async () => ({})),
    cabState: vi.fn(async () => ({}))
  }
}));

const record = vi.fn();
const recordGesture = vi.fn();
const checkpoint = vi.fn();
vi.mock('./history.svelte', () => ({ history: { record, recordGesture, checkpoint } }));
vi.mock('./layouts', () => ({
  loadLayouts: () => ({}),
  loadSwipe: () => ({}),
  saveLayouts: vi.fn(),
  saveSwipe: vi.fn(),
  newTabId: () => 'tab-1',
  resolveTabs: () => []
}));
vi.mock('$lib/graphs/eq', () => ({ geqBandsFromLayout: () => [] }));

const { ParamEditingStore } = await import('./paramEditing.svelte');
const { metronome } = await import('./metronome.svelte');

const cell = (): Cell => ({ row: 0, col: 1, kind: 'block', effectId: 7, display: 'Amp 1', pack: 'Amp', color: '#fff', fromRows: [], bypassed: false, channel: 'A' });
const emptyLayout = (): Layout => ({ cells: [], shunts: [], rows: 4, cols: 12, name: '', model: '', crcValid: true });
type FakeHost = ParamEditingHost & { layout: Layout; status: 'loading' | 'ready' | 'offline' };
function makeHost(): FakeHost {
  return {
    layout: emptyLayout(),
    status: 'ready',
    legacyAm4: false,
    paramsWithoutPack: false,
    hasCursorSelect: true,
    hasBlockMeters: true,
    slowLink: false,
    loadGrid: vi.fn(async () => {}),
    scheduleBlockStateReload: vi.fn(),
    showToast: vi.fn(),
    clearLooperWave: vi.fn(),
    applyTempo: vi.fn(),
    virtualEffectIds: new Set([1, 2, 3, 199]),
    onParamEdit: vi.fn()
  };
}
let host: FakeHost;
const fresh = () => {
  host = makeHost();
  const c = cell();
  host.layout = { ...emptyLayout(), cells: [c] };
  const store = new ParamEditingStore(host);
  store.selKey = '0,1';
  return { store, c };
};

beforeEach(() => {
  vi.clearAllMocks();
  setParamReq.mockResolvedValue({});
  setBypass.mockResolvedValue({});
  setChannel.mockResolvedValue({});
  blockParams.mockResolvedValue(emptyParams());
  monitors.mockResolvedValue({});
  metronome.applySwitch(false);
  metronome.applyLevel(-18);
});
afterEach(() => vi.useRealTimers());

describe('optimistic block writes', () => {
  it('flips bypass before confirmation and records the confirmed edit', async () => {
    let release!: () => void;
    setBypass.mockReturnValue(new Promise<{}>((resolve) => { release = () => resolve({}); }));
    const { store, c } = fresh();
    const pending = store.toggleBypass();
    expect(c.bypassed).toBe(true);
    expect(record).not.toHaveBeenCalled();
    release();
    await pending;
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ kind: 'bypass', eid: 7, from: false, to: true }));
  });

  it('restores bypass when the device rejects the edit', async () => {
    setBypass.mockRejectedValue(new Error('rejected'));
    const { store, c } = fresh();
    await store.toggleBypass();
    expect(c.bypassed).toBe(false);
    expect(record).not.toHaveBeenCalled();
  });

  it('updates channel optimistically and schedules a confirmed state reload', async () => {
    let release!: () => void;
    setChannel.mockReturnValue(new Promise<{}>((resolve) => { release = () => resolve({}); }));
    const { store, c } = fresh();
    const pending = store.setChannel('B');
    expect(c.channel).toBe('B');
    release();
    await pending;
    expect(host.scheduleBlockStateReload).toHaveBeenCalledOnce();
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ kind: 'channel', from: 'A', to: 'B' }));
  });

  it('restores channel when the device rejects the edit', async () => {
    setChannel.mockRejectedValue(new Error('rejected'));
    const { store, c } = fresh();
    await store.setChannel('B');
    expect(c.channel).toBe('A');
    expect(host.scheduleBlockStateReload).not.toHaveBeenCalled();
  });
});

describe('parameter writes', () => {
  it('coalesces continuous writes and sends only the last value', async () => {
    vi.useFakeTimers();
    const { store } = fresh();
    const p = { id: 3, name: 'Gain', norm: 0.2 } as NamedParam;
    store.setParam(p, 0.4);
    store.setParam(p, 0.7);
    expect(p.norm).toBe(0.7);
    expect(setParamReq).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60);
    expect(setParamReq).toHaveBeenCalledTimes(1);
    expect(setParamReq).toHaveBeenCalledWith(7, 3, 0.7, true);
    expect(recordGesture).toHaveBeenLastCalledWith(expect.objectContaining({ from: 0.4, to: 0.7 }));
  });

  it('reports a Controllers Tempo knob move as the new device tempo', () => {
    const { store } = fresh();
    const tempo = { id: 32, effectId: 2, name: 'Tempo', paramName: 'CONTROLLERS_TEMPO', norm: 0.2, min: 24, max: 250 } as NamedParam;
    store.setParam(tempo, 0.5);
    expect(host.applyTempo).toHaveBeenCalledWith(137); // 24 + 0.5 × 226

    const gain = { id: 32, name: 'Gain', paramName: 'AMP_GAIN', norm: 0.2, min: 0, max: 10 } as NamedParam;
    store.setParam(gain, 0.5); // same pid on another block: not the tempo
    expect(host.applyTempo).toHaveBeenCalledTimes(1);
  });

  it('moves a loaded Controllers Tempo knob when the tempo changes elsewhere', () => {
    const { store } = fresh();
    const tempo = { id: 32, effectId: 2, name: 'Tempo', paramName: 'CONTROLLERS_TEMPO', value: 120, norm: 0.5, min: 24, max: 250 } as NamedParam;
    store.crossParams = { 2: { named: [tempo], enums: [] } } as unknown as typeof store.crossParams;

    store.mirrorTempo(137); // 24 + 0.5 × 226 = 137: already showing it, left alone
    expect((store.crossParamFor(2, 'CONTROLLERS_TEMPO') as NamedParam).norm).toBe(0.5);

    store.mirrorTempo(250);
    expect((store.crossParamFor(2, 'CONTROLLERS_TEMPO') as NamedParam).norm).toBe(1);
  });

  it('moves the Tempo knob of an open Controllers block', () => {
    const { store, c } = fresh();
    c.effectId = 2;
    store.params = [{ id: 32, name: 'Tempo', paramName: 'CONTROLLERS_TEMPO', value: 120, norm: 0, min: 24, max: 250 } as NamedParam];
    store.mirrorTempo(137);
    expect(store.params[0].norm).toBeCloseTo(0.5, 6);
  });

  it('preserves the existing optimistic value when a continuous write fails', async () => {
    vi.useFakeTimers();
    setParamReq.mockRejectedValue(new Error('rejected'));
    const { store } = fresh();
    const p = { id: 3, name: 'Gain', norm: 0.2 } as NamedParam;
    store.setParam(p, 0.8);
    await vi.advanceTimersByTimeAsync(60);
    expect(p.norm).toBe(0.8);
  });

  it('keeps the existing optimistic enum behavior on rejection', async () => {
    setParamReq.mockRejectedValue(new Error('rejected'));
    const { store } = fresh();
    const e = { id: 4, name: 'Mode', value: 0, options: [{ value: 0, label: 'A' }, { value: 1, label: 'B' }] } as EnumParam;
    store.setEnum(e, 1);
    await Promise.resolve();
    expect(e.value).toBe(1);
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ kind: 'param', from: 0, to: 1 }));
  });
});

describe('selection and refresh', () => {
  it('loads a newly opened block without exposing type and bypass pseudo-params', async () => {
    blockParams.mockResolvedValue({
      named: [{ id: 1, name: 'Type', value: 0 }, { id: 2, name: 'Gain', norm: 0.5, value: 5 }],
      enums: [],
      type: { value: 2, name: 'Deluxe' },
      slug: 'amp',
      layout: null
    });
    const { store, c } = fresh();
    await store.openCell(c);
    expect(store.sheetState).toBe('ready');
    expect(store.params.map((p) => p.name)).toEqual(['Gain']);
    expect(store.blockType?.name).toBe('Deluxe');
  });

  it('marks the surface errored and allows a later retry', async () => {
    const { store } = fresh();
    blockParams.mockRejectedValueOnce(new Error('offline'));
    await store.reloadParams();
    expect(store.sheetState).toBe('error');
    await store.reloadParams();
    expect(store.sheetState).toBe('ready');
    expect(blockParams).toHaveBeenCalledTimes(2);
  });

  it('reassigns params when an SSE echo changes the selected block', () => {
    const { store } = fresh();
    store.params = [{ id: 3, name: 'Gain', norm: 0.2 } as NamedParam];
    const before = store.params;
    store.applyParamEcho(7, 3, 0.9);
    expect(store.params).not.toBe(before);
    expect(store.params[0].norm).toBe(0.9);
  });

  it('keeps externally writable editor height and virtual state reactive', () => {
    const { store } = fresh();
    store.editorH = 420;
    store.virtual = { eid: 1, slug: 'global', name: 'Setup' };
    expect(store.editorH).toBe(420);
    expect(store.selected?.effectId).toBe(1);
    store.virtual = null;
    expect(store.selected?.effectId).toBe(7);
  });
});

describe('cross-block params', () => {
  const crossLayout = (): DeviceLayout => ({
    family: 'CONTROLLERS',
    pages: [
      {
        name: 'Tempo/Pitch',
        rows: [
          {
            section: 'parameters',
            controls: [
              { label: 'Metronome', paramName: 'GLOBAL_METRONOME', paramId: 14878, widget: 'toggle', rawWidget: 'toggle', crossBlock: { effect: 'ID_GLOBAL', family: 'GLOBAL', paramName: 'GLOBAL_METRONOME', paramId: 14878, effectId: 1 } },
              { label: 'Output 1', paramName: 'GLOBAL_METLEVEL1', paramId: 119, widget: 'knob', rawWidget: 'knob', crossBlock: { effect: 'ID_GLOBAL', family: 'GLOBAL', paramName: 'GLOBAL_METLEVEL1', paramId: 119, effectId: 1 } }
            ]
          }
        ]
      }
    ]
  });

  it('hydrates a cross-referenced block from the layout and resolves by paramName (not pid)', async () => {
    blockParams.mockImplementation(async (eid: unknown) => {
      if (eid === 7) return { named: [], enums: [], type: null, slug: 'controllers', layout: crossLayout() };
      if (eid === 1) {
        return {
          named: [{ id: 119, name: 'Output 1', paramName: 'GLOBAL_METLEVEL1', value: 0, norm: 0.5 }],
          enums: [{ id: 14878, name: 'Metronome', paramName: 'GLOBAL_METRONOME', value: 0, options: [{ value: 0, label: 'Off' }, { value: 1, label: 'On' }] }],
          type: null,
          slug: 'global',
          layout: null
        };
      }
      return emptyParams();
    });
    const { store } = fresh();
    await store.reloadParams();
    await vi.waitFor(() => expect(store.crossParamFor(1, 'GLOBAL_METRONOME')).toBeTruthy());
    // The cross fetch must observe:false so the device-edit poll target stays on the open block.
    expect(blockParams).toHaveBeenCalledWith(1, { observe: false });
    const met = store.crossParamFor(1, 'GLOBAL_METRONOME') as EnumParam;
    expect(met.id).toBe(14878);
    expect(met.effectId).toBe(1);
  });

  it('routes a cross param write to its owner effectId, not the open block', async () => {
    blockParams.mockImplementation(async (eid: unknown) => {
      if (eid === 7) return { named: [], enums: [], type: null, slug: 'controllers', layout: crossLayout() };
      if (eid === 1) {
        return {
          named: [{ id: 119, name: 'Output 1', paramName: 'GLOBAL_METLEVEL1', value: 0, norm: 0.5 }],
          enums: [{ id: 14878, name: 'Metronome', paramName: 'GLOBAL_METRONOME', value: 0, options: [{ value: 0, label: 'Off' }, { value: 1, label: 'On' }] }],
          type: null,
          slug: 'global',
          layout: null
        };
      }
      return emptyParams();
    });
    const { store } = fresh();
    await store.reloadParams();
    await vi.waitFor(() => expect(store.crossParamFor(1, 'GLOBAL_METRONOME')).toBeTruthy());
    const level = store.crossParamFor(1, 'GLOBAL_METLEVEL1') as NamedParam;
    const met = store.crossParamFor(1, 'GLOBAL_METRONOME') as EnumParam;
    vi.useFakeTimers();
    store.setParam(level, 0.8);
    await vi.advanceTimersByTimeAsync(60);
    expect(setParamReq).toHaveBeenCalledWith(1, 119, 0.8, true);
    store.setEnum(met, 1);
    await Promise.resolve();
    expect(setParamReq).toHaveBeenCalledWith(1, 14878, 1, false);
  });

  it('keeps a device-global cross edit out of preset history (the metronome must not read as EDITED)', async () => {
    blockParams.mockImplementation(async (eid: unknown) => {
      if (eid === 7) return { named: [], enums: [], type: null, slug: 'controllers', layout: crossLayout() };
      if (eid === 1) {
        return {
          named: [{ id: 119, name: 'Output 1', paramName: 'GLOBAL_METLEVEL1', value: 0, norm: 0.5 }],
          enums: [{ id: 14878, name: 'Metronome', paramName: 'GLOBAL_METRONOME', value: 0, options: [{ value: 0, label: 'Off' }, { value: 1, label: 'On' }] }],
          type: null,
          slug: 'global',
          layout: null
        };
      }
      return emptyParams();
    });
    const { store } = fresh();
    await store.reloadParams();
    await vi.waitFor(() => expect(store.crossParamFor(1, 'GLOBAL_METRONOME')).toBeTruthy());
    const level = store.crossParamFor(1, 'GLOBAL_METLEVEL1') as NamedParam;
    const met = store.crossParamFor(1, 'GLOBAL_METRONOME') as EnumParam;
    vi.useFakeTimers();
    store.setParam(level, 0.8);
    await vi.advanceTimersByTimeAsync(60);
    store.setEnum(met, 1);
    await Promise.resolve();
    expect(setParamReq).toHaveBeenCalledWith(1, 119, 0.8, true);
    expect(setParamReq).toHaveBeenCalledWith(1, 14878, 1, false);
    // GLOBAL (effectId 1) is not a preset grid block, so neither write may dirty the preset.
    expect(recordGesture).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });

  const globalParams = (switchValue = 0, level = 0) => ({
    named: [{ id: 119, name: 'Output 1', paramName: 'GLOBAL_METLEVEL1', value: level, norm: 0.5, min: -40, max: 20 }],
    enums: [{ id: 14878, name: 'Metronome', paramName: 'GLOBAL_METRONOME', value: switchValue, options: [{ value: 0, label: 'Off' }, { value: 1, label: 'On' }] }],
    type: null as null,
    slug: 'global',
    layout: null
  });
  const controllersWith = () => ({ named: [], enums: [], type: null, slug: 'controllers', layout: crossLayout() });

  it('mirrors the Controllers switch into the store, and a store change back into the switch', async () => {
    blockParams.mockImplementation(async (eid: unknown) => (eid === 7 ? controllersWith() : eid === 1 ? globalParams(1) : emptyParams()));
    const { store } = fresh();
    await store.reloadParams();
    await vi.waitFor(() => expect(store.crossParamFor(1, 'GLOBAL_METRONOME')).toBeTruthy());
    // Device/Controllers switch is ON → the top-bar widget lights without the modal being touched.
    expect(metronome.running).toBe(true);
    // Stopping from the modal/widget flips the Controllers switch back off.
    metronome.stop();
    expect((store.crossParamFor(1, 'GLOBAL_METRONOME') as EnumParam).value).toBe(0);
    expect(metronome.running).toBe(false);
  });

  it('lights the store when the Controllers switch is toggled on, and dims it when off', async () => {
    blockParams.mockImplementation(async (eid: unknown) => (eid === 7 ? controllersWith() : eid === 1 ? globalParams(0) : emptyParams()));
    const { store } = fresh();
    await store.reloadParams();
    await vi.waitFor(() => expect(store.crossParamFor(1, 'GLOBAL_METRONOME')).toBeTruthy());
    expect(metronome.running).toBe(false);
    const met = store.crossParamFor(1, 'GLOBAL_METRONOME') as EnumParam;
    store.setEnum(met, 1);
    expect(metronome.running).toBe(true);
  });

  it('still records a cross edit whose owner block IS in the preset grid', async () => {
    const { store, c } = fresh();
    host.layout = { ...emptyLayout(), cells: [c, { ...c, row: 0, col: 2, effectId: 43, display: 'Output 2' }] };
    store.crossParams = { 43: { named: [{ id: 900, name: 'Level', paramName: 'OUTPUT2_LEVEL', norm: 0.1, effectId: 43 } as NamedParam], enums: [] } };
    vi.useFakeTimers();
    store.setParam(store.crossParams[43].named[0], 0.6);
    await vi.advanceTimersByTimeAsync(60);
    expect(recordGesture).toHaveBeenLastCalledWith(expect.objectContaining({ eid: 43, from: 0.1, to: 0.6 }));
    expect(setParamReq).toHaveBeenCalledWith(43, 900, 0.6, true);
  });

  it('refreshes hydrated cross params on a grid (preset) reload rather than blanking them', async () => {
    let globalReads = 0;
    blockParams.mockImplementation(async (eid: unknown) => {
      if (eid === 7) return { named: [], enums: [], type: null, slug: 'controllers', layout: crossLayout() };
      if (eid === 1) {
        globalReads++;
        return { named: [{ id: 119, name: 'Output 1', paramName: 'GLOBAL_METLEVEL1', value: 0, norm: 0.5 }], enums: [], type: null, slug: 'global', layout: null };
      }
      return emptyParams();
    });
    const { store } = fresh();
    await store.reloadParams();
    await vi.waitFor(() => expect(store.crossParamFor(1, 'GLOBAL_METLEVEL1')).toBeTruthy());
    expect(globalReads).toBe(1);
    store.onGridLoaded();
    await vi.waitFor(() => expect(store.crossParamFor(1, 'GLOBAL_METLEVEL1')).toBeTruthy());
    expect(globalReads).toBe(2);
  });
});

describe('pinned controls from virtual effects (Setup, Controllers)', () => {
  const globalParams = () => ({
    named: [{ id: 119, name: 'Output 1', paramName: 'GLOBAL_METLEVEL1', value: 0, norm: 0.5, min: -40, max: 20 } as NamedParam],
    enums: [{ id: 14878, name: 'Metronome', paramName: 'GLOBAL_METRONOME', value: 0, options: [{ value: 0, label: 'Off' }, { value: 1, label: 'On' }] } as EnumParam],
    type: null,
    slug: 'global',
    layout: null
  });

  it('hydrates a pinned virtual effect even though it is not on the grid', async () => {
    blockParams.mockImplementation(async (eid: unknown) => (eid === 1 ? globalParams() : emptyParams()));
    const { store } = fresh();
    vi.useFakeTimers();
    store.registerPinnedBlock(1);
    await vi.advanceTimersByTimeAsync(250);
    expect(blockParams).toHaveBeenCalledWith(1);
    expect(store.pinnedView(1).named.map((p) => p.paramName)).toEqual(['GLOBAL_METLEVEL1']);
  });

  it('still skips a pinned block that is neither on the grid nor a virtual effect', async () => {
    const { store } = fresh();
    vi.useFakeTimers();
    store.registerPinnedBlock(42);
    await vi.advanceTimersByTimeAsync(250);
    expect(blockParams).not.toHaveBeenCalledWith(42);
  });

  it('writes a pinned Setup control to the device without entering the preset undo stack', async () => {
    blockParams.mockImplementation(async (eid: unknown) => (eid === 1 ? globalParams() : emptyParams()));
    const { store } = fresh();
    vi.useFakeTimers();
    store.registerPinnedBlock(1);
    await vi.advanceTimersByTimeAsync(250);
    const level = store.pinnedView(1).named[0];
    store.setPinnedParam(1, level, 0.5);
    await vi.advanceTimersByTimeAsync(60);
    expect(setParamReq).toHaveBeenCalledWith(1, 119, 0.5, true);
    expect(recordGesture).not.toHaveBeenCalled();
    expect(metronome.level).toBe(-10);
    store.setPinnedEnum(1, store.pinnedView(1).enums[0], 1);
    expect(setParamReq).toHaveBeenCalledWith(1, 14878, 1, false);
    expect(record).not.toHaveBeenCalled();
    expect(metronome.running).toBe(true);
  });

  it('reports a pinned Tempo knob move to the tempo owner, and follows tempo changes made elsewhere', async () => {
    blockParams.mockImplementation(async (eid: unknown) =>
      eid === 2
        ? { named: [{ id: 32, name: 'Tempo', paramName: 'CONTROLLERS_TEMPO', value: 120, norm: 0, min: 24, max: 250 } as NamedParam], enums: [], type: null, slug: 'controllers', layout: null }
        : emptyParams()
    );
    const { store } = fresh();
    vi.useFakeTimers();
    store.registerPinnedBlock(2);
    await vi.advanceTimersByTimeAsync(250);
    const tempo = store.pinnedView(2).named[0];
    store.setPinnedParam(2, tempo, 1);
    expect(host.applyTempo).toHaveBeenCalledWith(250);
    store.mirrorTempo(24);
    expect(store.pinnedView(2).named[0].norm).toBe(0);
  });
});

describe('EditorStore facade writability', () => {
  it('writes editor height and virtual selection through the compatibility facade', async () => {
    const { editor } = await import('./editor.svelte');
    editor.editorH = 460;
    editor.virtual = { eid: 2, slug: 'controllers', name: 'Controllers' };
    expect(editor.editorH).toBe(460);
    expect(editor.virtual?.eid).toBe(2);
    editor.virtual = null;
  });
});

describe('openBlockRev', () => {
  const knob = (): NamedParam => ({ id: 3, name: 'LF Reso', value: 0, norm: 0.1, min: 0, max: 10 });

  it('moves only once the device has confirmed an edit, never when it is merely sent', async () => {
    vi.useFakeTimers();
    let release!: () => void;
    setParamReq.mockReturnValue(new Promise<{}>((resolve) => { release = () => resolve({}); }));
    const { store } = fresh();
    store.params = [knob()];
    const before = store.openBlockRev;
    store.setParam(store.params[0], 0.7);
    await vi.advanceTimersByTimeAsync(100);
    expect(setParamReq).toHaveBeenCalledTimes(1);
    expect(store.openBlockRev).toBe(before);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(store.openBlockRev).toBe(before + 1);
  });

  it('moves when a dropdown is confirmed, a value is echoed back, and the block is re-read', async () => {
    const { store } = fresh();
    store.params = [knob()];
    const before = store.openBlockRev;
    store.setEnum({ id: 130, name: 'Speaker Imp. Curve', value: 0, options: [] }, 40);
    await vi.waitFor(() => expect(store.openBlockRev).toBe(before + 1));
    store.applyParamEcho(7, 3, 0.9);
    expect(store.openBlockRev).toBe(before + 2);
    store.applyParamEcho(7, 3, 0.9);
    expect(store.openBlockRev).toBe(before + 2);
    await store.reloadParams();
    expect(store.openBlockRev).toBe(before + 3);
  });

  it('re-reads the knobs the device rewrites when a speaker is picked, and not for other dropdowns', async () => {
    const { store } = fresh();
    blockParams.mockResolvedValue({ ...emptyParams(), named: [{ ...knob(), norm: 0.6 }] });
    store.params = [knob()];
    store.setEnum({ id: 9, name: 'Bright', paramName: 'DISTORT_BRIGHT', value: 0, options: [] }, 1);
    await vi.waitFor(() => expect(store.openBlockRev).toBe(1));
    expect(blockParams).not.toHaveBeenCalled();
    store.setEnum({ id: 130, name: 'Speaker Imp. Curve', paramName: 'DISTORT_SPKRMODEL', value: 0, options: [] }, 40);
    await vi.waitFor(() => expect(store.params[0].norm).toBe(0.6));
  });
});

describe('edit reporting (macro recording)', () => {
  const knob = (): NamedParam => ({ id: 3, name: 'Drive', value: 1, norm: 0.1, min: 0, max: 10 });
  const sw = (): EnumParam => ({ id: 4, name: 'Type', value: 0, options: [{ value: 0, label: 'OFF' }, { value: 1, label: 'ON' }] });

  it('reports open-block and pinned edits with a readable value', () => {
    vi.useFakeTimers();
    const { store } = fresh();
    store.setParam(knob(), 0.5);
    store.setEnum(sw(), 1);
    store.selKey = null;
    store.setPinnedParam(7, knob(), 0.2);
    store.setPinnedEnum(7, sw(), 1);
    expect(vi.mocked(host.onParamEdit).mock.calls.map(([s]) => [s.eid, s.paramId, s.continuous, s.value, s.block, s.display])).toEqual([
      [7, 3, true, 0.5, 'Amp 1', '5.0'],
      [7, 4, false, 1, 'Amp 1', 'ON'],
      [7, 3, true, 0.2, 'Amp 1', '2.0'],
      [7, 4, false, 1, 'Amp 1', 'ON']
    ]);
  });

  it('leaves out device-global settings, which no preset owns', () => {
    vi.useFakeTimers();
    const { store } = fresh();
    store.setParam({ ...knob(), effectId: 1 }, 0.5);
    store.setPinnedEnum(1, sw(), 1);
    expect(host.onParamEdit).not.toHaveBeenCalled();
  });
});
