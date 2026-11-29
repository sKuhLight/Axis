// The editor store's continuous param write: a device that rejects the request OR refuses it (`ok:false` on
// a grid device) must leave no optimistic value behind — the open block's knob and the pinned panel/wrapper
// control both restore `norm`, mirror the grid meter back and drop the undo gesture that never happened.
// Must stay a `.runes.test.ts`: the store's `$state` has to be real (client-compiled).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BlockParams, NamedParam } from './types';

const blockParams = vi.fn(async (_eid: number): Promise<BlockParams> => ({ block: 'Amp', page: 1, named: [], enums: [], type: null }));
const setParam = vi.fn(async (_eid: number, _pid: number, _value: number, _continuous: boolean) => ({ ok: true }));
vi.mock('./forgefx', () => ({
  forgefx: { blockParams, setParam },
  ForgeError: class ForgeError extends Error {},
  setRequestFailureReporter: () => {},
  isRemote: () => false,
  isDirect: () => false,
  CLIENT_ID: 'test'
}));
const recordGesture = vi.fn((_op: unknown): string | null => 'gesture-1');
const discard = vi.fn((_id: string) => {});
vi.mock('./history.svelte', () => ({
  history: { record: vi.fn(() => 'step-1'), discard, recordGesture, checkpoint: vi.fn(), bindHost: vi.fn(), switchTo: vi.fn(async () => {}), applying: false }
}));
vi.mock('./library.svelte', () => ({ library: {} }));
vi.mock('./cloud.svelte', () => ({ cloud: {} }));
vi.mock('./deviceDefs.svelte', () => ({ deviceDefs: {} }));
vi.mock('./diagnostics.svelte', () => ({ diagnostics: {} }));
vi.mock('./surfaceStore.svelte', () => ({ surfApplyRemote: vi.fn() }));

const { editor } = await import('./editor.svelte');
import type { Cell } from './grid';

const AMP = 100;
const DRIVE = 101;
const cell = (effectId: number, col: number): Cell => ({ row: 0, col, kind: 'block', effectId, display: `Block ${effectId}`, pack: 'Amp', color: '', fromRows: [] });
const param = (norm = 0.2): NamedParam => ({ id: 50, name: 'Gain', norm, min: 0, max: 1 }) as NamedParam;
const meter = (effectId: number) => ({ defaultId: 50, defaultName: 'Gain', typeName: '', vals: { 50: { norm: 0.2, value: 0.2 } } });
const wait = () => new Promise((r) => setTimeout(r, 80));

beforeEach(async () => {
  vi.clearAllMocks();
  editor.apiVersion = 2;
  editor.caps = {
    slotModel: 'grid',
    hasScenes: true,
    sceneCount: 8,
    hasChannels: true,
    channelNames: ['A', 'B', 'C', 'D'],
    channelBlocks: [],
    supportsSave: true,
    blockState: true
  };
  editor.layout = { cells: [cell(AMP, 0), cell(DRIVE, 1)], shunts: [], rows: 4, cols: 6, name: 'T', model: 'FM3', crcValid: true };
  editor.meters = { [AMP]: meter(AMP), [DRIVE]: meter(DRIVE) };
  await editor.openCell(editor.layout.cells[0]!);
});

describe('setParam (open block): a continuous write the device did not take', () => {
  it('a grid device refusing it (ok:false) restores norm, mirrors the meter back and drops the gesture', async () => {
    setParam.mockResolvedValueOnce({ ok: false });
    const p = param();
    editor.setParam(p, 0.6);
    expect(p.norm).toBe(0.6); // optimistic
    expect(editor.meters[AMP]!.vals[50]!.norm).toBe(0.6);
    await wait();
    expect(setParam).toHaveBeenCalledWith(AMP, 50, 0.6, true);
    expect(p.norm).toBe(0.2);
    expect(editor.meters[AMP]!.vals[50]!.norm).toBe(0.2);
    expect(discard).toHaveBeenCalledWith('gesture-1');
  });

  it('a rejected request is the same revert', async () => {
    setParam.mockRejectedValueOnce(new Error('500'));
    const p = param();
    editor.setParam(p, 0.6);
    await wait();
    expect(p.norm).toBe(0.2);
    expect(editor.meters[AMP]!.vals[50]!.norm).toBe(0.2);
    expect(discard).toHaveBeenCalledWith('gesture-1');
  });

  it('ok:false on a linear-chain device (no acknowledgement yet) is left alone', async () => {
    editor.caps = { ...editor.caps!, slotModel: 'linear' };
    setParam.mockResolvedValueOnce({ ok: false });
    const p = param();
    editor.setParam(p, 0.6);
    await wait();
    expect(p.norm).toBe(0.6);
    expect(discard).not.toHaveBeenCalled();
  });

  it('a newer step owns the value: a late failure never overwrites it', async () => {
    let reject: (e: Error) => void = () => {};
    setParam.mockImplementationOnce(() => new Promise((_, r) => (reject = r)));
    const p = param();
    editor.setParam(p, 0.6);
    p.norm = 0.9; // a later gesture landed first
    reject(new Error('timeout'));
    await wait();
    expect(p.norm).toBe(0.9);
    expect(discard).not.toHaveBeenCalled();
  });
});

describe('setPinnedParam (a block that is not open): the same revert', () => {
  beforeEach(() => {
    editor.pinnedParams = { [DRIVE]: { named: [param()], enums: [] } };
  });

  it('a grid device refusing it (ok:false) restores norm, mirrors the meter back and drops the gesture', async () => {
    setParam.mockResolvedValueOnce({ ok: false });
    const p = editor.pinnedParams[DRIVE]!.named[0]!;
    editor.setPinnedParam(DRIVE, p, 0.8);
    expect(p.norm).toBe(0.8); // optimistic
    expect(editor.meters[DRIVE]!.vals[50]!.norm).toBe(0.8);
    await wait();
    expect(setParam).toHaveBeenCalledWith(DRIVE, 50, 0.8, true);
    expect(p.norm).toBe(0.2);
    expect(editor.meters[DRIVE]!.vals[50]!.norm).toBe(0.2);
    expect(discard).toHaveBeenCalledWith('gesture-1');
  });

  it('a rejected request is the same revert', async () => {
    setParam.mockRejectedValueOnce(new Error('500'));
    const p = editor.pinnedParams[DRIVE]!.named[0]!;
    editor.setPinnedParam(DRIVE, p, 0.8);
    await wait();
    expect(p.norm).toBe(0.2);
    expect(editor.meters[DRIVE]!.vals[50]!.norm).toBe(0.2);
    expect(discard).toHaveBeenCalledWith('gesture-1');
  });
});
