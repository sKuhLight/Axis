// The pinned-value cache's bookkeeping: a grace period instead of an immediate delete, staleness +
// read generations, and the retry backoff of a failed read. Fake timers drive every wait.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PINNED_BACKOFF_MS, PINNED_GRACE_MS, PinnedCache } from './pinnedCache';

function setup() {
  const evicted: number[] = [];
  const cache = new PinnedCache({ onEvict: (eid) => evicted.push(eid) });
  return { cache, evicted };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('PinnedCache — ref counts and the grace eviction', () => {
  it('keeps the values through the grace period after the last control unmounts', () => {
    const { cache, evicted } = setup();
    const release = cache.acquire(100);
    cache.succeed(100); // a read landed
    release();
    vi.advanceTimersByTime(PINNED_GRACE_MS - 1);
    expect(evicted).toEqual([]);
    expect(cache.held(100)).toBe(true); // a remount still finds the copy
    expect(cache.needsRead(100)).toBe(false);
  });

  it('evicts the entry once the full grace period has passed', () => {
    const { cache, evicted } = setup();
    const release = cache.acquire(100);
    cache.succeed(100);
    release();
    vi.advanceTimersByTime(PINNED_GRACE_MS);
    expect(evicted).toEqual([100]);
    expect(cache.held(100)).toBe(false);
    expect(cache.eids()).toEqual([]);
    expect(cache.needsRead(100)).toBe(true); // gone: the next mount reads again
  });

  it('counts every mounted control: only the last release starts the grace', () => {
    const { cache, evicted } = setup();
    const releaseA = cache.acquire(100);
    const releaseB = cache.acquire(100);
    cache.succeed(100);
    releaseA();
    vi.advanceTimersByTime(PINNED_GRACE_MS * 2);
    expect(evicted).toEqual([]); // B is still mounted
    expect(cache.refs(100)).toBe(1);
    releaseB();
    vi.advanceTimersByTime(PINNED_GRACE_MS);
    expect(evicted).toEqual([100]);
  });

  it('re-registering within the grace cancels the pending eviction', () => {
    const { cache, evicted } = setup();
    cache.acquire(100)();
    cache.succeed(100);
    vi.advanceTimersByTime(PINNED_GRACE_MS / 2);
    const release = cache.acquire(100);
    vi.advanceTimersByTime(PINNED_GRACE_MS); // past the first deadline
    expect(evicted).toEqual([]);
    expect(cache.needsRead(100)).toBe(false); // the copy is still good: no re-read
    release();
    vi.advanceTimersByTime(PINNED_GRACE_MS);
    expect(evicted).toEqual([100]);
  });
});

describe('PinnedCache — invalidation and read generations', () => {
  it('invalidate keeps the values but marks them stale, so the mounted ones re-read', () => {
    const { cache, evicted } = setup();
    const release = cache.acquire(100);
    cache.succeed(100);
    cache.invalidate();
    expect(evicted).toEqual([]); // nothing dropped
    expect(cache.held(100)).toBe(true);
    expect(cache.needsRead(100)).toBe(true); // stale
    release();
    vi.advanceTimersByTime(PINNED_GRACE_MS - 1);
    expect(evicted).toEqual([]); // the stale copy waits out its grace like any other
  });

  it('a read started under an older generation is discarded', () => {
    const { cache } = setup();
    cache.acquire(100);
    const token = cache.begin(100);
    expect(cache.accept(token)).toBe(true);
    cache.invalidate();
    expect(cache.accept(token)).toBe(false); // preset/scene changed under the read
    expect(cache.generation).toBe(token.generation + 1);
    expect(cache.accept(cache.begin(100))).toBe(true); // a fresh read is accepted again
  });
});

describe('PinnedCache — failure backoff', () => {
  it('retries after 1 s, then 2 s, then 4 s, and stops after the fourth failure', () => {
    const { cache } = setup();
    cache.acquire(100);
    cache.succeed(100);

    cache.fail(100);
    expect(cache.needsRead(100)).toBe(false); // the step waits
    expect(cache.retryIn(100)).toBe(PINNED_BACKOFF_MS[0]);
    vi.advanceTimersByTime(PINNED_BACKOFF_MS[0] - 1);
    expect(cache.needsRead(100)).toBe(false);
    vi.advanceTimersByTime(1);
    expect(cache.needsRead(100)).toBe(true);

    cache.fail(100);
    expect(cache.retryIn(100)).toBe(PINNED_BACKOFF_MS[1]);
    vi.advanceTimersByTime(PINNED_BACKOFF_MS[1] - 1);
    expect(cache.needsRead(100)).toBe(false);
    vi.advanceTimersByTime(1);
    expect(cache.needsRead(100)).toBe(true);

    cache.fail(100);
    expect(cache.retryIn(100)).toBe(PINNED_BACKOFF_MS[2]);
    vi.advanceTimersByTime(PINNED_BACKOFF_MS[2]);
    expect(cache.needsRead(100)).toBe(true);

    cache.fail(100); // attempts exhausted
    expect(cache.retryIn(100)).toBeNull();
    expect(cache.needsRead(100)).toBe(false);
    vi.advanceTimersByTime(60_000);
    expect(cache.needsRead(100)).toBe(false);
  });

  it('a good read clears the failure and the stale mark', () => {
    const { cache } = setup();
    cache.acquire(100);
    cache.succeed(100);
    cache.invalidate();
    cache.fail(100);
    expect(cache.needsRead(100)).toBe(false); // the backoff outranks the stale mark too
    vi.advanceTimersByTime(PINNED_BACKOFF_MS[0]);
    expect(cache.needsRead(100)).toBe(true);
    cache.succeed(100);
    expect(cache.needsRead(100)).toBe(false);
    expect(cache.retryIn(100)).toBeNull();
  });

  it('a block that never loaded still waits out the backoff before the next attempt', () => {
    const { cache } = setup();
    cache.acquire(100);
    cache.fail(100); // the first read failed: nothing is cached
    expect(cache.needsRead(100)).toBe(false);
    vi.advanceTimersByTime(PINNED_BACKOFF_MS[0] - 1);
    expect(cache.needsRead(100)).toBe(false); // no re-read on this hydration trigger
    vi.advanceTimersByTime(1);
    expect(cache.needsRead(100)).toBe(true); // the step elapsed: due once
    cache.succeed(100);
  });

  it('a never-loaded block stops being due after the fourth failure', () => {
    const { cache } = setup();
    cache.acquire(100);
    expect(cache.needsRead(100)).toBe(true); // nothing cached yet
    for (let attempt = 0; attempt < 4; attempt++) cache.fail(100);
    expect(cache.retryIn(100)).toBeNull();
    expect(cache.needsRead(100)).toBe(false);
    vi.advanceTimersByTime(60_000);
    expect(cache.needsRead(100)).toBe(false);
  });

  it('invalidate gives a failed block a fresh attempt immediately', () => {
    const { cache } = setup();
    cache.acquire(100);
    for (let attempt = 0; attempt < 4; attempt++) cache.fail(100);
    expect(cache.needsRead(100)).toBe(false); // exhausted
    cache.invalidate();
    expect(cache.needsRead(100)).toBe(true); // the preset change resets the retries
    expect(cache.retryIn(100)).toBeNull();
  });

  it('drop empties the values but keeps a mounted ref, so a re-place reads again', () => {
    const { cache, evicted } = setup();
    cache.acquire(100);
    cache.succeed(100);
    cache.drop(100);
    expect(cache.needsRead(100)).toBe(true); // missing again
    expect(cache.held(100)).toBe(true); // the control is still mounted
    expect(evicted).toEqual([]);
  });
});
