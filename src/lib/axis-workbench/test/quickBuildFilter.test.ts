import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { BlockSummary } from '../../types';
import { quickBuildCards } from '../quickBuild/cards';
import { QUICK_BUILD_FILTERS, filterQuickBuildCards } from '../quickBuild/filter';
import { gridTileBackground, gridTileInk, gridTileInkDim } from '../../gridTiles';

const block = (slug: string, name: string, page: number): BlockSummary => ({ slug, name, page, paramCount: 0, typeCount: 0 });

// GET /blocks: 2 inputs (last USB), 2 outputs, the FX loop pair, an amp, a delay and a compressor.
const BLOCKS: BlockSummary[] = [
  block('input', 'Input 1', 37),
  block('input', 'Input USB', 40),
  block('output', 'Output 1', 42),
  block('output', 'Output 2', 43),
  block('send', 'Send', 182),
  block('return', 'Return', 186),
  block('amp', 'Amp 1', 58),
  block('delay', 'Delay 1', 70),
  block('comp', 'Comp 1', 50)
];

const CARDS = quickBuildCards(BLOCKS, []);
const names = (cards: ReturnType<typeof quickBuildCards>): string[] => cards.map((card) => card.name);

describe('Quick Build filter rule (shared by the flyout and the panel)', () => {
  it('offers the same chips on both surfaces: All / Inputs / Outputs / Loop / Effects', () => {
    expect(QUICK_BUILD_FILTERS).toEqual([
      { id: 'all', label: 'All' },
      { id: 'in', label: 'Inputs' },
      { id: 'out', label: 'Outputs' },
      { id: 'loop', label: 'Loop' },
      { id: 'fx', label: 'Effects' }
    ]);
  });

  it('filters by the card group (inputs / outputs / loop) and by the FX blocks for `fx`', () => {
    expect(names(filterQuickBuildCards(CARDS, '', 'in'))).toEqual(['Input 1', 'Input USB']);
    expect(names(filterQuickBuildCards(CARDS, '', 'out'))).toEqual(['Output 1', 'Output 2']);
    expect(names(filterQuickBuildCards(CARDS, '', 'loop'))).toEqual(['Return', 'Send']);
    expect(names(filterQuickBuildCards(CARDS, '', 'fx'))).toEqual(['Amp', 'Comp', 'Delay']);
  });

  it('keeps everything for `all` and matches the query case-insensitively (trimmed)', () => {
    expect(filterQuickBuildCards(CARDS, '', 'all')).toHaveLength(CARDS.length);
    expect(names(filterQuickBuildCards(CARDS, '  usb ', 'all'))).toEqual(['Input USB']);
    expect(names(filterQuickBuildCards(CARDS, 'AMP', 'all'))).toEqual(['Amp']);
    expect(names(filterQuickBuildCards(CARDS, 'o', 'out'))).toEqual(['Output 1', 'Output 2']);
    expect(names(filterQuickBuildCards(CARDS, 'zzz', 'all'))).toEqual([]);
  });
});

// Components are never mounted in the node suite: the card state, the tint and the shared rule are pure and
// tested as behaviour; only the shared-import / e2e DOM contract is read statically (cheap, not mountable).
const FLYOUT = readFileSync(new URL('../../QuickBuildFlyout.svelte', import.meta.url), 'utf8');
const PANEL = readFileSync(new URL('../panels/AxisQuickBuildPanel.svelte', import.meta.url), 'utf8');

describe('Quick Build card grid (shared by the flyout and the docked panel)', () => {
  it('a placed instance is `present` with its cell; a free block stays available', () => {
    // GET /blocks ids: the Amp family is eid 58 in this fixture; cell (1,3) holds it.
    const cards = quickBuildCards(BLOCKS, [{ row: 1, col: 3, effectId: 58 }]);
    const amp = cards.find((card) => card.name === 'Amp')!;
    expect(amp.state).toBe('present');
    expect(amp.presentCell).toEqual({ row: 1, col: 3 });
    expect(cards.find((card) => card.name === 'Delay')!.state).toBe('available');
    expect(quickBuildCards(BLOCKS, []).every((card) => card.state === 'available')).toBe(true);
  });

  it('a card tile is the grid chip: the family accent gradient, one per theme', () => {
    for (const light of [false, true]) {
      expect(gridTileBackground('#35c9d6', light)).toContain('linear-gradient(');
      expect(gridTileInk('#35c9d6', light)).not.toBe('');
      expect(gridTileInkDim('#35c9d6', light)).not.toBe(gridTileInk('#35c9d6', light));
    }
    expect(gridTileBackground('#35c9d6', true)).not.toBe(gridTileBackground('#35c9d6', false));
  });

  it('both surfaces render the same grid with the flyout column rule (one renderer, one rule)', () => {
    expect(FLYOUT).toContain("import QuickBuildGrid from './QuickBuildGrid.svelte'");
    expect(PANEL).toContain("import QuickBuildGrid from '../../QuickBuildGrid.svelte'");
    for (const source of [FLYOUT, PANEL]) {
      expect(source).toContain('editor.isMobile ? 2 : 3');
      expect(source).toContain('filterQuickBuildCards(');
    }
    // the docked panel keeps the e2e selectors the sidecar checks (spec 54) and needs no sidecar chrome
    expect(PANEL).toContain('filters={QUICK_BUILD_FILTERS}');
    expect(PANEL).not.toContain('PaletteShell');
    expect(PANEL).not.toContain('retracted');
    // no hex literals in the panel (app tokens only)
    expect(PANEL).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
});

