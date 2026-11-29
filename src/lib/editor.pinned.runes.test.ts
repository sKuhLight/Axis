// The pinned-control value cache in the editor store: a remount within the grace keeps the values
// (no second read), a cached copy follows live SSE `param` events, a dropped (`readError`) read is
// never stored and is retried, and switching the open block hands the previous block's values to
// the cache so its pins never fall back to "–".
// Must stay a `.runes.test.ts`: the store's `$state` has to be real (client-compiled).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BlockParams, NamedParam } from './types';
import { PINNED_BACKOFF_MS, PINNED_GRACE_MS } from './pinnedCache';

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
vi.mock('./history.svelte', () => ({
  history: { record: vi.fn(() => 'step-1'), discard: vi.fn(), recordGesture: vi.fn(() => 'gesture-1'), checkpoint: vi.fn(), bindHost: vi.fn(), switchTo: vi.fn(async () => {}), applying: false }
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
const GAIN = 50;
const cell = (effectId: number, col: number): Cell => ({ row: 0, col, kind: 'block', effectId, display: `Block ${effectId}`, pack: 'Amp', color: '', fromRows: [] });
const param = (norm: number): NamedParam => ({ id: GAIN, name: 'Gain', norm, min: 0, max: 1 }) as NamedParam;
const params = (eid: number): BlockParams => ({ block: eid === AMP ? 'Amp' : 'Drive', page: 1, named: [param(eid === AMP ? 0.3 : 0.9)], enums: [], type: null });
const reads = (eid: number): number => blockParams.mock.calls.filter(([read]) => read === eid).length;

/** Every handle a test opens is released here, then the grace period is flushed so the cache (a
 *  singleton, like the store) starts the next test empty. */
let stops: (() => void)[] = [];
function pin(eid: number): () => void {
  const stop = editor.registerPinnedBlock(eid);
  stops.push(stop);
  return stop;
}

beforeEach(async () => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  stops = [];
  editor.pinnedParams = {};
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
  editor.meters = {};
  editor.status = 'ready';
  blockParams.mockImplementation(async (eid: number) => params(eid));
  await editor.openCell(editor.layout.cells[0]!); // the amp is open: its params are the live arrays
});

afterEach(async () => {
  for (const stop of stops.splice(0)) stop();
  await vi.advanceTimersByTimeAsync(PINNED_GRACE_MS + 1_000);
  vi.useRealTimers();
});

describe('pinned values across a remount', () => {
  it('unregister + re-register within the grace keeps the values and reads the block once', async () => {
    const stop = pin(DRIVE);
    await vi.advanceTimersByTimeAsync(300); // the hydration debounce
    expect(reads(DRIVE)).toBe(1);
    expect(editor.pinnedView(DRIVE).named.find((p) => p.id === GAIN)?.norm).toBe(0.9);

    stop(); // the panel unmounts (tab switch / resize)
    await vi.advanceTimersByTimeAsync(PINNED_GRACE_MS / 2);
    expect(editor.pinnedView(DRIVE).named.find((p) => p.id === GAIN)?.norm).toBe(0.9); // still cached

    pin(DRIVE); // …and mounts again inside the grace
    await vi.advanceTimersByTimeAsync(300);
    expect(editor.pinnedView(DRIVE).named.find((p) => p.id === GAIN)?.norm).toBe(0.9);
    expect(reads(DRIVE)).toBe(1); // the copy was still good: no second read
  });
});

describe('live updates of a cached block', () => {
  it('an SSE param event patches the cached copy', async () => {
    pin(DRIVE);
    await vi.advanceTimersByTimeAsync(300);
    editor.applyDeviceEvent({ type: 'param', effectId: DRIVE, paramId: GAIN, norm: 0.42 });
    expect(editor.pinnedView(DRIVE).named.find((p) => p.id === GAIN)?.norm).toBe(0.42);
  });
});

describe('a failed read', () => {
  it('a readError answer is not cached and is retried after the backoff', async () => {
    blockParams.mockImplementation(async (eid: number) =>
      eid === DRIVE
        ? { block: 'Drive', page: 1, named: [], enums: [], type: null, blockState: { sceneIgnore: null, bypassMode: null, readError: true } }
        : params(eid)
    );
    pin(DRIVE);
    await vi.advanceTimersByTimeAsync(300); // the first read only
    expect(reads(DRIVE)).toBe(1);
    await vi.advanceTimersByTimeAsync(900); // readBlockParams' own two retries, 400 ms apart
    expect(reads(DRIVE)).toBe(3);
    expect(editor.pinnedView(DRIVE).named).toEqual([]); // a dropped read is never stored

    await vi.advanceTimersByTimeAsync(PINNED_BACKOFF_MS[0] + 300);
    expect(reads(DRIVE)).toBeGreaterThanOrEqual(4); // the backoff retried it
    await vi.advanceTimersByTimeAsync(900); // let that round's inner retries finish (idle for the next test)
  });
});

describe('switching the open block', () => {
  it('openCell(B) while A is pinned and open hands A its values', async () => {
    pin(AMP);
    expect(editor.pinnedView(AMP).named.find((p) => p.id === GAIN)?.norm).toBe(0.3); // live branch

    await editor.openCell(editor.layout.cells[1]!); // the drive opens; the amp stays pinned
    expect(editor.pinnedView(DRIVE).named.find((p) => p.id === GAIN)?.norm).toBe(0.9); // live branch moved
    expect(editor.pinnedView(AMP).named.find((p) => p.id === GAIN)?.norm).toBe(0.3); // A kept its values
    expect(editor.pinnedParams[AMP]?.named.find((p) => p.id === GAIN)?.norm).toBe(0.3);
  });
});
