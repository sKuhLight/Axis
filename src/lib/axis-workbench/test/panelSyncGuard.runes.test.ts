// The panel's group sync must not be dropped when its signature changes DURING a gesture: `syncGroups` and
// its effect bail out on `arr.busy` (a drag owns the board), so the flag has to be reactive — otherwise the
// effect is never woken by the end of the gesture and a dock resize (`cols`) or a late Quick Build rekey that
// arrived mid-drag waits for the next pin / width change or a reload. `syncGuardProbe.svelte.ts` mounts the
// panel effect's exact guard shape over a real `BeArrange`; the gestures below are the real entry points.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { tick } from 'svelte';
import { BeArrange } from '../../blockEditor/beArrange.svelte';
import { BeState } from '../../blockEditor/beState.svelte';
import type { BeBoard } from '../../blockEditor/boardModel';
import { buildCatalog } from '../../blockEditor/catalog';
import { mountSyncGuard } from './syncGuardProbe.svelte';

function arranger() {
  const catalog = buildCatalog({ params: [{ id: 1, name: 'Mix' }], enums: [] });
  const seed: BeBoard = {
    v: 2,
    page: 'Page 1',
    pageOrder: ['Page 1'],
    boards: {
      'Page 1': [
        { id: 'pg:amp#1', kind: 'hdiv', x: 0, y: 0, w: 4, h: 0, group: 'amp#1' },
        { id: 'mix', key: 'k1', view: 'knob', x: 0, y: 0, w: 2, h: 2 }
      ]
    },
    fixed: { cols: 4, items: [] }
  };
  const be = new BeState({ get: () => null, set: vi.fn() });
  be.sync({ slug: 'qc', catalog, deviceClass: 'desktop', variantSig: 'axis-quick-controls', deviceSeed: () => seed, rev: 0 });
  be.setEditMode(true);
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('requestAnimationFrame', vi.fn());
  const arr = new BeArrange({
    be,
    root: () => null,
    layer: () => null,
    isDrawn: () => true,
    ctl: (key) => catalog.find((c) => c.key === key),
    autoScroll: vi.fn(),
    holdPage: vi.fn(),
    showPage: vi.fn(),
    setPage: (page) => be.setPage(page),
    focusBoard: vi.fn(),
    reveal: vi.fn(),
    toast: vi.fn(),
    leave: vi.fn()
  });
  return { arr, be };
}

const pointer = (x: number) =>
  Object.assign(new Event('pointerdown', { cancelable: true }), { pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1, clientX: x }) as PointerEvent;
/** A tile of the drawn board (the resize handle only needs its grid and its box). */
const tile = () => {
  const grid = { dataset: { c: '8', g: '0' }, offsetWidth: 8, getBoundingClientRect: () => ({ width: 8 }) };
  return { closest: () => grid, getBoundingClientRect: () => ({ width: 8 }) } as unknown as HTMLElement;
};
/** The fixed area's width edge (cols drag). */
const handle = () => ({ offsetWidth: 8, getBoundingClientRect: () => ({ width: 8 }), focus: vi.fn() }) as unknown as HTMLElement;

afterEach(() => vi.unstubAllGlobals());

describe('the group sync survives a gesture (reactive busy guard)', () => {
  it('a signature that changes with no gesture syncs at once', async () => {
    const { arr } = arranger();
    const probe = mountSyncGuard(arr);
    try {
      await tick();
      expect(probe.sig).toBe('true|4');
      probe.setCols(6);
      await tick();
      expect(probe.sig).toBe('true|6');
      expect(probe.runs).toBe(2);
    } finally {
      probe.stop();
    }
  });

  it('a dock resize mid-resize is synced right after the gesture ends', async () => {
    const { arr } = arranger();
    const probe = mountSyncGuard(arr);
    try {
      await tick();
      arr.resizeDown(pointer(100), 'mix', tile());
      expect(arr.busy).toBe(true);
      probe.setCols(6); // the dock re-measures while the pointer is down
      await tick();
      expect(probe.sig).toBe('true|4'); // deferred, but its signature is NOT consumed
      expect(probe.runs).toBe(1);
      arr.cancel(); // the gesture ends (Escape / pointercancel)
      expect(arr.busy).toBe(false);
      await tick();
      expect(probe.sig).toBe('true|6');
      expect(probe.runs).toBe(2);
    } finally {
      probe.stop();
    }
  });

  it('a mid-drag signature change is synced right after the fixed-area gesture ends', async () => {
    const { arr } = arranger();
    const probe = mountSyncGuard(arr);
    try {
      await tick();
      arr.colsDown(pointer(100), handle(), 20, 1, { min: 2, max: 5 });
      expect(arr.busy).toBe(true);
      probe.setCols(6);
      await tick();
      expect(probe.sig).toBe('true|4');
      expect(probe.runs).toBe(1);
      arr.cancel();
      expect(arr.busy).toBe(false);
      await tick();
      expect(probe.sig).toBe('true|6');
      expect(probe.runs).toBe(2);
    } finally {
      probe.stop();
    }
  });
});
