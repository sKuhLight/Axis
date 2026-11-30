// Device-scoped persistence (`be2`): keys, tombstones, origin, the load chain and the one-time be1
// carry-over. Node-env: the module is pure and the storage is a plain in-memory map.
import { describe, expect, it } from 'vitest';
import {
  be1BoardReadable,
  boardKeyV2,
  customOrigin,
  forgetUserSeedV2,
  hasUserSeedV2,
  importBe1,
  legacySelectionId,
  loadBoardV2,
  loadMetaV2,
  loadSeedV2,
  metaKeyV2,
  saveBoardV2,
  saveMetaV2,
  saveTombstone,
  saveUserSeedV2,
  seedKeyV2,
  type LoadBoardV2Input
} from './boardStoreV2';
import {
  boardDiffersFromSeed,
  boardKey,
  DEFAULT_PROFILE,
  legacyBoardKey,
  legacySingleKey,
  loadBoard,
  seedKey,
  type DeviceClass,
  type KeyValueStore
} from './boardPersistence';
import { parseStoredBoard, parseStoredEntry, parseStoredMeta } from './boardSchema';
import { normalizeBoard, type BeBoard } from './boardModel';

interface MemStore extends KeyValueStore {
  data: Record<string, string>;
  writes: string[];
}

const memory = (init: Record<string, string> = {}): MemStore => {
  const data = { ...init };
  const writes: string[] = [];
  return {
    data,
    writes,
    get: (k) => data[k] ?? null,
    set: (k, v) => {
      data[k] = v;
      writes.push(k);
    }
  };
};

const board = (page: string, sig?: string): BeBoard => ({
  v: 2,
  pageOrder: [page],
  page,
  boards: { [page]: [{ id: `i${page}`, key: 'k1', view: 'knob', x: 0, y: 0, w: 2, h: 2 }] },
  ...(sig ? { variantSig: sig } : {})
});

const KEYS = ['k1', 'k2'];
const keys = new Set(KEYS);
/** `layoutVariantSig` shape: family|variantName|variantValue|editorName|pages|controls[|selected-pages:…] */
const SIG = 'AMP|Authentic|0|FM3-Edit|3|12';
const SEL = 'selA';
const seedNow = board('Seed', SIG);
const previous = board('Old', SIG);

const ref = {
  dev: 'fm3',
  slug: 'amp',
  profile: DEFAULT_PROFILE,
  cls: 'desktop' as const,
  selectionId: SEL,
  catalogKeys: KEYS,
  seed: seedNow,
  variantSig: SIG
};
const input = (storage: KeyValueStore, extra: Partial<LoadBoardV2Input> = {}): LoadBoardV2Input => ({ ...ref, storage, ...extra });
const migration = { catalogKeys: KEYS, seed: seedNow, variantSig: SIG };

describe('keys', () => {
  it('scopes the Default key by device + family + selection, named profiles by device + family only', () => {
    expect(boardKeyV2('fm3', 'amp', 'Default', 'desktop', 'abc')).toBe('axs.be2.fm3:amp@abc.Default.desktop');
    expect(boardKeyV2('fm3', 'amp', 'Layout 1', 'phone', 'abc')).toBe('axs.be2.fm3:amp.Layout 1.phone');
    expect(boardKeyV2('fm9', 'amp', 'Blank', 'desktop', 'abc')).toBe('axs.be2.fm9:amp.Blank.desktop');
    expect(metaKeyV2('fm3', 'amp')).toBe('axs.be2meta.fm3:amp');
    expect(seedKeyV2('fm3', 'amp')).toBe('axs.be2seed.fm3:amp');
  });
});

describe('legacySelectionId', () => {
  const a = 'AMP|Authentic|0|FM3-Edit|3|12';
  it('is stable', () => {
    expect(legacySelectionId(a)).toBe(legacySelectionId(a));
    expect(legacySelectionId('')).toBe(legacySelectionId(''));
  });
  it('ignores the page / control counts', () => {
    expect(legacySelectionId(a)).toBe(legacySelectionId('AMP|Authentic|0|FM3-Edit|10|40'));
  });
  it('differs for another variant or another selected page alternative', () => {
    expect(legacySelectionId(a)).not.toBe(legacySelectionId('AMP|Ideal|1|FM3-Edit|3|12'));
    const alt = `${a}|selected-pages:[["Authentic","AMP_TYPE","0"]]`;
    expect(legacySelectionId(alt)).not.toBe(legacySelectionId(a));
    expect(legacySelectionId(alt)).not.toBe(legacySelectionId(`${a}|selected-pages:[["Ideal","AMP_TYPE","1"]]`));
    // a revision that only grows the counts keeps the alternative's id
    expect(legacySelectionId(alt)).toBe(legacySelectionId(`AMP|Authentic|0|FM3-Edit|10|40|selected-pages:[["Authentic","AMP_TYPE","0"]]`));
  });

  it('ignores the live `|hide:` suffix, with and without page alternatives (S4)', () => {
    // hiddenLayoutControls appends `|hide:<flat control indexes>` to the variant fingerprint: a condition
    // flipping (an amp's Presence Shift changing param 39) must not move the user's Default key
    expect(legacySelectionId(`${a}|hide:3,7`)).toBe(legacySelectionId(a));
    const alt = `${a}|selected-pages:[["Authentic","AMP_TYPE","0"]]`;
    expect(legacySelectionId(`${alt}|hide:3,7`)).toBe(legacySelectionId(alt));
    // the selected alternatives still decide the id (the hidden set never does)
    expect(legacySelectionId(`${alt}|hide:3`)).not.toBe(legacySelectionId(`${a}|selected-pages:[["Ideal","AMP_TYPE","1"]]|hide:3`));
    expect(legacySelectionId(`${alt}|hide:3`)).toBe(legacySelectionId(`${alt}|hide:9,11`));
  });
});

describe('brief test 10: the user seed, device and family tombstones', () => {
  it('a device tombstone shows the built-in seed; the user seed stays stored and the family path shows it', () => {
    const st = memory();
    const user = board('Mine');
    saveUserSeedV2({ storage: st, dev: 'fm3', slug: 'amp', selectionId: SEL, board: { ...user, origin: customOrigin(SEL, 'r1'), variantSig: SIG } });
    expect(hasUserSeedV2(st, 'fm3', 'amp')).toBe(true);
    // the seed is a family default: no origin, no variant fingerprint
    expect(JSON.parse(st.data[seedKeyV2('fm3', 'amp')]!)).toEqual(user);

    saveTombstone({ ...ref, storage: st, inherit: 'device' });
    const dev = loadBoardV2(input(st));
    expect(dev.source).toBe('tombstone-device');
    expect(boardDiffersFromSeed(dev.board, seedNow, keys)).toBe(false);

    // the seed is untouched, and a selection without a tombstone reaches it through the family path
    expect(st.data[seedKeyV2('fm3', 'amp')]).toBe(JSON.stringify(user));
    const family = loadBoardV2(input(st, { selectionId: 'selB' }));
    expect(family.source).toBe('user-seed');
    expect(boardDiffersFromSeed(family.board, user, keys)).toBe(false);
  });

  it('a family tombstone shows the user seed', () => {
    const st = memory();
    const user = board('Mine');
    saveUserSeedV2({ storage: st, dev: 'fm3', slug: 'amp', selectionId: SEL, board: user });
    saveTombstone({ ...ref, storage: st, inherit: 'family' });
    const r = loadBoardV2(input(st));
    expect(r.source).toBe('tombstone-family');
    expect(boardDiffersFromSeed(r.board, user, keys)).toBe(false);
  });

  it('a family tombstone without a user seed shows the built-in seed', () => {
    const st = memory();
    saveTombstone({ ...ref, storage: st, inherit: 'family' });
    expect(loadBoardV2(input(st)).source).toBe('tombstone-family');
    expect(boardDiffersFromSeed(loadBoardV2(input(st)).board, seedNow, keys)).toBe(false);
  });
});

describe('brief test 11: a custom board survives revisions and devices; an ambiguous be1 board is kept', () => {
  it('a custom be2 board survives a changed seed and is not visible to another device', () => {
    const st = memory();
    const origin = customOrigin(SEL, 'r1');
    saveBoardV2({ ...ref, storage: st, board: board('Mine'), origin });
    const changed = loadBoardV2(input(st, { seed: board('New seed', SIG) }));
    expect(changed.source).toBe('desktop');
    expect(changed.origin).toEqual(origin);
    expect(boardDiffersFromSeed(changed.board, board('Mine'), keys)).toBe(false);

    const fm9 = loadBoardV2({ ...ref, dev: 'fm9', storage: st });
    expect(fm9.source).toBe('seed');
    expect(boardDiffersFromSeed(fm9.board, seedNow, keys)).toBe(false);
  });

  it('an ambiguous be1 Default is shown, copied as unknown on the first write, and left untouched', () => {
    const legacyDefault = board('Legacy', SIG);
    const legacyNamed = board('My layout');
    const st = memory({
      [boardKey('amp', DEFAULT_PROFILE, 'desktop')]: JSON.stringify(legacyDefault),
      [boardKey('amp', 'Layout 1', 'desktop')]: JSON.stringify(legacyNamed),
      'axs.be1meta.amp': JSON.stringify({ active: DEFAULT_PROFILE, names: [DEFAULT_PROFILE, 'Layout 1'], migrated: true })
    });
    const r = loadBoardV2(input(st));
    expect(r.source).toBe('be1');
    expect(boardDiffersFromSeed(r.board, legacyDefault, keys)).toBe(false);

    // the first write of the family (a named profile) carries the be1 boards over
    saveBoardV2({ ...ref, storage: st, profile: 'Layout 1', board: board('Mine'), migration });
    const copyKey = boardKeyV2('fm3', 'amp', DEFAULT_PROFILE, 'desktop', SEL);
    const copied = parseStoredBoard(st.data[copyKey]!)!;
    expect(copied.origin).toEqual({ kind: 'unknown' });
    expect(boardDiffersFromSeed(copied, legacyDefault, keys)).toBe(false);
    expect(st.data[boardKey('amp', DEFAULT_PROFILE, 'desktop')]).toBe(JSON.stringify(legacyDefault));
    expect(st.data[boardKey('amp', 'Layout 1', 'desktop')]).toBe(JSON.stringify(legacyNamed));
  });
});

describe('per-selection Default boards (P4)', () => {
  it('keeps two independent Default overrides and shares named profiles across selections', () => {
    const st = memory();
    saveBoardV2({ ...ref, storage: st, board: board('A'), origin: customOrigin(SEL, 'r1') });
    saveBoardV2({ ...ref, storage: st, selectionId: 'selB', board: board('B'), origin: customOrigin('selB', 'r1') });
    expect(boardDiffersFromSeed(loadBoardV2(input(st)).board, board('A'), keys)).toBe(false);
    expect(boardDiffersFromSeed(loadBoardV2(input(st, { selectionId: 'selB' })).board, board('B'), keys)).toBe(false);

    saveBoardV2({ ...ref, storage: st, profile: 'Layout 1', board: board('Named'), origin: customOrigin(SEL, 'r1') });
    const shared = loadBoardV2(input(st, { profile: 'Layout 1', selectionId: 'selB' }));
    expect(shared.source).toBe('desktop');
    expect(boardDiffersFromSeed(shared.board, board('Named'), keys)).toBe(false);
  });
});

describe('old clients', () => {
  it('parseStoredBoard still rejects v3; the be2 parser reads the tombstone', () => {
    expect(parseStoredBoard({ v: 3, inherit: 'device' })).toBeNull();
    expect(parseStoredBoard(JSON.stringify({ v: 3, inherit: 'family' }))).toBeNull();
    expect(parseStoredEntry({ v: 3, inherit: 'device' })).toEqual({ v: 3, inherit: 'device' });
    expect(parseStoredEntry({ v: 3, inherit: 'family' })).toEqual({ v: 3, inherit: 'family' });
    expect(parseStoredEntry({ v: 3, inherit: 'other' })).toBeNull();
  });
});

describe('origin', () => {
  it('survives parsing, normalization and a save/load round trip', () => {
    const origin = { kind: 'custom' as const, base: { selection: SEL, revision: 'r9', engine: 'source' as const } };
    const b = { ...board('Mine'), origin };
    expect(normalizeBoard(b, keys).origin).toEqual(origin);
    expect(parseStoredBoard(JSON.stringify(b))!.origin).toEqual(origin);

    const st = memory();
    saveBoardV2({ ...ref, storage: st, board: board('Mine'), origin });
    expect(loadBoardV2(input(st)).origin).toEqual(origin);
  });

  it('a broken origin counts as absent instead of dropping the board', () => {
    const b = parseStoredBoard({ ...board('Mine'), origin: { kind: 'other' } });
    expect(b).not.toBeNull();
    expect(b!.origin).toBeUndefined();
    const base = parseStoredBoard({ ...board('Mine'), origin: { kind: 'custom', base: { selection: SEL } } });
    expect(base!.origin).toEqual({ kind: 'custom' });
  });
});

describe('the be1 fallback', () => {
  it('reads a named profile from its be1 key', () => {
    const named = board('Named');
    const st = memory({ [boardKey('amp', 'Layout 1', 'desktop')]: JSON.stringify(named) });
    const r = loadBoardV2(input(st, { profile: 'Layout 1' }));
    expect(r.source).toBe('be1');
    expect(boardDiffersFromSeed(r.board, named, keys)).toBe(false);
  });

  it('skips a be1 Default from another variant', () => {
    const stale = board('Stale', 'AMP|Ideal|1|FM3-Edit|3|12');
    const st = memory({ [boardKey('amp', DEFAULT_PROFILE, 'desktop')]: JSON.stringify(stale) });
    const r = loadBoardV2(input(st));
    expect(r.source).toBe('seed');
    expect(boardDiffersFromSeed(r.board, seedNow, keys)).toBe(false);
  });

  it('shows the current seed for an untouched previous be1 Default, without a write', () => {
    const st = memory({ [boardKey('amp', DEFAULT_PROFILE, 'desktop')]: JSON.stringify(previous) });
    const r = loadBoardV2(input(st, { previousSeed: [previous] }));
    expect(r.source).toBe('be1-recognised');
    expect(boardDiffersFromSeed(r.board, seedNow, keys)).toBe(false);
    expect(st.writes).toEqual([]);
  });

  it('a tombstone at the own class ends the chain before the desktop key', () => {
    const st = memory({
      [boardKeyV2('fm3', 'amp', DEFAULT_PROFILE, 'phone', SEL)]: JSON.stringify({ v: 3, inherit: 'device' }),
      [boardKeyV2('fm3', 'amp', DEFAULT_PROFILE, 'desktop', SEL)]: JSON.stringify(board('Desk'))
    });
    expect(loadBoardV2(input(st, { cls: 'phone' })).source).toBe('tombstone-device');
  });

  it('recognition uses the v2 user-seed rule: a be2seed tombstone beats a leftover be1seed (NIT)', () => {
    const st = memory({
      [seedKey('amp')]: JSON.stringify(board('Old mine')),
      [boardKey('amp', DEFAULT_PROFILE, 'desktop')]: JSON.stringify(previous)
    });
    forgetUserSeedV2({ storage: st, dev: 'fm3', slug: 'amp', selectionId: SEL });
    // the untouched previous be1 Default still counts as the built-in seed, despite the lingering be1seed
    const r = loadBoardV2(input(st, { previousSeed: [previous] }));
    expect(r.source).toBe('be1-recognised');
    expect(boardDiffersFromSeed(r.board, seedNow, keys)).toBe(false);
  });
});

describe('the first-write carry-over', () => {
  it('is idempotent, copies each be1 board once and never deletes a be1 key', () => {
    const legacyDefault = board('Legacy', SIG);
    const legacyNamed = board('Phone layout');
    const legacyBlank = board('Blank legacy');
    const be1 = {
      [boardKey('amp', DEFAULT_PROFILE, 'desktop')]: JSON.stringify(legacyDefault),
      [boardKey('amp', 'Layout 1', 'phone')]: JSON.stringify(legacyNamed),
      [boardKey('amp', 'Blank', 'desktop')]: JSON.stringify(legacyBlank)
    };
    const st = memory({
      ...be1,
      'axs.be1meta.amp': JSON.stringify({ active: DEFAULT_PROFILE, names: [DEFAULT_PROFILE, 'Layout 1', 'Blank'], migrated: true })
    });
    // the first write of the family is a named profile: the be1 Default is copied, not overwritten
    saveBoardV2({ ...ref, storage: st, profile: 'Layout 1', board: board('Mine'), migration });

    const marker = metaKeyV2('fm3', 'amp');
    expect(st.writes.filter((k) => k === marker)).toHaveLength(1);
    expect(JSON.parse(st.data[marker]!)).toMatchObject({ importedBe1: true, active: DEFAULT_PROFILE });

    const copies = [
      boardKeyV2('fm3', 'amp', DEFAULT_PROFILE, 'desktop', SEL),
      boardKeyV2('fm3', 'amp', 'Layout 1', 'phone', SEL),
      boardKeyV2('fm3', 'amp', 'Blank', 'desktop', SEL)
    ];
    for (const k of copies) expect(st.writes.filter((w) => w === k)).toHaveLength(1);
    expect(parseStoredBoard(st.data[copies[0]!]!)!.origin).toEqual({ kind: 'unknown' });

    // be1 is unchanged
    const snapshot = Object.fromEntries(Object.keys(be1).map((k) => [k, st.data[k]]));
    // a second first-write does nothing at all
    const before = st.writes.length;
    expect(importBe1(st, 'fm3', 'amp', SEL, migration).copied).toEqual([]);
    expect(st.writes).toHaveLength(before);
    saveBoardV2({ ...ref, storage: st, profile: 'Layout 1', cls: 'phone', board: board('Mine'), migration });

    expect(st.writes.filter((k) => k === marker)).toHaveLength(1);
    expect(st.writes.filter((k) => k === copies[0])).toHaveLength(1);
    expect(st.writes.filter((k) => k === copies[1])).toHaveLength(2); // the be1 copy + the later save
    expect(Object.fromEntries(Object.keys(be1).map((k) => [k, st.data[k]]))).toEqual(snapshot);
  });

  it('does not copy an untouched be1 Default (it follows the current seed)', () => {
    const st = memory({ [boardKey('amp', DEFAULT_PROFILE, 'desktop')]: JSON.stringify(previous) });
    saveBoardV2({ ...ref, storage: st, board: board('Mine'), migration: { ...migration, previousSeed: [previous] } });
    expect(st.data[boardKeyV2('fm3', 'amp', DEFAULT_PROFILE, 'desktop', SEL)]).toBe(JSON.stringify(board('Mine')));
  });

  it('does not copy a be1 Default from another variant', () => {
    const stale = board('Stale', 'AMP|Ideal|1|FM3-Edit|3|12');
    const st = memory({ [boardKey('amp', DEFAULT_PROFILE, 'desktop')]: JSON.stringify(stale) });
    saveBoardV2({ ...ref, storage: st, profile: 'Layout 1', board: board('Mine'), migration });
    expect(st.data[boardKeyV2('fm3', 'amp', DEFAULT_PROFILE, 'desktop', SEL)]).toBeUndefined();
  });

  it('resolves a thunked migration only while the marker is missing (S6)', () => {
    const st = memory();
    let built = 0;
    const thunk = () => {
      built++;
      return migration;
    };
    saveBoardV2({ ...ref, storage: st, board: board('Mine'), migration: thunk });
    expect(built).toBe(1); // the first write carries the family over
    saveBoardV2({ ...ref, storage: st, board: board('Mine 2'), migration: thunk });
    saveTombstone({ ...ref, storage: st, inherit: 'device', migration: thunk });
    expect(importBe1(st, 'fm3', 'amp', SEL, thunk).copied).toEqual([]);
    expect(built).toBe(1); // nothing later builds the context again
  });
});

describe('deleted profiles (S7)', () => {
  it('be1BoardReadable sees a be1 board on any class and the previous editor board', () => {
    expect(be1BoardReadable(memory({ [boardKey('amp', 'Layout 1', 'desktop')]: JSON.stringify(board('X')) }), 'amp', 'Layout 1')).toBe(true);
    // one class's board serves them all: the chain falls back to the desktop key
    expect(be1BoardReadable(memory({ [boardKey('amp', 'Layout 1', 'phone')]: JSON.stringify(board('X')) }), 'amp', 'Layout 1')).toBe(true);
    expect(be1BoardReadable(memory({ [legacyBoardKey('amp', 'Layout 1')]: JSON.stringify(board('X')) }), 'amp', 'Layout 1')).toBe(true);
    expect(be1BoardReadable(memory(), 'amp', 'Layout 1')).toBe(false);
  });
});

describe('meta under be2', () => {
  const meta = { active: DEFAULT_PROFILE, names: [DEFAULT_PROFILE, 'Blank'], prefs: {}, migrated: false };

  it('loads be2meta when present and otherwise today\'s be1 chain', () => {
    const st = memory({ 'axs.be1meta.amp': JSON.stringify({ active: 'Live', names: [DEFAULT_PROFILE, 'Blank', 'Live'], migrated: false }) });
    expect(loadMetaV2(st, 'fm3', 'amp')).toMatchObject({ active: 'Live' });
    saveMetaV2({ storage: st, dev: 'fm3', slug: 'amp', selectionId: SEL, meta: { ...meta, active: 'Live', names: [DEFAULT_PROFILE, 'Blank', 'Live'], migrated: true } });
    expect(loadMetaV2(st, 'fm3', 'amp')).toMatchObject({ active: 'Live', migrated: true });
    // another device keeps the be1 meta
    expect(loadMetaV2(st, 'fm9', 'amp')).toMatchObject({ active: 'Live' });
  });

  it('saveMetaV2 keeps importedBe1 on every later write; the parser accepts it', () => {
    const st = memory();
    saveMetaV2({ storage: st, dev: 'fm3', slug: 'amp', selectionId: SEL, meta, migration });
    const key = metaKeyV2('fm3', 'amp');
    expect(JSON.parse(st.data[key]!)).toMatchObject({ importedBe1: true, migrated: true });
    expect(parseStoredMeta(st.data[key]!)).toMatchObject({ active: DEFAULT_PROFILE, migrated: true });
    saveMetaV2({ storage: st, dev: 'fm3', slug: 'amp', selectionId: SEL, meta: { ...meta, autoPack: true } });
    expect(JSON.parse(st.data[key]!)).toMatchObject({ importedBe1: true, autoPack: true });
  });

  it('a saveMetaV2 without a migration does not cancel the carry-over (NIT)', () => {
    const st = memory({
      'axs.be1meta.amp': JSON.stringify({ active: DEFAULT_PROFILE, names: [DEFAULT_PROFILE, 'Blank', 'Layout 1'], prefs: {}, migrated: true }),
      [boardKey('amp', DEFAULT_PROFILE, 'desktop')]: JSON.stringify(board('Legacy', SIG))
    });
    saveMetaV2({ storage: st, dev: 'fm3', slug: 'amp', selectionId: SEL, meta });
    expect(JSON.parse(st.data[metaKeyV2('fm3', 'amp')]!).importedBe1).toBeUndefined();

    // the family's first real write still carries the be1 board over
    saveBoardV2({ ...ref, storage: st, profile: 'Layout 1', board: board('Mine'), migration });
    const copied = parseStoredBoard(st.data[boardKeyV2('fm3', 'amp', DEFAULT_PROFILE, 'desktop', SEL)]!);
    expect(copied!.origin).toEqual({ kind: 'unknown' });
    expect(JSON.parse(st.data[metaKeyV2('fm3', 'amp')]!).importedBe1).toBe(true);
  });
});

describe('the user seed under be2', () => {
  const seedInput = { dev: 'fm3', slug: 'amp', profile: DEFAULT_PROFILE, catalogKeys: KEYS, seed: seedNow, variantSig: SIG };

  it('a be2seed tombstone hides the be1seed: hasUserSeedV2 is false and it never resurfaces', () => {
    const st = memory({ [seedKey('amp')]: JSON.stringify(board('Old mine')) });
    expect(hasUserSeedV2(st, 'fm3', 'amp')).toBe(true);
    expect(loadSeedV2({ storage: st, ...seedInput }).source).toBe('user-seed');
    forgetUserSeedV2({ storage: st, dev: 'fm3', slug: 'amp', selectionId: SEL });
    expect(hasUserSeedV2(st, 'fm3', 'amp')).toBe(false);
    expect(loadSeedV2({ storage: st, ...seedInput }).source).toBe('seed');
    const loaded = loadBoardV2(input(st));
    expect(loaded.source).toBe('seed');
    expect(boardDiffersFromSeed(loaded.board, seedNow, keys)).toBe(false);
    // another device still reads its own chain
    expect(hasUserSeedV2(st, 'fm9', 'amp')).toBe(true);
  });

  it('be2seed wins over be1seed', () => {
    const st = memory({ [seedKey('amp')]: JSON.stringify(board('Old mine')) });
    saveUserSeedV2({ storage: st, dev: 'fm3', slug: 'amp', selectionId: SEL, board: board('New mine') });
    expect(boardDiffersFromSeed(loadBoardV2(input(st)).board, board('New mine'), keys)).toBe(false);
  });
});

describe('D3: earlier selections (read-only fallback)', () => {
  it('finds a Default board customised before the served id, a tombstone there ends the chain', () => {
    const st = memory();
    saveBoardV2({ ...ref, storage: st, selectionId: 'legacy', board: board('Mine'), origin: customOrigin('legacy', 'r1') });
    const found = loadBoardV2(input(st, { selectionId: 'served', fallbackSelectionIds: ['legacy'] }));
    expect(found.source).toBe('desktop');
    expect(boardDiffersFromSeed(found.board, board('Mine'), keys)).toBe(false);

    // the primary selection always wins
    saveBoardV2({ ...ref, storage: st, selectionId: 'served', board: board('New'), origin: customOrigin('served', 'r2') });
    const primary = loadBoardV2(input(st, { selectionId: 'served', fallbackSelectionIds: ['legacy'] }));
    expect(boardDiffersFromSeed(primary.board, board('New'), keys)).toBe(false);

    const stone = memory({
      [boardKeyV2('fm3', 'amp', DEFAULT_PROFILE, 'desktop', 'legacy')]: JSON.stringify({ v: 3, inherit: 'device' })
    });
    const ended = loadBoardV2(input(stone, { selectionId: 'served', fallbackSelectionIds: ['legacy'] }));
    expect(ended.source).toBe('tombstone-device');
    expect(boardDiffersFromSeed(ended.board, seedNow, keys)).toBe(false);
  });
});

describe('D4: the be2 load is the be1 load while no be2 key exists', () => {
  const compare = (
    st: KeyValueStore,
    opts: { cls?: DeviceClass; profile?: string; variantSig?: string; seed?: BeBoard; previousSeed?: BeBoard; legacy?: KeyValueStore } = {}
  ) => {
    const cls = opts.cls ?? 'desktop';
    const profile = opts.profile ?? DEFAULT_PROFILE;
    const variantSig = opts.variantSig ?? SIG;
    const seed = opts.seed ?? seedNow;
    const be1 = loadBoard({ storage: st, legacyStorage: opts.legacy, slug: 'amp', profile, deviceClass: cls, catalogKeys: KEYS, seed, variantSig, previousSeed: opts.previousSeed });
    const be2 = loadBoardV2({
      storage: st,
      legacyStorage: opts.legacy,
      dev: 'fm3',
      slug: 'amp',
      profile,
      cls,
      selectionId: SEL,
      catalogKeys: KEYS,
      seed,
      variantSig,
      previousSeed: opts.previousSeed
    });
    expect(be2.board).toEqual(be1.board);
    return { be1, be2 };
  };

  it('be1 own / desktop', () => {
    const own = memory({ [boardKey('amp', DEFAULT_PROFILE, 'tablet')]: JSON.stringify(board('Tab', SIG)) });
    expect(compare(own, { cls: 'tablet' }).be2.source).toBe('be1');
    const desk = memory({ [boardKey('amp', DEFAULT_PROFILE, 'desktop')]: JSON.stringify(board('Desk', SIG)) });
    expect(compare(desk).be2.source).toBe('be1');
  });

  it('the previous editor keys (surface3 and the pre-profile surface2)', () => {
    const surface3 = memory({ [legacyBoardKey('amp', DEFAULT_PROFILE)]: JSON.stringify(board('Legacy', SIG)) });
    compare(surface3);

    const local = new Map([[legacySingleKey('amp'), JSON.stringify(board('Old'))]]);
    const legacy: KeyValueStore = { get: (k) => local.get(k) ?? null, set: () => {} };
    const single = memory();
    const noSig = board('Seed');
    compare(single, { legacy, variantSig: '', seed: noSig });
  });

  it('an untouched previous seed, the be1 user seed and the built-in seed', () => {
    const untouched = memory({ [boardKey('amp', DEFAULT_PROFILE, 'desktop')]: JSON.stringify(previous) });
    const r = compare(untouched, { previousSeed: previous });
    expect(r.be2.source).toBe('be1-recognised');
    expect(r.be2.board.page).toBe(r.be1.board.page);

    const seeded = memory({ [seedKey('amp')]: JSON.stringify(board('Mine')) });
    expect(compare(seeded).be2.source).toBe('user-seed');

    const builtIn = compare(memory());
    expect(builtIn.be2.source).toBe('seed');
  });
});
