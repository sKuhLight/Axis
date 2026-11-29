// Bookkeeping for the pinned-control value copies editor.svelte.ts keeps per block (`pinnedParams`):
// ref counts with a grace eviction, staleness + read generations, and a retry backoff for failed reads.
// Pure on purpose — no Svelte imports, timers injected — so it unit-tests with fake timers.

/** A block that lost its last mounted control keeps its values this long, so a remount (tab
 *  switch, panel resize) finds them instead of "–". */
export const PINNED_GRACE_MS = 10_000;
/** Waits before the 2nd, 3rd and 4th read attempt; after the 4th failure the block is left alone. */
export const PINNED_BACKOFF_MS = [1_000, 2_000, 4_000] as const;

/** The timer hooks the cache needs; the tests pass fake ones. */
export interface PinnedTimers {
  set: (fn: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
  now: () => number;
}

const DEFAULT_TIMERS: PinnedTimers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  now: () => Date.now()
};

export interface PinnedCacheOptions {
  graceMs?: number;
  backoffMs?: readonly number[];
  timers?: PinnedTimers;
  /** Called when a block's grace period runs out: the owner drops the cached values. */
  onEvict?: (effectId: number) => void;
}

export interface PinnedReadToken {
  effectId: number;
  generation: number;
}

export class PinnedCache {
  /** Every block the cache knows about (mounted, cached or awaiting eviction). */
  #known = new Set<number>();
  #refs = new Map<number, number>();
  #grace = new Map<number, unknown>();
  #stale = new Set<number>();
  #loaded = new Set<number>();
  #failures = new Map<number, { count: number; at: number }>();
  #generation = 0;
  #graceMs: number;
  #backoffMs: readonly number[];
  #timers: PinnedTimers;
  #onEvict: (effectId: number) => void;

  constructor(opts: PinnedCacheOptions = {}) {
    this.#graceMs = opts.graceMs ?? PINNED_GRACE_MS;
    this.#backoffMs = opts.backoffMs ?? PINNED_BACKOFF_MS;
    this.#timers = opts.timers ?? DEFAULT_TIMERS;
    this.#onEvict = opts.onEvict ?? (() => {});
  }

  /** Bumped on every invalidate; a read started under an older generation is discarded. */
  get generation(): number {
    return this.#generation;
  }

  /** True while any block has a mounted control. */
  get watching(): boolean {
    return this.#refs.size > 0;
  }

  eids = (): number[] => [...this.#known];

  refs = (effectId: number): number => this.#refs.get(effectId) ?? 0;

  /** A mounted control claims its block. Returns the release; cancels a pending eviction. */
  acquire = (effectId: number): (() => void) => {
    this.#known.add(effectId);
    this.#refs.set(effectId, this.refs(effectId) + 1);
    const pending = this.#grace.get(effectId);
    if (pending !== undefined) {
      this.#timers.clear(pending);
      this.#grace.delete(effectId);
    }
    return () => this.release(effectId);
  };

  /** Last control gone: keep the values for the grace period, then evict. */
  release = (effectId: number): void => {
    const count = this.refs(effectId);
    if (count <= 0) return;
    if (count > 1) {
      this.#refs.set(effectId, count - 1);
      return;
    }
    this.#refs.delete(effectId);
    if (this.#grace.has(effectId)) return;
    this.#grace.set(
      effectId,
      this.#timers.set(() => {
        this.#grace.delete(effectId);
        this.forget(effectId);
        this.#onEvict(effectId);
      }, this.#graceMs)
    );
  };

  /** The block still has a mounted control or an eviction is scheduled (its values are wanted). */
  held = (effectId: number): boolean => this.refs(effectId) > 0 || this.#grace.has(effectId);
  /** `held` restricted to a live control (not merely a pending eviction). */
  referenced = (effectId: number): boolean => this.refs(effectId) > 0;

  /** A preset/scene change: keep every cached value, mark it stale so the mounted ones re-read, and
   *  forget the failures — the new preset is a fresh round, so a block gets its retries back. */
  invalidate = (effectIds: Iterable<number> = []): void => {
    this.#generation++;
    this.#failures.clear();
    for (const eid of effectIds) this.#known.add(eid);
    for (const eid of this.#known) this.#stale.add(eid);
  };

  /** Mark one block's cached values stale (they are a snapshot, not the open block's live arrays). */
  markStale = (effectId: number): void => {
    this.#known.add(effectId);
    this.#stale.add(effectId);
  };

  /** Store a good read: fresh again, no pending failure. */
  succeed = (effectId: number): void => {
    this.#known.add(effectId);
    this.#loaded.add(effectId);
    this.#stale.delete(effectId);
    this.#failures.delete(effectId);
  };

  /** Store a failed read: not cached, and the next attempt waits out the backoff step. */
  fail = (effectId: number): void => {
    this.#known.add(effectId);
    const count = (this.#failures.get(effectId)?.count ?? 0) + 1;
    this.#failures.set(effectId, { count, at: this.#timers.now() });
  };

  /** The block's values are gone (it left the grid): drop them but keep a mounted ref, so a re-place
   *  re-reads instead of resurrecting a stale copy. */
  drop = (effectId: number): void => {
    const pending = this.#grace.get(effectId);
    if (pending !== undefined) this.#timers.clear(pending);
    this.#grace.delete(effectId);
    this.#stale.delete(effectId);
    this.#loaded.delete(effectId);
    this.#failures.delete(effectId);
    if (this.refs(effectId) > 0) this.#known.add(effectId);
    else this.#known.delete(effectId);
  };

  /** Forget a block entirely (its grace ran out). */
  forget = (effectId: number): void => {
    const pending = this.#grace.get(effectId);
    if (pending !== undefined) this.#timers.clear(pending);
    this.#grace.delete(effectId);
    this.#refs.delete(effectId);
    this.#stale.delete(effectId);
    this.#loaded.delete(effectId);
    this.#failures.delete(effectId);
    this.#known.delete(effectId);
  };

  /** True when a failed retry is due, or — with no recorded failure — the block has no stored values
   *  or they are stale. The backoff wins over a missing/stale copy: a block that never loaded must not
   *  be re-read on every hydration trigger. */
  needsRead = (effectId: number): boolean => {
    const failure = this.#failures.get(effectId);
    if (failure) {
      const wait = this.#backoffMs[failure.count - 1];
      if (wait == null) return false; // attempts exhausted
      return this.#timers.now() - failure.at >= wait;
    }
    return !this.#loaded.has(effectId) || this.#stale.has(effectId);
  };

  /** Milliseconds until a failed block may be retried, or null when no retry is due/possible. */
  retryIn = (effectId: number): number | null => {
    const failure = this.#failures.get(effectId);
    if (!failure) return null;
    const wait = this.#backoffMs[failure.count - 1];
    if (wait == null) return null;
    return Math.max(0, wait - (this.#timers.now() - failure.at));
  };

  /** Start a read; pass the token to `accept` once it lands. */
  begin = (effectId: number): PinnedReadToken => ({ effectId, generation: this.#generation });

  /** False when an invalidate happened while the read was in flight — its answer is obsolete. */
  accept = (token: PinnedReadToken): boolean => token.generation === this.#generation;
}
