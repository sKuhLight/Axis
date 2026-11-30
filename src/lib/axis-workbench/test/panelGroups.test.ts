import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  syncPanelGroups,
  panelBands,
  panelBandFit,
  clampPanelDrag,
  movePanelGroup,
  groupDropIndex,
  panelGroupName,
  panelGroupDividerId,
  panelGroupExtents,
  panelItemStaysInBand,
  userDividerRowAllowed
} from '../panelGroups';
import { sizeItem } from '../../blockEditor/boardModel';
import type { PanelActionRegistry, PanelPin, PanelPinRegistry } from '../panelBoardModel';
import type { BeBoard, BeControl, BeDivider, BeItem } from '../../blockEditor/boardModel';

/** A pin of block `amp#1` (label "Amp 1") for parameter `paramId`. */
function pin(paramId: number, blockKey = 'amp#1', blockLabel = 'Amp 1'): PanelPin {
  return { key: `k${blockKey}:${paramId}`, blockKey, slug: blockKey.split('#')[0]!, instance: 1, effectId: 100, paramId, kind: 'cont', label: `P${paramId}`, blockLabel, views: ['knob'] };
}
const registry = (...pins: PanelPin[]): PanelPinRegistry => Object.fromEntries(pins.map((p) => [p.key, p]));
const control = (p: PanelPin, x = 0, y = 0): BeControl => ({ id: `i.${p.key}`, key: p.key, view: 'knob', x, y, w: 2, h: 2 });
const board = (items: BeItem[]): BeBoard => ({ v: 2, pageOrder: ['Page 1'], page: 'Page 1', boards: { 'Page 1': items } });
const names = (key: string) => (key === 'amp#1' ? 'Amp 1' : key === 'drive#1' ? 'Drive 1' : key === 'delay#1' ? 'Delay 1' : key);
const items = (b: BeBoard) => b.boards['Page 1']!;
const dividers = (b: BeBoard) => items(b).filter((it): it is BeDivider => 'kind' in it && it.kind === 'hdiv');

describe('syncPanelGroups: one labelled group per block', () => {
  it('materializes a full-width labelled divider per block with its pins two per row', () => {
    const a0 = pin(0);
    const a1 = pin(1);
    const a2 = pin(2);
    const b = syncPanelGroups(
      board([control(a0, 0, 0), control(a1, 2, 0), control(a2, 0, 2)]),
      registry(a0, a1, a2),
      {},
      names,
      4
    );
    const ds = dividers(b);
    expect(ds).toHaveLength(1);
    expect(ds[0]).toMatchObject({ id: panelGroupDividerId('amp#1'), kind: 'hdiv', group: 'amp#1', label: 'Amp 1', x: 0, y: 0, w: 4, h: 0 });
    expect(items(b).filter((it) => !('kind' in it))).toEqual([
      expect.objectContaining({ key: a0.key, x: 0, y: 0 }),
      expect.objectContaining({ key: a1.key, x: 2, y: 0 }),
      expect.objectContaining({ key: a2.key, x: 0, y: 2 })
    ]);
  });

  it('is idempotent: a second sync returns the same board object', () => {
    const a0 = pin(0);
    const a1 = pin(1);
    const d0 = pin(0, 'drive#1', 'Drive 1');
    const b = syncPanelGroups(board([control(a1, 0, 0), control(d0, 2, 0), control(a0, 0, 2)]), registry(a0, a1, d0), {}, names, 4);
    expect(dividers(b).map((d) => [d.group, d.label, d.y])).toEqual([
      ['amp#1', 'Amp 1', 0],
      ['drive#1', 'Drive 1', 2]
    ]);
    expect(syncPanelGroups(b, registry(a0, a1, d0), {}, names, 4)).toBe(b);
  });

  it('a block whose last pin is gone loses its divider; a user divider splits a band and is kept', () => {
    const pins = [pin(0), pin(1), pin(2), pin(3)];
    const d0 = pin(0, 'drive#1', 'Drive 1');
    const withUser: BeDivider = { id: 'u1', kind: 'hdiv', x: 0, y: 2, w: 4, h: 0, label: 'Mine' };
    let b = syncPanelGroups(
      board([control(pins[0]!, 0, 0), control(pins[1]!, 2, 0), control(pins[2]!, 0, 2), control(pins[3]!, 2, 2), control(d0, 0, 4), withUser]),
      registry(...pins, d0),
      {},
      names,
      4
    );
    // the user divider keeps its row and splits the amp band into two parts; drive follows the band
    expect(dividers(b).map((d) => [d.group ?? null, d.label, d.y])).toEqual([
      ['amp#1', 'Amp 1', 0],
      [null, 'Mine', 2],
      ['drive#1', 'Drive 1', 4]
    ]);
    expect(syncPanelGroups(b, registry(...pins, d0), {}, names, 4)).toBe(b);
    // drive's pin leaves: its group divider disappears, the rest stays
    b = syncPanelGroups(b, registry(...pins), {}, names, 4);
    expect(dividers(b).map((d) => d.group ?? null)).toEqual(['amp#1', null]);
  });

  it('packs as many 2-cell pins per row as the page holds, spanning the full width', () => {
    const pins = [pin(0), pin(1), pin(2)];
    const rowsAt = (cols: number) =>
      items(syncPanelGroups(board(pins.map((p) => control(p))), registry(...pins), {}, names, cols))
        .filter((it) => !('kind' in it))
        .map((it) => [it.x, it.y]);
    expect(rowsAt(5)).toEqual([
      [0, 0],
      [2, 0],
      [0, 2]
    ]);
    expect(rowsAt(7)).toEqual([
      [0, 0],
      [2, 0],
      [4, 0]
    ]);
    for (const cols of [5, 7]) {
      const b = syncPanelGroups(board(pins.map((p) => control(p))), registry(...pins), {}, names, cols);
      expect(dividers(b)[0]!.w).toBe(cols);
    }
  });

  it('a Quick Build favourite groups by its block, with the pin order kept and favourites after the pins', () => {
    const a1 = pin(1);
    const a0 = pin(0);
    const fav: PanelActionRegistry = { 'sdelay#1': { key: 'sdelay#1', slug: 'delay', instance: 1, label: 'Delay 1' } };
    const b = syncPanelGroups(
      board([control(a1), control({ ...pin(0), key: 'sdelay#1' }), control(a0)]),
      registry(a0, a1),
      fav,
      names,
      4
    );
    const order = items(b)
      .filter((it): it is BeControl => !('kind' in it))
      .map((it) => it.key);
    expect(order.slice(0, 2)).toEqual([a0.key, a1.key]); // parameter order inside the block
    expect(order.at(-1)).toBe('sdelay#1');
    expect(dividers(b).map((d) => [d.group, d.label])).toEqual([
      ['amp#1', 'Amp 1'],
      ['delay#1', 'Delay 1']
    ]);
  });
});

describe('panelBands: the clamp partition', () => {
  it('bands run from a divider row to the row before the next one (auto or user)', () => {
    const b = board([
      { id: 'g1', kind: 'hdiv', x: 0, y: 0, w: 4, h: 0, group: 'amp#1', label: 'Amp 1' },
      control(pin(0), 0, 0),
      control(pin(1), 0, 2),
      { id: 'u1', kind: 'hdiv', x: 0, y: 4, w: 4, h: 0 },
      control(pin(2), 0, 4)
    ]);
    const bands = panelBands(b);
    expect(bands.map((x) => [x.group, x.top, x.bottom])).toEqual([
      ['amp#1', 0, 4],
      [null, 4, 6]
    ]);
  });
});

describe('clampPanelDrag: a control stays inside its band', () => {
  const a0 = pin(0);
  const a1 = pin(1);
  const b = board([
    { id: 'pg:amp#1', kind: 'hdiv', x: 0, y: 0, w: 4, h: 0, group: 'amp#1' },
    control(a0, 0, 0),
    control(a1, 0, 2),
    { id: 'pg:drive#1', kind: 'hdiv', x: 0, y: 4, w: 4, h: 0, group: 'drive#1' },
    control(pin(0, 'drive#1'), 0, 4)
  ]);
  it('allows a spot inside the band and refuses one across the divider', () => {
    expect(clampPanelDrag(b, `i.${a0.key}`, 2, 0, 2, 2)).toEqual({ x: 2, y: 0 }); // inside the amp band
    expect(clampPanelDrag(b, `i.${a0.key}`, 0, 4, 2, 2)).toBeNull(); // into the drive band
    expect(clampPanelDrag(b, `i.${a0.key}`, 0, 3, 2, 2)).toBeNull(); // straddles the divider
  });
  it('a free board (no group dividers) allows everything', () => {
    const free = board([{ id: 'u', kind: 'hdiv', x: 0, y: 0, w: 4, h: 0 }, control(a0, 0, 0)]);
    expect(clampPanelDrag(free, `i.${a0.key}`, 0, 4, 2, 2)).toEqual({ x: 0, y: 4 });
  });
});

describe('movePanelGroup: a group drag reorders whole bands', () => {
  const a0 = pin(0);
  const a1 = pin(1);
  const d0 = pin(0, 'drive#1', 'Drive 1');
  const b = board([
    { id: 'pg:amp#1', kind: 'hdiv', x: 0, y: 0, w: 4, h: 0, group: 'amp#1', label: 'Amp 1' },
    control(a0, 0, 0),
    control(a1, 2, 0),
    { id: 'pg:drive#1', kind: 'hdiv', x: 0, y: 2, w: 4, h: 0, group: 'drive#1', label: 'Drive 1' },
    control(d0, 0, 2)
  ]);
  it('moves the divider with every item of its band', () => {
    const next = movePanelGroup(b, 'drive#1', 0);
    const at = (id: string) => items(next).find((it) => it.id === id)!;
    expect([at('pg:drive#1').y, at(`i.${d0.key}`).y]).toEqual([0, 0]);
    expect([at('pg:amp#1').y, at(`i.${a0.key}`).y, at(`i.${a1.key}`).y]).toEqual([2, 2, 2]);
    expect(panelGroupExtents(next).map((g) => g.key)).toEqual(['drive#1', 'amp#1']);
    expect(movePanelGroup(next, 'drive#1', 0)).toBe(next); // already there: no write
  });
  it('the drop row picks the order', () => {
    expect(groupDropIndex(b, 0)).toBe(0);
    expect(groupDropIndex(b, 3)).toBe(1);
  });
});

describe('syncPanelGroups: user dividers outside every band are kept', () => {
  it('a divider above the first group keeps its row and idempotency', () => {
    const a0 = pin(0);
    const user: BeDivider = { id: 'u0', kind: 'hdiv', x: 0, y: 0, w: 4, h: 0, label: 'Top' };
    const first = syncPanelGroups(board([user, control(a0, 0, 2)]), registry(a0), {}, names, 4);
    expect(dividers(first).map((d) => [d.id, d.label, d.y])).toEqual([
      ['u0', 'Top', 0],
      [panelGroupDividerId('amp#1'), 'Amp 1', 2]
    ]);
    expect(items(first).find((it) => it.id === `i.${a0.key}`)).toMatchObject({ y: 2 });
    // second sync: the same board reference (no ping-pong)
    expect(syncPanelGroups(first, registry(a0), {}, names, 4)).toBe(first);
  });

  it('a divider below the last control keeps its row below the groups, idempotently', () => {
    const a0 = pin(0);
    const user: BeDivider = { id: 'u9', kind: 'hdiv', x: 0, y: 4, w: 4, h: 0, label: 'After' };
    const first = syncPanelGroups(board([control(a0, 0, 0), user]), registry(a0), {}, names, 4);
    expect(dividers(first).map((d) => [d.id, d.label, d.y])).toEqual([
      [panelGroupDividerId('amp#1'), 'Amp 1', 0],
      ['u9', 'After', 4]
    ]);
    expect(syncPanelGroups(first, registry(a0), {}, names, 4)).toBe(first);
  });
});

describe('panelGroups: divider rename and degenerate bands', () => {
  it('an auto divider keeps its user-given label across a width change', () => {
    const a0 = pin(0);
    const b = board([
      { id: panelGroupDividerId('amp#1'), kind: 'hdiv', x: 0, y: 0, w: 4, h: 0, group: 'amp#1', label: 'My Amp' },
      control(a0, 0, 0)
    ]);
    const next = syncPanelGroups(b, registry(a0), {}, names, 6);
    expect(dividers(next)[0]).toMatchObject({ label: 'My Amp', w: 6 });
  });

  it('a band shorter than its tile is "cannot move": the tile keeps its cell instead of freezing', () => {
    const a0 = pin(0);
    const b = board([
      { id: 'pg:amp#1', kind: 'hdiv', x: 0, y: 0, w: 4, h: 0, group: 'amp#1' },
      control(a0, 0, 0),
      // a user divider on the band's first row leaves just one row: a 2-row tile fits nowhere
      { id: 'u1', kind: 'hdiv', x: 0, y: 1, w: 4, h: 0 }
    ]);
    expect(clampPanelDrag(b, `i.${a0.key}`, 2, 1, 2, 2)).toEqual({ x: 0, y: 0 });
    // the pointer path's no-op is its own answer, never an "allowed" one
    expect(panelBandFit(b, `i.${a0.key}`, 2, 1, 2, 2)).toEqual({ kind: 'no-room', x: 0, y: 0 });
  });

  it('a legacy too-short band refuses a size preset instead of letting it resolve out of band', () => {
    const a0 = pin(0);
    const legacy = board([
      { id: 'pg:amp#1', kind: 'hdiv', x: 0, y: 0, w: 4, h: 0, group: 'amp#1' },
      control(a0, 0, 0),
      { id: 'u1', kind: 'hdiv', x: 0, y: 1, w: 4, h: 0 }
    ]);
    const next = sizeItem(legacy, `i.${a0.key}`, 4, 4);
    expect(next.ok).toBe(true);
    expect(items(next.board).find((it) => it.id === `i.${a0.key}`)).toMatchObject({ h: 4 });
    // "no room" is not a validation of the preset's own position: the taller tile would sit in a one-row band
    expect(panelItemStaysInBand(legacy, `i.${a0.key}`, next.board)).toBe(false);
  });

  it('a user divider may not land on a block band first row', () => {
    const b = board([
      { id: 'pg:amp#1', kind: 'hdiv', x: 0, y: 0, w: 4, h: 0, group: 'amp#1' },
      control(pin(0), 0, 0),
      { id: 'pg:drive#1', kind: 'hdiv', x: 0, y: 2, w: 4, h: 0, group: 'drive#1' }
    ]);
    expect(userDividerRowAllowed(b, 1)).toBe(false); // Amp's first row
    expect(userDividerRowAllowed(b, 2)).toBe(true); // the Drive divider's own row
    expect(userDividerRowAllowed(b, 3)).toBe(false); // Drive's first row too
    expect(userDividerRowAllowed(b, 4)).toBe(true);
  });
});

describe('panelItemStaysInBand: size / view presets are clamped like a drag', () => {
  const a0 = pin(0);
  const d0 = pin(0, 'drive#1', 'Drive 1');
  const withDrive = board([
    { id: 'pg:amp#1', kind: 'hdiv', x: 0, y: 0, w: 4, h: 0, group: 'amp#1' },
    control(a0, 0, 0),
    { id: 'pg:drive#1', kind: 'hdiv', x: 0, y: 2, w: 4, h: 0, group: 'drive#1' },
    control(d0, 0, 2)
  ]);

  it('refuses a 4×4 preset that would resolve into the next block band', () => {
    const next = sizeItem(withDrive, `i.${a0.key}`, 4, 4);
    expect(next.ok).toBe(true);
    expect(panelItemStaysInBand(withDrive, `i.${a0.key}`, next.board)).toBe(false);
  });

  it('applies a preset that still fits its own band', () => {
    const tall = board([
      { id: 'pg:amp#1', kind: 'hdiv', x: 0, y: 0, w: 4, h: 0, group: 'amp#1' },
      control(a0, 0, 0),
      { id: 'pg:drive#1', kind: 'hdiv', x: 0, y: 4, w: 4, h: 0, group: 'drive#1' },
      control(d0, 0, 4)
    ]);
    const next = sizeItem(tall, `i.${a0.key}`, 4, 4);
    expect(next.ok).toBe(true);
    expect(panelItemStaysInBand(tall, `i.${a0.key}`, next.board)).toBe(true);
    expect(items(next.board).find((it) => it.id === `i.${a0.key}`)).toMatchObject({ w: 4, h: 4 });
  });
});

describe('the panel never re-syncs under a running gesture', () => {
  const PANEL = readFileSync(new URL('../panels/AxisCustomPanel.svelte', import.meta.url), 'utf8');
  const ENGINE = readFileSync(new URL('../../blockEditor/beArrange.svelte.ts', import.meta.url), 'utf8');
  it('syncGroups and its effect bail out on the arrange busy flag', () => {
    expect(PANEL).toMatch(/a drag owns the board: a dock resize[\s\S]{0,120}if \(arr\.busy\) return;/);
    expect(PANEL).toMatch(/a gesture is running: leave `syncSig`[\s\S]{0,120}if \(arr\.busy\) return;/);
  });
  it('that flag is reactive: busy reads the $state gesture fields, never the private gesture objects', () => {
    const busy = /get busy\(\): boolean \{([\s\S]*?)\}/.exec(ENGINE)?.[1] ?? '';
    expect(busy).toContain('this.drag');
    expect(busy).toContain('this.resizing');
    expect(busy).toContain('this.sizingFixed');
    expect(busy).not.toContain('#'); // a private, non-$state read would not wake the effect
    // the effect relies on it: `panelSyncGuard.runes.test.ts` drives real gestures and asserts the wake-up
    expect(PANEL).toMatch(/`arr\.busy` is REACTIVE/);
  });
  it('the first reflow of a pre-boardGrouped panel writes the flag and says so once', () => {
    expect(PANEL).toMatch(/panel\.state\?\.boardGrouped === undefined/);
    expect(PANEL).toContain('boardGrouped: true');
    expect(PANEL).toContain('Quick Controls: grouped by block — turn it off in Arrange');
  });
});

describe('panelGroupName', () => {
  it('uses the block label, then the favourite name, then the key', () => {
    expect(panelGroupName('amp#1', registry(pin(0)), {})).toBe('Amp 1');
    expect(panelGroupName('delay#1', {}, { 'sdelay#1': { key: 'sdelay#1', slug: 'delay', instance: 1, label: 'Delay 1' } })).toBe('Delay 1');
    expect(panelGroupName('eid:9', {}, {})).toBe('eid:9');
  });
});
