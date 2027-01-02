import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SpeakerCurve } from '$lib/api/types';

const speakerCurve = vi.fn<(eid: number) => Promise<SpeakerCurve>>();
vi.mock('$lib/api/forgefx', () => ({ forgefx: { speakerCurve: (eid: number) => speakerCurve(eid) } }));
const { SpeakerCurveStore } = await import('./speakerCurve.svelte');

const reply = (...points: number[]): SpeakerCurve => ({ points, minHz: 20, maxHz: 20000 });
beforeEach(() => speakerCurve.mockReset());

describe('SpeakerCurveStore', () => {
  it('serves a curve only for the block it was read from', async () => {
    speakerCurve.mockResolvedValue(reply(0, 0.5));
    const store = new SpeakerCurveStore();
    expect(store.pointsFor(58)).toBeUndefined();
    await store.refresh(58);
    expect(store.pointsFor(58)).toEqual([0, 0.5]);
    expect(store.pointsFor(59)).toBeUndefined();
  });

  it('coalesces a burst into one read in flight plus one after the last edit', async () => {
    let release!: (c: SpeakerCurve) => void;
    speakerCurve.mockReturnValueOnce(new Promise((r) => { release = r; })).mockResolvedValue(reply(1, 1));
    const store = new SpeakerCurveStore();
    const first = store.refresh(58);
    for (let i = 0; i < 5; i++) void store.refresh(58);
    expect(speakerCurve).toHaveBeenCalledTimes(1);
    release(reply(0, 0));
    await first;
    expect(speakerCurve).toHaveBeenCalledTimes(2);
    expect(store.pointsFor(58)).toEqual([1, 1]);
  });

  it.each([
    ['no curve', () => Promise.resolve(reply())],
    ['a failed read', () => Promise.reject(new Error('503'))],
    ['a malformed body', () => Promise.resolve({} as SpeakerCurve)]
  ])('reports null on %s, and recovers on the next read', async (_what, answer) => {
    speakerCurve.mockImplementationOnce(answer).mockResolvedValue(reply(0, 1));
    const store = new SpeakerCurveStore();
    await store.refresh(58);
    expect(store.pointsFor(58)).toBeNull();
    await store.refresh(58);
    expect(store.pointsFor(58)).toEqual([0, 1]);
  });
});
