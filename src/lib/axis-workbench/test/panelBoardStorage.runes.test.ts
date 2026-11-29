import { describe, expect, it, vi } from 'vitest';
import { createPanelBoardStorage, panelBoardSeed, panelBoardSlug, panelBoardSource, PANEL_BOARD_PROFILE } from '../panelBoardStorage';
import { BeState, emptyBoard, type BeSource } from '../../blockEditor/beState.svelte';
import { addControl, type BeBoard } from '../../blockEditor/boardModel';
import { boardKey, metaKey, saveBoard, seedKey } from '../../blockEditor/boardPersistence';
import { buildCatalog } from '../../blockEditor/catalog';
import { parseStoredBoard } from '../../blockEditor/boardSchema';

const port = (state: Record<string, unknown> = {}) => {
  const data = { ...state };
  const write = vi.fn((next: Record<string, unknown>) => {
    for (const key of Object.keys(data)) delete data[key];
    Object.assign(data, next);
  });
  return { data, write, read: () => data };
};

describe('panel board storage (M11 B1)', () => {
  it('maps exactly the board key onto panel.state.board and absorbs the meta/seed keys', () => {
    const p = port();
    const s = createPanelBoardStorage(p, 'qc1');
    expect(s.slug).toBe('qc:qc1');
    expect(s.key).toBe(boardKey('qc:qc1', PANEL_BOARD_PROFILE, 'desktop'));
    expect(s.storage.get(s.key)).toBeNull();
    expect(s.storage.get(metaKey('qc:qc1'))).toBeNull();
    expect(s.storage.get(seedKey('qc:qc1'))).toBeNull();

    const board: BeBoard = { v: 2, pageOrder: ['Page 1'], page: 'Page 1', boards: { 'Page 1': [{ id: 'a', key: 'k1', view: 'knob', x: 0, y: 0, w: 2, h: 2 }] } };
    saveBoard({ storage: s.storage, slug: s.slug, profile: PANEL_BOARD_PROFILE, deviceClass: 'desktop', board });
    expect(p.data.board).toEqual(board);
    // meta / seed writes of BeState are absorbed: nothing else is persisted
    s.storage.set(metaKey('qc:qc1'), '{"active":"X"}');
    s.storage.set(seedKey('qc:qc1'), '{}');
    expect(Object.keys(p.data)).toEqual(['board']);
    expect(p.write).toHaveBeenCalledTimes(1);
    // read back through the adapter
    expect(JSON.parse(s.storage.get(s.key)!)).toEqual(board);
    expect(s.board()).toEqual(board);
  });

  it('a BeState over the adapter commits to panel.state and reloads the same items', () => {
    const p = port();
    const s = createPanelBoardStorage(p, 'qc1');
    const catalog = buildCatalog({ params: [], enums: [] }); // 1 entry: needs the panel's `ready`
    const src: BeSource = { slug: s.slug, deviceClass: 'desktop', catalog, variantSig: 'axis-quick-controls', deviceSeed: panelBoardSeed, rev: 0 };
    const st = new BeState(s.storage, undefined, { ready: () => true });
    expect(st.sync(src)).toBe(true);
    const r = addControl(st.board!, 'Page 1', { key: 'bypass', view: 'action', w: 2, h: 1 });
    expect(r.ok).toBe(true);
    st.commit(r.board);
    expect((p.data.board as BeBoard).boards['Page 1']).toHaveLength(1);

    const again = new BeState(s.storage, undefined, { ready: () => true });
    expect(again.sync(src)).toBe(true);
    expect(again.board!.boards['Page 1']).toHaveLength(1);
    expect(again.board!.pageOrder).toEqual([...emptyBoard().pageOrder]);
  });

  it('a grouped board round-trips: the group marker survives, and boardGrouped stays beside it', () => {
    // the panel writes `boardGrouped` next to the board (property by property, like the panel component)
    const p = port({ boardGrouped: true });
    const s = createPanelBoardStorage(p, 'qc1');
    const board: BeBoard = {
      v: 2,
      pageOrder: ['Page 1'],
      page: 'Page 1',
      variantSig: 'axis-quick-controls',
      boards: {
        'Page 1': [
          { id: 'pg:amp#1', kind: 'hdiv', x: 0, y: 0, w: 4, h: 0, label: 'Amp 1', group: 'amp#1' },
          { id: 'a', key: 'kamp#1:0', view: 'knob', x: 0, y: 0, w: 2, h: 2 }
        ]
      }
    };
    saveBoard({ storage: s.storage, slug: s.slug, profile: PANEL_BOARD_PROFILE, deviceClass: 'desktop', board });
    expect(p.data.boardGrouped).toBe(true); // the board write merges, it never drops the mode
    const stored = parseStoredBoard(p.data.board);
    expect(stored!.boards['Page 1']![0]).toMatchObject({ kind: 'hdiv', label: 'Amp 1', group: 'amp#1' });
    // and a reload through BeState keeps it (normalization must not strip the marker)
    const src: BeSource = { slug: s.slug, deviceClass: 'desktop', catalog: buildCatalog({ params: [], enums: [] }), variantSig: 'axis-quick-controls', deviceSeed: panelBoardSeed, rev: 0 };
    const st = new BeState(s.storage, undefined, { ready: () => true });
    expect(st.sync(src)).toBe(true);
    expect(st.board!.boards['Page 1']![0]).toMatchObject({ id: 'pg:amp#1', group: 'amp#1', label: 'Amp 1' });
  });

  it('removing the board key clears the panel board and keeps the rest of the state', () => {
    const p = port({ gap: 12, board: { v: 2, pageOrder: ['Page 1'], page: 'Page 1', boards: { 'Page 1': [] } } });
    const s = createPanelBoardStorage(p, 'qc1');
    s.storage.remove!(s.key);
    expect(p.data).toEqual({ gap: 12 });
    expect(s.board()).toBeNull();
  });

  it('a panel id names its own board family', () => {
    expect(panelBoardSlug('a')).not.toBe(panelBoardSlug('b'));
  });

  it('the source factory pins the panel device class, and any other class is inert', () => {
    const src = panelBoardSource('qc1', buildCatalog({ params: [], enums: [] }));
    expect(src).toMatchObject({ slug: 'qc:qc1', deviceClass: 'desktop', variantSig: 'axis-quick-controls' });
    expect(src.deviceSeed()).toEqual(emptyBoard());
    // a source of another class would read a key the adapter never maps: nothing is loaded or written
    const p = port();
    const s = createPanelBoardStorage(p, 'qc1');
    const tablet = boardKey('qc:qc1', PANEL_BOARD_PROFILE, 'tablet');
    expect(s.storage.get(tablet)).toBeNull();
    s.storage.set(tablet, JSON.stringify(emptyBoard()));
    expect(p.write).not.toHaveBeenCalled();
    expect(p.data.board).toBeUndefined();
  });
});
