// Block Editor header: the pure decisions behind BeHeader — when the header breaks into two rows, what
// fits at a given editor width, the type chip's texts and the block-state segments (Engaged | Bypass mode |
// Scene Ignore: labels, availability with its reason, the Bypass mode menu). Pure (headerModel.test.ts).

import type { WorkbenchMenuItem } from '../workbench';
import type { BlockState, BypassModeOption } from '../types';
import { formatBypassModeLabel } from '../blockState';
import type { BeNav } from './boardGeometry';

/** With the top navigation the header is never one row below this, even
 *  when the parts would just fit: the page tabs need room to show more than a tab or two. */
export const HEADER_ONE_ROW_MIN_W = 940;
/** Below this "Scene Ignore" reads "Ignore" and "Bypass: Thru" reads "Thru". */
export const HEADER_NARROW_W = 720;
/** Below this "Engaged" / "Bypassed" read "On" / "Byp", the chip drops its sub line and the Bypass mode
 *  control moves into ⋯ (a phone keeps chip · Engaged | Ignore · ⋯ on one row with 40 px targets). */
export const HEADER_TINY_W = 470;
/** Below this (a 360 px phone) the state segments and the chip tighten further, so chip · state · ⋯ keep
 *  sharing row one with their 40 px targets. */
export const HEADER_XS_W = 380;

/** Widths (px) of the header parts on one row, at their widest (BeHeader's CSS): the chip at its cap
 *  (a long cab summary), the state group reading "Bypassed | Bypass: Mute FX Out ▾ |
 *  Scene Ignore" (the Bypass mode label is capped, `.be-bm-txt`), the ⋯ and ✕ buttons, the smallest share
 *  of the tabs and of the spacer, the gaps and the padding. */
export const HEADER_PARTS = {
  pad: 24,
  gap: 8,
  chip: 392,
  state: 350,
  more: 36,
  end: 36,
  tabsMin: 160,
  spacerMin: 8
} as const;
/** The ⋯ and ✕ buttons with touch targets (phone and tablet: 40 px). */
export const TOUCH_BUTTON_W = 40;
/** The chip's smallest width beside the state group on row one (BeHeader `.two .be-chip`). */
export const CHIP_ROW_MIN_W = 132;
/** The chip with a readable type name beside the glyph, the search mark and "CH A" (about eight characters):
 *  the Bypass mode control only stays in the header while the chip keeps this much (at 132 px the name is
 *  cut to one letter). A cab's compact slot chip (glyph · 1 · bank / name · 2 · bank / name) fits in the
 *  same budget and is never wider. */
export const CHIP_READABLE_W = 172;
/** The state group at its widest on a narrow editor: "Bypassed | Mute FX Out ▾ | Ignore" (measured 264 px;
 *  40 px touch segments are narrower than their labels). */
export const STATE_NARROW_W = 270;

/** The chip width that keeps a readable name: a cab's two compact slot buttons (glyph · 1 · bank / name ·
 *  2 · bank / name · CH) fit in this budget too, so they never widen the reserved row. */
export function chipReadableWidth(): number {
  return CHIP_READABLE_W;
}

const buttonW = (touch: boolean | undefined, w: number) => (touch ? TOUCH_BUTTON_W : w);

/** Narrowest editor that holds the header on one row without wrapping: a readable type chip and icon search.
 *  With the side navigation there are no tabs; a close button (monolith) adds itself; touch targets (phone,
 *  tablet) widen ⋯ and ✕. A cab's slot buttons ride inside the chip, which is the elastic part: the slot
 *  names hide below `HEADER_NARROW_W` and the chip shrinks, so they never raise this threshold above a
 *  plain block's. */
export function oneRowMinWidth(o: { nav: BeNav; hasEnd?: boolean; touch?: boolean; cabSlots?: boolean }): number {
  const p = HEADER_PARTS;
  const row = (state: number): number => {
    // A cab's slot buttons ride INSIDE the one compact chip; the chip shrinks (down to its 172 px readable
    // width) and the slot names hide below HEADER_NARROW_W, so a cab wraps no earlier than the same header
    // without slots. `cabSlots` stays on the options for the call sites that ask.
    let w = p.pad + CHIP_READABLE_W + p.gap + p.spacerMin + p.gap + buttonW(o.touch, p.more) + p.gap + state + p.gap + buttonW(o.touch, p.more);
    if (o.hasEnd) w += p.gap + buttonW(o.touch, p.end);
    return o.nav === 'top' ? Math.max(HEADER_ONE_ROW_MIN_W, w + p.gap + p.tabsMin) : w;
  };
  // Below HEADER_NARROW_W the state group reads its short labels (STATE_NARROW_W), so the one-row decision
  // must be made on that narrower budget. (The narrow budget is itself < HEADER_NARROW_W here, so it is the
  // threshold.)
  const narrow = row(STATE_NARROW_W);
  return narrow < HEADER_NARROW_W ? narrow : row(p.state);
}

/** Rows of the header for an editor width: one row from `oneRowMinWidth`, two below it. An unmeasured
 *  editor (width 0) gets two rows, which never overflow. `cabSlots` = the block's two cab slot buttons. */
export function headerRows(width: number, nav: BeNav, hasEnd = false, touch = false, cabSlots = false): 1 | 2 {
  if (!(width > 0)) return 2;
  return width >= oneRowMinWidth({ nav, hasEnd, touch, cabSlots }) ? 1 : 2;
}

/** The header's parts, in document (= visual and Tab) order. */
export type HeaderPart = 'chip' | 'tabs' | 'spA' | 'spB' | 'actions' | 'end' | 'break' | 'breakEnd';

/** Document order follows the visual rows. Search, state and options share one actions group;
 *  compact headers put the full-width centered navigation on a second row. */
export function headerOrder(o: { rows: 1 | 2; block: boolean; tabs: boolean; end: boolean; tiny: boolean }): HeaderPart[] {
  const tabs: HeaderPart[] = o.tabs ? ['tabs'] : [];
  if (!o.block) return [...tabs, 'spB', 'actions'];
  const end: HeaderPart[] = o.end ? ['end'] : [];
  if (o.rows === 1) return ['chip', ...(o.tabs ? tabs : ['spB' as const]), 'actions', ...end];
  if (o.tiny && o.end) return ['chip', 'spA', 'end', 'breakEnd', 'spB', 'actions', 'break', ...tabs];
  return ['chip', 'spA', 'actions', ...end, ...(o.tabs ? ['break' as const, ...tabs] : [])];
}

/** Width of the ⋯ menu's anchor box: the workbench ContextMenu opens an anchored menu at its anchor's
 *  left edge with this fixed width (`.aw-context-menu.anchored`), so an anchor this wide whose right
 *  edge is the trigger's right edge right-aligns the menu to the trigger. Keep in step with it. */
export const MORE_MENU_W = 268;

export interface HeaderFit {
  narrow: boolean;
  tiny: boolean;
  xs: boolean;
}

/** What fits at an editor width (an unmeasured editor gets the full look). */
export function headerFit(width: number): HeaderFit {
  const w = width > 0 ? width : Infinity;
  return { narrow: w < HEADER_NARROW_W, tiny: w < HEADER_TINY_W, xs: w < HEADER_XS_W };
}

/** Labels of the Engaged and Scene Ignore segments at an editor width (the Bypass mode control's label:
 *  `bypassModeText`). */
export function stateLabels(width: number, bypassed: boolean): { engaged: string; scene: string } {
  const fit = headerFit(width);
  return {
    engaged: bypassed ? (fit.tiny ? 'Byp' : 'Bypassed') : fit.tiny ? 'On' : 'Engaged',
    scene: fit.narrow ? 'Ignore' : 'Scene Ignore'
  };
}

// ── block state: Scene Ignore + Bypass Mode (per channel, from the device) ──

/** What the header knows to decide the Scene Ignore / Bypass mode controls. */
export interface BlockStateInput {
  /** The surface can write device block state (false: an offline surface, e.g. the preset converter). */
  live: boolean;
  /** caps.blockState: true / false, undefined when the server does not say (an older ForgeFX). */
  cap: boolean | undefined;
  /** Device name for "Not available on …". */
  device: string | null | undefined;
  /** Parameter read of the open block. */
  status: 'loading' | 'ready' | 'error' | 'nopack';
  /** The block's Scene Ignore + Bypass Mode, values live (blockState.ts `liveBlockState`). */
  state: BlockState | null | undefined;
  /** The state was read on another channel than the active one (a channel switch / scene change whose
   *  re-read is pending): shown, not writable. */
  stale?: boolean;
  /** Active channel letter (both params are per channel); absent when the block has no channels. */
  channel: string | null | undefined;
}

export interface SceneIgnoreView {
  /** The segment toggles (else it shows `reason` and does nothing). */
  enabled: boolean;
  /** Waiting for the block's re-read: the last state stays on show (no flicker), only disabled. */
  pending: boolean;
  /** Scene Ignore is ON on the active channel (`aria-pressed`). */
  on: boolean;
  paramId: number | null;
  title: string;
  reason: string | null;
}

export interface BypassModeView {
  enabled: boolean;
  /** Waiting for the block's re-read: the last mode, label and muted mark stay on show, only disabled. */
  pending: boolean;
  paramId: number | null;
  /** Current mode (ordinal), null when not available. */
  value: number | null;
  /** The block's own modes, labels as shown (`formatBypassModeLabel`). */
  options: BypassModeOption[];
  /** The current mode's label as shown ("Thru", "Mute FX Out"); '' when not available. */
  label: string;
  /** The current mode silences the block while it is bypassed (the muted indicator). */
  muting: boolean;
  title: string;
  reason: string | null;
}

export interface BlockStateView {
  scene: SceneIgnoreView;
  bypassMode: BypassModeView;
}

export { formatBypassModeLabel };

const READING = 'Reading the block…';
const READ_ERROR = "Couldn't read this block";

/** Why neither control can be used at all, whatever the block holds, or null. */
function hardReason(i: BlockStateInput): string | null {
  if (!i.live) return 'Not available offline';
  if (i.cap === undefined) return 'Needs a newer ForgeFX server';
  if (i.cap === false) return `Not available on ${i.device?.trim() || 'this device'}`;
  if (i.status === 'error' || i.state?.readError) return READ_ERROR;
  if (i.status === 'nopack') return 'This block has no parameters';
  return null;
}

/** The Scene Ignore segment and the Bypass mode control: availability (a reason when not), state, texts.
 *  While the open block is re-read (`status: 'loading'`) or its state belongs to another channel (`stale`)
 *  the last state stays on show, disabled with "Reading the block…" — no flicker, no width jump. */
export function blockStateView(i: BlockStateInput): BlockStateView {
  const hard = hardReason(i);
  const pending = !hard && (i.status === 'loading' || !!i.stale);
  const ch = i.channel ? ` · channel ${i.channel}` : '';
  const st = hard ? null : (i.state ?? null);
  // before the first read of a block there is nothing to show yet: reading, not "has none"
  const none = (what: string) => (pending && !i.state ? READING : `This block has no ${what}`);

  const si = st?.sceneIgnore ?? null;
  let scene: SceneIgnoreView;
  if (hard || !si) {
    const reason = hard ?? none('Scene Ignore');
    scene = { enabled: false, pending: !hard && reason === READING, on: false, paramId: si?.paramId ?? null, title: `Scene Ignore — ${reason}`, reason };
  } else if (pending) {
    scene = { enabled: false, pending: true, on: si.value === 1, paramId: si.paramId, title: `Scene Ignore — ${READING}`, reason: READING };
  } else if (!si.supported) {
    const reason = si.reason || 'Not supported by this firmware';
    scene = { enabled: false, pending: false, on: false, paramId: si.paramId, title: `Scene Ignore — ${reason}`, reason };
  } else {
    scene = {
      enabled: true,
      pending: false,
      on: si.value === 1,
      paramId: si.paramId,
      title: `Scene Ignore${ch} — this block keeps its state on scene changes`,
      reason: null
    };
  }

  const bm = st?.bypassMode ?? null;
  let bypassMode: BypassModeView;
  if (hard || !bm) {
    const reason = hard ?? none('bypass mode');
    bypassMode = {
      enabled: false,
      pending: !hard && reason === READING,
      paramId: bm?.paramId ?? null,
      value: null,
      options: [],
      label: '',
      muting: false,
      title: `Bypass mode — ${reason}`,
      reason
    };
  } else {
    const options = bm.options.map((o) => ({ ...o, label: formatBypassModeLabel(o.label, o.value) }));
    const cur = options.find((o) => o.value === bm.value) ?? null;
    const label = cur?.label ?? formatBypassModeLabel('', bm.value);
    const muting = !!cur?.muting;
    bypassMode = {
      enabled: !pending,
      pending,
      paramId: bm.paramId,
      value: bm.value,
      options,
      label,
      muting,
      title: pending ? `Bypass mode: ${label} — ${READING}` : `Bypass mode${ch}: ${label} — what this block does while bypassed${muting ? ' (it mutes)' : ''}`,
      reason: pending ? READING : null
    };
  }
  return { scene, bypassMode };
}

/** Text of the Bypass mode control at an editor width: "Bypass: Thru", "Thru" on a narrow editor (also
 *  while a re-read is pending), and "Bypass mode" when there is no mode to show. */
export function bypassModeText(view: BypassModeView, width: number): string {
  if (!view.label) return 'Bypass mode';
  return headerFit(width).narrow ? view.label : `Bypass: ${view.label}`;
}

/** The Bypass mode control lives in ⋯ instead of the header: on a phone-width editor (below
 *  `HEADER_TINY_W`), and wherever a readable chip · the widest narrow state group · ⋯ (· ✕) would no
 *  longer share row one: 534 px (touch 538; with ✕ 578, touch + ✕ 582). A cab's compact slot chip shares
 *  the readable-chip budget, so it moves the control into ⋯ at the same widths (the chip shrinks first).
 *  The same widths BeHeader and BeSurface both read (the header's own). */
export function bypassModeInMenu(width: number, o: { hasEnd?: boolean; touch?: boolean; cabSlots?: boolean } = {}): boolean {
  if (!(width > 0)) return false; // unmeasured: the full look
  if (headerFit(width).tiny) return true;
  const p = HEADER_PARTS;
  const row =
    p.pad + chipReadableWidth() + p.gap + p.spacerMin + p.gap + STATE_NARROW_W + p.gap + buttonW(o.touch, p.more) + (o.hasEnd ? p.gap + buttonW(o.touch, p.end) : 0);
  return width < row;
}

/** Rows of the Bypass mode menu: a header naming the channel, then one radio row per mode (the muting ones
 *  hinted "mutes"). Every row carries a `be-bm` class (`be-bm-head`, `be-bm-opt`), the option rows also
 *  `be-bm-<value>`. */
export function bypassModeMenu(view: BypassModeView, channel: string | null | undefined, pick: (value: number) => void): WorkbenchMenuItem[] {
  if (!view.enabled) return [];
  const out: WorkbenchMenuItem[] = [
    { id: 'bm-head', kind: 'header', label: channel ? `Bypass mode · channel ${channel}` : 'Bypass mode', className: 'be-bm be-bm-head', run: () => {} }
  ];
  for (const o of view.options) {
    out.push({
      id: `bm:${o.value}`,
      kind: 'radio',
      label: o.label,
      hint: o.muting ? 'mutes' : undefined,
      checked: o.value === view.value,
      className: `be-bm be-bm-opt be-bm-${o.value}${o.muting ? ' muting' : ''}`,
      run: () => pick(o.value)
    });
  }
  return out;
}

export const CHANNELS = ['A', 'B', 'C', 'D'] as const;

export interface TypeChipInput {
  /** Short family name of the block (e.g. "Amp"); a cab's identity line (the slot names have their own row). */
  family: string;
  /** Current model name (blocks with a type). */
  typeName: string | null | undefined;
  /** The block's parameter pack; without one the type cannot be changed. */
  pack: string | null | undefined;
  isCab: boolean;
  /** What the cab slots hold (cab blocks) — the identity chip's tooltip, never its name. */
  cabSummary: string | null | undefined;
  /** Active channel letter; absent when the block has no channels. */
  channel: string | null | undefined;
}

export interface TypeChip {
  /** Small line above the name. */
  sub: string;
  /** The type name, or the cab's family (its slot row carries the IR names). */
  name: string;
  /** Tooltip of the name button. */
  title: string;
  /** What a click on the name opens: the model palette, the cab picker, or nothing. */
  action: 'retype' | 'cab' | null;
  /** Channel letter shown in the chip; null when the block has no channels. */
  channel: string | null;
}

/** Texts and behaviour of the type chip (glyph + type name or cab identity + channel letter). */
export function typeChip(i: TypeChipInput): TypeChip {
  const channel = i.pack && i.channel ? i.channel : null;
  if (i.isCab) {
    // One element: glyph + the inline slot buttons, then the channel control (BeHeader). BeHeader renders
    // the glyph only for a cab (the slot buttons own the names), so `sub` / `name` are never shown.
    return { sub: 'Cab IR · DynaCab', name: i.family || 'Cabinet', title: i.cabSummary ? `Cabinet — ${i.cabSummary}` : 'Cabinet — choose the IRs in the slots', action: null, channel };
  }
  return {
    sub: `${i.family} · type`,
    name: i.typeName || i.pack || '—',
    title: i.pack ? 'Change type — search models' : 'This block has no models to pick from',
    action: i.pack ? 'retype' : null,
    channel
  };
}

/** What a cab slot holds, from the served cab state (nothing known yet = undefined). */
export interface CabSlotInput {
  slot: number;
  /** The full label (`FACTORY 1 4x12 Green`, `Empty`): the slot button's title and aria. */
  label: string;
  /** Small caption above the name: the bank in legacy mode, `DYNACAB` in DynaCab mode. */
  bank?: string;
  /** The IR / DynaCab name (`#N` for an unnamed IR, `Empty` when the slot is unserved). */
  name: string;
}

/** The full label of one served cab slot (the slot button's title and aria). */
export const cabSlotName = (slot: CabSlotInput | undefined, empty = 'Empty'): string => slot?.label?.trim() || empty;

/** What the Block Editor shell hands the surface for a grid block's header: the type chip's data and the
 *  block actions (the virtual-effect screens pass none and get the compact row instead). */
export interface BeBlockChrome {  glyph: string;
  /** CSS background / border colour of the glyph tile (category tint). */
  glyphBg: string;
  glyphBorder: string;
  /** Short family name ("Amp"); also the name in "Save as default for …". */
  family: string;
  typeName: string | null | undefined;
  pack: string | null | undefined;
  isCab: boolean;
  cabSummary: string | null | undefined;
  /** Active channel letter; absent when the block has no channels. */
  channel: string | null | undefined;
  bypassed: boolean;
  /** Scene Ignore + Bypass mode of the active channel (`blockStateView`). */
  blockState: BlockStateView;
  /** The cab slots' current contents (cab blocks): the two compact inline slot buttons. */
  cabSlots?: readonly CabSlotInput[] | null;
  /** Open the model palette (retype) or the cab picker (slot 0). */
  onType: () => void;
  /** Open the cab picker on a slot (the inline slot pickers). */
  onCab?: (slot: 0 | 1) => void;
  onChannel: (ch: string) => void;
  onBypass: () => void;
  /** Set Scene Ignore of the active channel. */
  onSceneIgnore: (on: boolean) => void;
  /** Set the bypass mode (an option value of `blockState.bypassMode`). */
  onBypassMode: (value: number) => void;
  onRemove: () => void;
}
