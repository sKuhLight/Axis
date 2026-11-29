import { describe, expect, it } from 'vitest';
import { buildEditorBoardLayout } from './boardLayout';
import type { BeBoard } from './boardModel';
import type { BeCtl } from './catalog';

// M11 B1: the one board-geometry builder (extracted from BeSurface). Pages keep every control (only the ones
// the catalog lists are DRAWN), the fixed area hides when emptied outside Arrange, the signature names the
// navigation/density and the cell/layout of every page, and `liveCell` reads a non-arranging look.
const ctl = (key: string): BeCtl => ({ key, kind: 'cont', label: key, id: 1, view: 'knob', views: ['knob'], w: 2, h: 2 });

const board: BeBoard = {
  v: 2,
  pageOrder: ['Page 1', 'More'],
  page: 'Page 1',
  boards: {
    'Page 1': [
      { id: 'a', key: 'k1', view: 'knob', x: 0, y: 0, w: 2, h: 2 },
      { id: 'd', kind: 'hdiv', x: 0, y: 2, w: 6, h: 0, label: 'Lead' },
      { id: 'b', key: 'k9', view: 'knob', x: 2, y: 0, w: 2, h: 2 }
    ],
    More: []
  },
  fixed: { cols: 4, items: [{ id: 'f', key: 'k1', view: 'knob', x: 0, y: 0, w: 2, h: 2 }] }
};

const input = (over: Partial<Parameters<typeof buildEditorBoardLayout>[0]> = {}) => ({
  board,
  catalog: new Map([['k1', ctl('k1')]]),
  metrics: { bodyW: 800, bodyH: 620, mainW: 800 },
  nav: 'side' as const,
  density: 'm' as const,
  phone: false,
  clearCorner: false,
  dockGutter: false,
  editMode: false,
  ...over
});

describe('buildEditorBoardLayout', () => {
  it('keeps every page and every item; only catalog-listed controls are drawn', () => {
    const l = buildEditorBoardLayout(input());
    expect(l.pages.map((p) => p.page)).toEqual(['Page 1', 'More']);
    expect(l.pages[0]!.items.map((it) => it.id)).toEqual(['a', 'd']); // k9 stays on the page, not drawn
    expect(l.pages[1]!.items).toEqual([]);
    expect(l.fixedItems.map((it) => it.id)).toEqual(['f']);
    expect(l.fixedArea).toEqual({ cols: 4, items: [{ id: 'f', key: 'k1', view: 'knob', x: 0, y: 0, w: 2, h: 2 }] });
  });

  it('lays out every page with one cell size and signs navigation + density + sizes', () => {
    const l = buildEditorBoardLayout(input());
    expect(l.layouts['Page 1']!.c).toBeGreaterThan(0);
    expect(l.layouts['Page 1']!.c).toBe(l.fixed!.c);
    expect(l.fixed!.place).toBe('column');
    expect(l.sig.startsWith('side|m|')).toBe(true);
    expect(l.sig).toContain(`${l.layouts['Page 1']!.c}:${l.layouts['Page 1']!.W}:${l.layouts['Page 1']!.H}`);
    expect(l.sig).toContain('|column:');
    // the signature changes with the navigation (the geometry it belongs to)
    expect(buildEditorBoardLayout(input({ nav: 'top' })).sig).not.toBe(l.sig);
  });

  it('hides an emptied fixed area outside Arrange and shows it while arranging', () => {
    const empty = { ...board, fixed: { cols: 4, items: [] } };
    expect(buildEditorBoardLayout(input({ board: empty })).fixedArea).toBeNull();
    expect(buildEditorBoardLayout(input({ board: empty, editMode: true })).fixedArea).toEqual({ cols: 4, items: [] });
  });

  it('liveCell reads a non-arranging look even while arranging froze another cell', () => {
    const normal = buildEditorBoardLayout(input());
    const frozen = buildEditorBoardLayout(input({ editMode: true, frozenCell: normal.layouts['Page 1']!.c + 20 }));
    expect(frozen.layouts['Page 1']!.c).toBe(normal.layouts['Page 1']!.c + 20);
    expect(frozen.liveCell()).toBe(normal.layouts['Page 1']!.c);
  });

  it('a null board (before the first load) gives empty pages and no fixed area', () => {
    const l = buildEditorBoardLayout(input({ board: null }));
    expect(l.pages).toEqual([]);
    expect(l.fixedArea).toBeNull();
    expect(l.fixed).toBeNull();
    expect(l.liveCell()).toBeNull();
  });
});
