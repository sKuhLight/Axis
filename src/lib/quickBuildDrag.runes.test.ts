import { afterEach, describe, expect, it } from 'vitest';
import { quickBuild } from './quickBuild.svelte';
import type { QuickBuildCardView } from './axis-workbench/quickBuild/cards';

const CARD = {
  slug: 'amp', label: 'Amp', name: 'Amp 2', group: 'block', instance: 2, page: 58,
  state: 'available', baseEid: 58
} as QuickBuildCardView;

describe('Quick Build drag safety (runes)', () => {
  let win: EventTarget;
  const original = (globalThis as { window?: unknown }).window;

  function withWindow(): EventTarget {
    win = new EventTarget();
    (globalThis as { window?: unknown }).window = win;
    return win;
  }

  afterEach(() => {
    quickBuild.endDrag();
    (globalThis as { window?: unknown }).window = original;
  });

  it('a lost drag (window dragend) clears the flag and keeps the sidecar open', () => {
    const windowStub = withWindow();
    quickBuild.open = true;
    quickBuild.startDrag(CARD);
    expect(quickBuild.dragging).toBe(true);
    // Drop outside the grid / Escape / source removed: the browser still ends the drag on the window.
    windowStub.dispatchEvent(new Event('dragend'));
    expect(quickBuild.dragging).toBe(false);
    expect(quickBuild.preview).toBeNull();
    expect(quickBuild.open).toBe(true); // a drag ending elsewhere never closes it (✕ / Esc / outside click do)
    // A following open must not mount the palette with passThrough (pointer-events:none).
    expect(quickBuild.dragging).toBe(false);
    expect(quickBuild.open).toBe(true);
  });

  it('a window blur also clears a lost drag', () => {
    const windowStub = withWindow();
    quickBuild.startDrag(CARD);
    windowStub.dispatchEvent(new Event('blur'));
    expect(quickBuild.dragging).toBe(false);
  });

  it('a window drop clears it as well (the grid drop handler owns the commit)', () => {
    const windowStub = withWindow();
    quickBuild.startDrag(CARD);
    windowStub.dispatchEvent(new Event('drop'));
    expect(quickBuild.dragging).toBe(false);
  });
});
