// Favourite drag retry (FOLLOWUPS: "retry startFavoriteDrag once after quickBuild.ensure() resolves"):
// a favourite picked up before the catalog is loaded keeps the drag session open and arms as soon as the
// catalog lands — but only while the HTML5 drag is still in flight (no `dragend` yet).
// Must stay a `.runes.test.ts`: `quickBuild.dragging` is a `$state` field.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BlockSummary } from './types';

const blocks = vi.fn(async (): Promise<BlockSummary[]> => []);
vi.mock('./forgefx', () => ({
  forgefx: { blocks },
  ForgeError: class ForgeError extends Error {},
  setRequestFailureReporter: () => {},
  isRemote: () => false,
  isDirect: () => false,
  CLIENT_ID: 'test'
}));
vi.mock('./history.svelte', () => ({ history: { record: vi.fn(), discard: vi.fn(), recordGesture: vi.fn(), checkpoint: vi.fn(), bindHost: vi.fn(), switchTo: vi.fn(async () => {}), applying: false } }));
vi.mock('./library.svelte', () => ({ library: {} }));
vi.mock('./cloud.svelte', () => ({ cloud: {} }));
vi.mock('./deviceDefs.svelte', () => ({ deviceDefs: {} }));
vi.mock('./diagnostics.svelte', () => ({ diagnostics: {} }));
vi.mock('./surfaceStore.svelte', () => ({ surfApplyRemote: vi.fn() }));

const { quickBuild } = await import('./quickBuild.svelte');

const AMP: BlockSummary = { slug: 'amp', name: 'Amp 1', page: 118, paramCount: 4, typeCount: 1, label: 'Amp', group: 'block' };
const FAVOURITE = { slug: 'amp', instance: 1, label: 'Amp 1' };

describe('favourite drag before the catalog is loaded (runes)', () => {
  const original = (globalThis as { window?: unknown }).window;
  let win: EventTarget;

  function withWindow(): EventTarget {
    win = new EventTarget();
    (globalThis as { window?: unknown }).window = win;
    return win;
  }

  afterEach(() => {
    quickBuild.endDrag();
    quickBuild.cards = [];
    (globalThis as { window?: unknown }).window = original;
    vi.clearAllMocks();
  });

  it('arms the drag once the catalog lands', async () => {
    withWindow();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    blocks.mockImplementationOnce(async () => {
      await gate;
      return [AMP];
    });

    quickBuild.cards = [];
    quickBuild.startFavoriteDrag(FAVOURITE);
    // the session is open while the read is in flight (the browser owns the drag)
    expect(quickBuild.dragging).toBe(true);
    expect(quickBuild.cards).toEqual([]);

    release();
    await vi.waitFor(() => expect(quickBuild.cards).toHaveLength(1));
    // the retry armed the session: a hover now drives the grid preview (only an active drag does)
    quickBuild.hoverCell(0, 0);
    expect(quickBuild.preview).not.toBeNull();
    expect(quickBuild.dragging).toBe(true);
    expect(blocks).toHaveBeenCalledTimes(1);
  });

  it('does not arm a drag that already ended while the catalog was loading', async () => {
    const windowStub = withWindow();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    blocks.mockImplementationOnce(async () => {
      await gate;
      return [AMP];
    });

    quickBuild.cards = [];
    quickBuild.startFavoriteDrag(FAVOURITE);
    windowStub.dispatchEvent(new Event('dragend'));
    expect(quickBuild.dragging).toBe(false);

    release();
    await vi.waitFor(() => expect(quickBuild.cards).toHaveLength(1));
    quickBuild.hoverCell(0, 0);
    expect(quickBuild.preview).toBeNull();
    expect(quickBuild.dragging).toBe(false);
  });

  it('arms immediately when the card is already known', () => {
    withWindow();
    quickBuild.cards = [{ slug: 'amp', instance: 1, name: 'Amp 1', page: 118, state: 'available' } as never];
    quickBuild.startFavoriteDrag({ slug: 'amp', instance: 1, label: 'Amp 1' });
    expect(quickBuild.dragging).toBe(true);
    expect(blocks).not.toHaveBeenCalled();
  });
});
