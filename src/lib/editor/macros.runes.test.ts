import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Cell, Layout } from '$lib/device/grid';
import type { Macro, MacroStep } from './macroSteps';
import type { MacrosHost } from './macros.svelte';

const setParam = vi.fn(async (..._a: unknown[]) => ({ ok: true }));
const blockParams = vi.fn(async (eid: number, _o?: unknown) => PARAMS[eid]);
const putDoc = vi.fn(async (..._a: unknown[]) => ({}));
vi.mock('$lib/api/forgefx', () => ({
  forgefx: { setParam: (...a: unknown[]) => setParam(...a), blockParams: (e: number, o: unknown) => blockParams(e, o), putDoc: (...a: unknown[]) => putDoc(...a) }
}));
vi.mock('$lib/platform/idb', () => ({ idb: { available: () => false } }));

const { MacroStore } = await import('./macros.svelte');
const { history } = await import('./history.svelte');

const AMP = 58, CAB = 62;
const PARAMS: Record<number, { named: object[]; enums: object[] }> = {
  [AMP]: { named: [{ id: 77, name: 'Out Compression', norm: 0.1, min: 0, max: 10 }], enums: [{ id: 111, name: 'Out Comp Type', value: 0, options: [{ value: 0, label: 'OUTPUT' }, { value: 1, label: 'FEEDBACK' }] }] },
  [CAB]: { named: [{ id: 35, name: 'Room Level', norm: 0, min: 0, max: 100, unit: '%' }], enums: [] }
};
const TYPE: MacroStep = { eid: AMP, paramId: 111, continuous: false, value: 1, block: 'Amp 1', param: 'Out Comp Type', display: 'FEEDBACK' };
const COMP: MacroStep = { eid: AMP, paramId: 77, continuous: true, value: 0.35, block: 'Amp 1', param: 'Out Compression', display: '3.5' };
const ROOM: MacroStep = { eid: CAB, paramId: 35, continuous: true, value: 0.12, block: 'Cab 1', param: 'Room Level', display: '12.0%' };

const cell = (effectId: number, display: string) => ({ row: 0, col: effectId, kind: 'block', effectId, display, pack: 'X', color: '', fromRows: [] }) as Cell;
const layout = (...cells: Cell[]): Layout => ({ cells, shunts: [], rows: 4, cols: 12, name: '', model: '', crcValid: true });
type FakeHost = { -readonly [K in keyof MacrosHost]: MacrosHost[K] };
let host: FakeHost;
let store: InstanceType<typeof MacroStore>;

function record(...steps: MacroStep[]): Macro {
  store.startRecording();
  steps.forEach(store.capture);
  store.stopRecording();
  store.draft!.name = 'My usual';
  store.saveDraft();
  return store.list.at(-1)!;
}

beforeEach(async () => {
  vi.clearAllMocks();
  setParam.mockResolvedValue({ ok: true });
  host = {
    layout: layout(cell(AMP, 'Amp 1'), cell(CAB, 'Cab 1')), status: 'ready', legacyAm4: false, model: 'FM3',
    echo: vi.fn(), reloadOpenBlock: vi.fn(async () => {}), showToast: vi.fn()
  };
  store = new MacroStore(host);
  history.key = '';
  await history.switchTo('FM3', 12);
  history.clear();
});

describe('recording', () => {
  it('ignores edits outside a recording and merges repeats inside one', () => {
    store.capture(COMP);
    store.startRecording();
    store.capture({ ...COMP, value: 0.2 });
    store.capture(COMP);
    expect(store.captured).toEqual([COMP]);
  });
  it('opens the review list on Stop and saves nothing until it is named', () => {
    store.startRecording();
    store.capture(COMP);
    store.stopRecording();
    store.saveDraft();
    expect(store.list).toEqual([]);
    store.draft!.name = '  My usual ';
    store.saveDraft();
    expect(store.list).toMatchObject([{ name: 'My usual', model: 'FM3', steps: [COMP] }]);
    expect(putDoc).toHaveBeenCalledWith('config', 'macros', [expect.objectContaining({ name: 'My usual' })]);
  });
  it('follows an undo of a captured control without capturing new ones', () => {
    store.startRecording();
    store.capture(COMP);
    store.amend(AMP, 77, 0.1, '1.0');
    store.amend(CAB, 35, 0.5, '50%');
    expect(store.captured).toEqual([{ ...COMP, value: 0.1, display: '1.0' }]);
  });
  it('recording again replaces the steps of the same macro', () => {
    const m = record(COMP);
    store.startRecording({ id: m.id, name: m.name });
    store.capture(ROOM);
    store.stopRecording();
    store.saveDraft();
    expect(store.list).toMatchObject([{ id: m.id, name: 'My usual', steps: [ROOM] }]);
  });
});

describe('availability', () => {
  it('refuses to run when any block is missing', async () => {
    const m = record(COMP, ROOM);
    host.layout = layout(cell(AMP, 'Amp 1'));
    expect(store.blockedReason(m)).toBe('Not in this preset: Cab 1');
    await store.run(m);
    expect(setParam).not.toHaveBeenCalled();
    expect(blockParams).not.toHaveBeenCalled();
  });
  it('blocks offline and hides macros of another model', () => {
    const m = record(COMP);
    host.status = 'offline';
    expect(store.blockedReason(m)).toBe('Device not connected');
    host.model = 'FM9';
    expect(store.list).toEqual([]);
  });
});

describe('running', () => {
  it('writes every step in order and logs ONE history entry that undoes them all', async () => {
    await store.run(record(TYPE, COMP, ROOM));
    expect(setParam.mock.calls).toEqual([[AMP, 111, 1, false], [AMP, 77, 0.35, true], [CAB, 35, 0.12, true]]);
    expect(history.entries.map((e) => e.label)).toEqual(['Macro “My usual” · 3 changes']);

    setParam.mockClear();
    await history.revertTo(0); // what clicking the row in the History list does
    expect(setParam.mock.calls).toEqual([[CAB, 35, 0, true], [AMP, 77, 0.1, true], [AMP, 111, 0, false]]);
    expect(history.canUndo).toBe(false);
  });
  it('writes nothing when a control is not on the block', async () => {
    await store.run(record(COMP, { ...ROOM, paramId: 999 }));
    expect(setParam).not.toHaveBeenCalled();
    expect(history.entries).toHaveLength(0);
  });
  it('a write that fails part-way leaves the applied part undoable', async () => {
    const m = record(COMP, ROOM);
    setParam.mockResolvedValueOnce({ ok: true }).mockRejectedValueOnce(new Error('timeout'));
    await store.run(m);
    expect(history.entries.map((e) => [e.label, e.ops.length])).toEqual([['Macro “My usual” · 1 of 2 changes', 1]]);
    expect(store.running).toBe(false);
  });
  it('stops, and logs nothing, when the preset is switched mid-run', async () => {
    const m = record(COMP, ROOM);
    setParam.mockImplementationOnce(async () => { await history.switchTo('FM3', 13); return { ok: true }; });
    await store.run(m);
    expect(setParam).toHaveBeenCalledTimes(1);
    expect(history.entries).toHaveLength(0);
  });
});
