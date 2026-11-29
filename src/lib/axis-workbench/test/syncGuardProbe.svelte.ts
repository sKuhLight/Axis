// TEST ONLY — the Quick Controls panel's group-sync effect as a mounted probe.
//
// `AxisCustomPanel.svelte` is a component and is never unit-mounted (repo rule: vitest is node-env, no DOM;
// components are covered by Playwright). This module keeps the effect's guard shape verbatim over a REAL
// `BeArrange`:
//
//   const sig = `${grouped}|${cols}`;      // the panel's `${grouped}|${layout.cols}|pins|actions`
//   if (sig === syncSig) return;
//   if (arr.busy) return;                  // a gesture is running: leave `syncSig` alone
//   syncSig = sig;                         // …then sync once it ends
//
// so `panelSyncGuard.runes.test.ts` can drive actual gestures and assert that a signature which arrived
// mid-gesture is synced the moment the gesture ends. `panelGroups.test.ts` pins the panel's own copy of this
// shape (and that the engine's `busy` reads only its reactive fields) so the two cannot drift apart.
import { untrack } from 'svelte';
import type { BeArrange } from '../../blockEditor/beArrange.svelte';

export interface SyncGuardProbe {
  /** The signature the probe last synced (like the panel's `syncSig`); null before the first sync. */
  readonly sig: string | null;
  /** How many times the sync body ran. */
  readonly runs: number;
  /** Move the measured column count (a dock resize) — part of the panel's signature. */
  setCols(cols: number): void;
  stop(): void;
}

export function mountSyncGuard(arr: BeArrange, grouped = true): SyncGuardProbe {
  let cols = $state(4);
  let runs = $state(0);
  let sig: string | null = null;
  const stop = $effect.root(() => {
    $effect(() => {
      const next = `${grouped}|${cols}`;
      if (next === sig) return;
      if (arr.busy) return;
      sig = next;
      untrack(() => {
        runs += 1;
      });
    });
  });
  return {
    get sig() {
      return sig;
    },
    get runs() {
      return runs;
    },
    setCols: (n) => {
      cols = n;
    },
    stop
  };
}
