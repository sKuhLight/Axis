// Contract for the overlay registry (`*.runes.test.ts` → the `runes` vitest project, which
// compiles runes against the CLIENT svelte runtime; see vitest.config.ts).
//
// Two things must hold: the registry-owned open flags drive `$derived` readers reactively,
// and `escape()` reproduces the exact priority order of the old `+page.svelte` else-if chain
// — closing exactly one overlay per press, highest priority first.

import { describe, it, expect, beforeEach } from 'vitest';
import { overlays, type OverlayId } from './overlays.svelte';

beforeEach(() => {
  overlays._resetForTest();
});

describe('registry-owned overlays', () => {
  it('open / close / toggle / isOpen round-trip', () => {
    expect(overlays.isOpen('palette')).toBe(false);
    overlays.open('palette');
    expect(overlays.isOpen('palette')).toBe(true);
    overlays.close('palette');
    expect(overlays.isOpen('palette')).toBe(false);
    overlays.toggle('palette');
    expect(overlays.isOpen('palette')).toBe(true);
    overlays.toggle('palette');
    expect(overlays.isOpen('palette')).toBe(false);
  });

  // `anyOpen` is a getter computed over the `$state`-backed owned map — exercising it proves
  // writes propagate through a derived reader (the pattern components rely on), the same way
  // library.runes.test.ts drives reactivity through the store's own getters.
  it('anyOpen reflects the whole set reactively', () => {
    expect(overlays.anyOpen).toBe(false);
    overlays.open('cabPicker');
    expect(overlays.anyOpen).toBe(true);
    overlays.open('axisHub');
    overlays.close('cabPicker');
    expect(overlays.anyOpen).toBe(true);
    overlays.close('axisHub');
    expect(overlays.anyOpen).toBe(false);
  });

  it('refuses open() on a delegate-backed overlay', () => {
    let closed = false;
    overlays.register('tuner', { isOpen: () => false, close: () => (closed = true) });
    expect(() => overlays.open('tuner')).toThrow(/delegate-backed/);
    expect(closed).toBe(false);
  });

  it('runs owned-overlay cleanup for registry-driven closes', () => {
    let cleaned = false;
    overlays.onClose('presetPicker', () => (cleaned = true));
    overlays.open('presetPicker');

    overlays.close('presetPicker');
    expect(cleaned).toBe(true);
  });
});

describe('escape() priority', () => {
  // A minimal delegate whose open-state is a local boolean.
  function toggleable(initial = false) {
    const box = { open: initial };
    return {
      box,
      delegate: { isOpen: () => box.open, close: () => (box.open = false) }
    };
  }

  it('closes nothing and returns false when the stack is empty', () => {
    expect(overlays.escape()).toBe(false);
  });

  it('closes the single highest-priority open overlay, leaving the rest', () => {
    // history (order 10) beats palette (30) beats presetPicker (70)
    const hist = toggleable(true);
    overlays.register('history', hist.delegate);
    overlays.open('palette');
    overlays.open('presetPicker');

    expect(overlays.escape()).toBe(true);
    expect(hist.box.open).toBe(false); // history closed first
    expect(overlays.isOpen('palette')).toBe(true);
    expect(overlays.isOpen('presetPicker')).toBe(true);

    expect(overlays.escape()).toBe(true);
    expect(overlays.isOpen('palette')).toBe(false); // then palette
    expect(overlays.isOpen('presetPicker')).toBe(true);

    expect(overlays.escape()).toBe(true);
    expect(overlays.isOpen('presetPicker')).toBe(false);
    expect(overlays.escape()).toBe(false);
  });

  it('a dialog opened over the block editor is top and takes Escape before the panel behind it', () => {
    const editorPanel = toggleable(true);
    const link = toggleable(true);
    overlays.register('blockEditor', editorPanel.delegate);
    overlays.register('linkArm', link.delegate);
    overlays.open('quickBuild');
    overlays.open('metronome');

    expect(overlays.isTop('metronome')).toBe(true); // so its focus trap is on
    expect(overlays.escape()).toBe(true);
    expect(overlays.isOpen('metronome')).toBe(false);
    expect(editorPanel.box.open).toBe(true);
    expect(link.box.open).toBe(true);
    expect(overlays.isOpen('quickBuild')).toBe(true);
  });

  it('dialogs drawn over the metronome (tuner, tap tempo) stay above it and close first', () => {
    const tuner = toggleable(true);
    const tap = toggleable(true);
    overlays.register('tuner', tuner.delegate);
    overlays.register('tapTempo', tap.delegate);
    overlays.open('metronome');

    expect(overlays.isTop('metronome')).toBe(false);
    expect(overlays.zIndex('tapTempo')).toBeGreaterThan(overlays.zIndex('metronome'));
    overlays.escape();
    expect(tuner.box.open).toBe(false);
    overlays.escape();
    expect(tap.box.open).toBe(false);
    expect(overlays.isOpen('metronome')).toBe(true);
    expect(overlays.isTop('metronome')).toBe(true);
  });

  it('historically non-dismissible overlays yield to chain overlays without later closing', () => {
    overlays.open('deviceTools');
    overlays.open('quickBuild'); // order 40, far above deviceTools' 200

    overlays.escape();
    expect(overlays.isOpen('quickBuild')).toBe(false);
    expect(overlays.isOpen('deviceTools')).toBe(true);

    overlays.escape();
    expect(overlays.isOpen('deviceTools')).toBe(true);
  });

  it('the chain order matches the historical +page.svelte sequence within each layer', () => {
    // Historical chain: tuner → history → cabPicker → palette → quickBuild → convert →
    // presetPicker → presetSearch → linkArm → blockEditor. The in-shell overlays (quickBuild,
    // linkArm, blockEditor) render beneath every dialog, so they now close after all of them.
    const dialogs: OverlayId[] = ['tuner', 'history', 'cabPicker', 'palette', 'convert', 'presetPicker', 'presetSearch'];
    const shell: OverlayId[] = ['quickBuild', 'linkArm', 'blockEditor'];
    const order = [...dialogs, ...shell];
    // Register every chain overlay as open via a delegate, then drain with escape().
    const boxes = new Map(order.map((id) => [id, toggleable(true)] as const));
    for (const [id, t] of boxes) overlays.register(id, t.delegate);

    const closedSequence: OverlayId[] = [];
    for (let i = 0; i < order.length; i++) {
      overlays.escape();
      const justClosed = order.find((id) => boxes.get(id)!.box.open === false && !closedSequence.includes(id));
      if (justClosed) closedSequence.push(justClosed);
    }
    expect(closedSequence).toEqual(order);
    expect(overlays.escape()).toBe(false);
  });

  it('skips an overlay whose delegate opts out of Escape', () => {
    const noEsc = toggleable(true);
    overlays.register('blockEditor', { ...noEsc.delegate, escDismiss: false });
    overlays.open('palette');

    overlays.escape();
    expect(overlays.isOpen('palette')).toBe(false);
    overlays.escape();
    expect(noEsc.box.open).toBe(true); // opted out — never closed by Escape
  });

  it('a non-dismissible top overlay consumes Escape instead of closing one behind it', () => {
    const blocker = toggleable(true);
    overlays.register('history', { ...blocker.delegate, escDismiss: false, escBlock: true });
    overlays.open('palette');

    expect(overlays.escape()).toBe(true);
    expect(blocker.box.open).toBe(true);
    expect(overlays.isOpen('palette')).toBe(true);
  });

  it('preserves the historically non-Escape-dismissible owned dialogs', () => {
    for (const id of ['deviceTools'] as const) {
      overlays.open(id);
      expect(overlays.escape()).toBe(false);
      expect(overlays.isOpen(id)).toBe(true);
      overlays.close(id);
    }
  });

  it('closes the Axis hub on Escape like a normal dialog', () => {
    overlays.open('axisHub');
    expect(overlays.escape()).toBe(true);
    expect(overlays.isOpen('axisHub')).toBe(false);
  });

  it('puts prompts in the Escape stack and lets consent block everything behind it', () => {
    overlays.open('palette');
    overlays.open('reportPrompt');
    overlays.open('consentPrompt');

    expect(overlays.escape()).toBe(true);
    expect(overlays.isOpen('consentPrompt')).toBe(true);
    expect(overlays.isOpen('reportPrompt')).toBe(true);
    expect(overlays.isOpen('palette')).toBe(true);
  });
});
