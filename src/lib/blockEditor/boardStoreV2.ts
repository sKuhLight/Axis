// Device-scoped Block Editor persistence v2 (`be2`): keys, tombstones, stored origin and the one-time
// carry-over from the `be1` keys. Pure — the key/value storage is injected, as in boardPersistence.
//
//   axs.be2.<dev>:<slug>@<selId>.Default.<cls>   Default board (one per selection, P4). `selId` is ALWAYS
//                                                `legacySelectionId(variantSig)` — firmware-independent,
//                                                so a served page id that moves with a firmware update never
//                                                orphans the user's board (the served id only lands in
//                                                `origin.base.selection`)
//   axs.be2.<dev>:<slug>.<profile>.<cls>         named / Blank board (shared across selections)
//   axs.be2meta.<dev>:<slug>                     the family's meta, copied from `be1` once (`importedBe1`)
//   axs.be2seed.<dev>:<slug>                     the user's "default for this block type" board
//
// A key holds either a v2 board (with `origin`) or a v3 tombstone (`{v:3, inherit:'device'|'family'}`):
// a tombstone ends the chain and shows the built-in seed (`device`) or the family seed (`family`). Old
// clients reject `v:3` and fall through to their own keys (boardSchema.parseStoredBoard).
//
// The `be1` keys stay read-only: they are the fallback before the family's first write, and that first
// write copies the boards it would have shown into their `be2` keys as `origin:{kind:'unknown'}`. Nothing
// under `be1` is ever modified or deleted. boardPersistence's exports keep their old behaviour — except that
// a deleted profile leaves a `device` tombstone per device class while a `be1` board of that name is still
// readable, so the name cannot come back from the fallback (`be1BoardReadable`).
//
// The module is pure and node-tested (boardStoreV2.test.ts). beState.svelte.ts uses it when its source carries
// a connected device; without one it keeps boardPersistence's `be1` API.

import { sameLayoutVariant } from '../deviceLayoutBoard';
import { isBlockLevelKey, normalizeBoard, type BeBoard, type BeBoardOrigin, type BeView } from './boardModel';
import { parseStoredBoard, parseStoredEntry, parseStoredMeta, type BeTombstone, type StoredBoardEntry } from './boardSchema';
import {
  BLANK_PROFILE,
  boardKey,
  DEFAULT_PROFILE,
  DEVICE_CLASSES,
  hasUserSeed,
  isFamilyMigrated,
  isUntouchedSeed,
  legacyBoardKey,
  legacySingleKey,
  loadMeta,
  metaKey,
  previousSeedInfo,
  seedKey,
  type BeMeta,
  type DeviceClass,
  type KeyValueStore,
  type PreviousSeeds
} from './boardPersistence';

export type { BeBoardOrigin } from './boardModel';

// ── keys ──

const scope = (dev: string, slug: string): string => `${dev}:${slug}`;

/** A board key: the Default board is keyed by the selection, named / Blank profiles are not. */
export function boardKeyV2(dev: string, slug: string, profile: string, cls: DeviceClass, selectionId: string): string {
  const id = profile === DEFAULT_PROFILE ? `@${selectionId}` : '';
  return `axs.be2.${scope(dev, slug)}${id}.${profile}.${cls}`;
}
export const metaKeyV2 = (dev: string, slug: string): string => `axs.be2meta.${scope(dev, slug)}`;
export const seedKeyV2 = (dev: string, slug: string): string => `axs.be2seed.${scope(dev, slug)}`;

const safeGet = (st: KeyValueStore, key: string): string | null => {
  try {
    return st.get(key);
  } catch {
    return null;
  }
};

/** A key holds a tombstone (the chain ends there). */
export const isTombstone = (entry: StoredBoardEntry): entry is BeTombstone => entry.v === 3;

// ── origin ──

/** The origin a user's commit stamps on a custom board. */
export function customOrigin(selection: string, revision: string, engine: 'source' | 'legacy' = 'legacy'): BeBoardOrigin {
  return { kind: 'custom', base: { selection, revision, engine } };
}

// ── selection ids (legacy path) ──

const SELECTED_PAGES_MARKER = '|selected-pages:';
/** `hiddenLayoutControls`' signature of the controls the current values hide (visibility.ts). It is part of
 *  `variantSig` (the board re-seeds when a condition flips) but never of the Default key: a user toggling a
 *  control's visibility must not orphan the board (S4). */
const HIDDEN_SUFFIX_MARKER = '|hide:';

/** cyrb53: a small, deterministic 53-bit string hash (hex). Frozen — stored keys depend on it. */
function cyrb53(str: string, seed = 0): number {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

/** The legacy path's selection id: a digest of the stable part of `variantSig` (family, variant name and
 *  value, the selected page alternatives) — NOT the page / control counts, the editor name or the live
 *  `|hide:` suffix, so a revision that only grows a page — or a user toggling a control's visibility —
 *  keeps the user's Default board. Need not match the codec's digest. */
export function legacySelectionId(variantSig: string): string {
  const hide = variantSig.indexOf(HIDDEN_SUFFIX_MARKER);
  const visible = hide >= 0 ? variantSig.slice(0, hide) : variantSig;
  const at = visible.indexOf(SELECTED_PAGES_MARKER);
  const base = at >= 0 ? visible.slice(0, at) : visible;
  const alternatives = at >= 0 ? visible.slice(at + SELECTED_PAGES_MARKER.length) : '';
  const [family = '', variantName = '', variantValue = ''] = base.split('|');
  return cyrb53(JSON.stringify([family, variantName, variantValue, alternatives])).toString(16);
}

// ── load ──

export type V2BoardSource =
  | 'own'
  | 'desktop'
  | 'tombstone-device'
  | 'tombstone-family'
  | 'be1'
  | 'be1-recognised'
  | 'user-seed'
  | 'seed';

export interface LoadBoardV2Input {
  storage: KeyValueStore;
  dev: string;
  slug: string;
  profile: string;
  cls: DeviceClass;
  /** The Default board's selection id: on the app path always `legacySelectionId(variantSig)` (S5), never the
   *  served `selection.id` (which moves with a firmware update). */
  selectionId: string;
  catalogKeys: Iterable<string>;
  /** The built-in seed of this profile (device layout / curated board, or an empty board for Blank). */
  seed: BeBoard;
  variantSig?: string;
  viewsByKey?: ReadonlyMap<string, readonly BeView[]>;
  /** Recognition of untouched `be1` Default boards, exactly as `loadBoard` takes it. */
  previousSeed?: PreviousSeeds | (() => PreviousSeeds);
  /** Read-only `Default` keys of earlier selections: a board customised before the switch to the legacy
   *  digest is still found. The app passes none (S5); the option stays for the loader's own tests. */
  fallbackSelectionIds?: readonly string[];
  /** Where the pre-profile legacy key lives when it is not in `storage` (as in `loadBoard`). */
  legacyStorage?: KeyValueStore;
}

export interface LoadBoardV2Result {
  board: BeBoard;
  source: V2BoardSource;
  origin: BeBoardOrigin | null;
  /** The storage key the board (or tombstone) came from; '' for the built-in seed. */
  key: string;
}

function readUserSeed(storage: KeyValueStore, dev: string, slug: string, profile: string): { board: BeBoard; key: string } | null {
  if (profile === BLANK_PROFILE) return null;
  const raw2 = safeGet(storage, seedKeyV2(dev, slug));
  if (raw2) {
    const entry = parseStoredEntry(raw2);
    // a `device` tombstone at the family seed means "forgotten": `be1seed` must not resurface
    if (entry && entry.v === 3) return null;
    if (entry) return { board: entry, key: seedKeyV2(dev, slug) };
  }
  const raw1 = safeGet(storage, seedKey(slug));
  const legacy = raw1 ? parseStoredBoard(raw1) : null;
  return legacy ? { board: legacy, key: seedKey(slug) } : null;
}

/** The family has a readable user seed (`be2seed`, else the read-only `be1seed`). A `be2seed` tombstone
 *  counts as "no user seed" and suppresses the `be1seed` fallback. */
export function hasUserSeedV2(storage: KeyValueStore, dev: string, slug: string): boolean {
  const raw = safeGet(storage, seedKeyV2(dev, slug));
  if (raw) {
    const entry = parseStoredEntry(raw);
    if (entry && entry.v === 3) return false;
    if (entry) return true;
  }
  return hasUserSeed(storage, slug);
}

/** Load a board. Chain: the `be2` own-class key → desktop key (then the read-only Default keys of the
 *  fallback selections). A tombstone ends it (`device`: the built-in seed, `family`: the family seed else
 *  the built-in one). Then the read-only `be1` fallback and, while the family is not migrated, the previous
 *  editor's keys — exactly what `loadBoard` shows (named profiles directly, Default only while its
 *  `variantSig` still matches; an untouched previous seed shows the current built-in seed with its page
 *  kept). Then the user seed (`be2seed`, else `be1seed`; a `be2seed` tombstone suppresses `be1seed`) and
 *  the built-in seed. Every board is schema-checked and normalized like `loadBoard`. */
export function loadBoardV2(input: LoadBoardV2Input): LoadBoardV2Result {
  const { storage, dev, slug, profile, cls, selectionId } = input;
  const keys = input.catalogKeys instanceof Set ? (input.catalogKeys as Set<string>) : new Set(input.catalogKeys);
  const isDefault = profile === DEFAULT_PROFILE;
  const sig = input.variantSig ?? input.seed.variantSig ?? '';
  const stamp = (b: BeBoard): BeBoard => (isDefault && sig ? { ...b, variantSig: sig } : b);
  const norm = (b: BeBoard) => normalizeBoard(stamp(b), keys, { viewsByKey: input.viewsByKey, keepKeys: isBlockLevelKey });
  const stale = (b: BeBoard) => isDefault && !!sig && !sameLayoutVariant(b.variantSig, sig);
  const builtIn = (source: V2BoardSource, key: string): LoadBoardV2Result => ({ board: norm(input.seed), source, origin: null, key });
  const familySeed = (key: string): LoadBoardV2Result => {
    const user = readUserSeed(storage, dev, slug, profile);
    return user ? { board: norm(user.board), source: 'tombstone-family', origin: null, key } : builtIn('tombstone-family', key);
  };
  const read = (st: KeyValueStore, key: string): StoredBoardEntry | null => {
    const raw = safeGet(st, key);
    return raw ? parseStoredEntry(raw) : null;
  };
  const fromEntry = (source: V2BoardSource, key: string, entry: StoredBoardEntry): LoadBoardV2Result => {
    if (isTombstone(entry)) return entry.inherit === 'device' ? builtIn('tombstone-device', key) : familySeed(key);
    return { board: norm(entry), source, origin: entry.origin ?? null, key };
  };
  const classKeys = (id: string): [V2BoardSource, string][] => {
    const chain: [V2BoardSource, string][] = [];
    if (cls !== 'desktop') chain.push(['own', boardKeyV2(dev, slug, profile, cls, id)]);
    chain.push(['desktop', boardKeyV2(dev, slug, profile, 'desktop', id)]);
    return chain;
  };

  // 1) the device-scoped keys of the primary selection, then the read-only Default keys of earlier ones
  const selections = isDefault ? [selectionId, ...(input.fallbackSelectionIds ?? []).filter((id) => id && id !== selectionId)] : [selectionId];
  for (const id of selections) {
    for (const [source, key] of classKeys(id)) {
      const entry = read(storage, key);
      if (entry) return fromEntry(source, key, entry);
    }
  }

  // 2) the be1 keys and the previous editor's keys, read-only, exactly as `loadBoard` shows them
  let info: ReturnType<typeof previousSeedInfo> | undefined;
  const seedInfo = () => {
    if (info !== undefined) return info;
    // recognition follows the v2 user-seed rule: a `be2seed` tombstone (forgetDefault) must not be
    // overruled by a leftover `be1seed`
    info = previousSeedInfo({ storage, slug, profile, catalogKeys: keys, seed: input.seed, variantSig: input.variantSig, viewsByKey: input.viewsByKey, previousSeed: input.previousSeed, userSeed: hasUserSeedV2(storage, dev, slug) });
    return info;
  };
  const legacyChain: [V2BoardSource, KeyValueStore, string][] = [];
  if (cls !== 'desktop') legacyChain.push(['be1', storage, boardKey(slug, profile, cls)]);
  legacyChain.push(['be1', storage, boardKey(slug, profile, 'desktop')]);
  if (!isFamilyMigrated(storage, slug)) {
    legacyChain.push(['be1', storage, legacyBoardKey(slug, profile)]);
    // the pre-profile board never carried a variant fingerprint (as in loadBoard)
    if (isDefault) legacyChain.push(['be1', input.legacyStorage ?? storage, legacySingleKey(slug)]);
  }
  for (const [source, st, key] of legacyChain) {
    const b = read(st, key);
    if (!b || isTombstone(b) || stale(b)) continue;
    const board = norm(b);
    if (isUntouchedSeed(board, seedInfo(), keys)) {
      const current = norm(input.seed);
      return { board: current.pageOrder.includes(board.page) ? { ...current, page: board.page } : current, source: 'be1-recognised', origin: null, key };
    }
    return { board, source, origin: b.origin ?? null, key };
  }

  // 3) the seeds
  const user = readUserSeed(storage, dev, slug, profile);
  return user ? { board: norm(user.board), source: 'user-seed', origin: null, key: user.key } : builtIn('seed', '');
}

/** A profile's seed under the `be2` rules: the readable user seed (a `be2seed` tombstone suppresses the
 *  `be1seed` fallback), else the built-in one. Normalized and stamped exactly like `loadSeed`. */
export function loadSeedV2(input: Omit<LoadBoardV2Input, 'cls' | 'selectionId' | 'fallbackSelectionIds' | 'legacyStorage' | 'previousSeed'>): {
  board: BeBoard;
  source: 'user-seed' | 'seed';
} {
  const keys = input.catalogKeys instanceof Set ? (input.catalogKeys as Set<string>) : new Set(input.catalogKeys);
  const sig = input.variantSig ?? input.seed.variantSig ?? '';
  const stamp = (b: BeBoard): BeBoard => (input.profile === DEFAULT_PROFILE && sig ? { ...b, variantSig: sig } : b);
  const norm = (b: BeBoard) => normalizeBoard(stamp(b), keys, { viewsByKey: input.viewsByKey, keepKeys: isBlockLevelKey });
  const user = readUserSeed(input.storage, input.dev, input.slug, input.profile);
  return user ? { board: norm(user.board), source: 'user-seed' } : { board: norm(input.seed), source: 'seed' };
}

// ── the one-time be1 carry-over ──

export interface Be1ImportInput {
  /** Every profile of the family (the meta's names). Defaults to the meta's names; Default is always in. */
  names?: readonly string[];
  catalogKeys: Iterable<string>;
  /** The built-in Default seed (recognition of untouched boards). */
  seed: BeBoard;
  variantSig?: string;
  viewsByKey?: LoadBoardV2Input['viewsByKey'];
  previousSeed?: PreviousSeeds | (() => PreviousSeeds);
}

export interface Be1ImportResult {
  /** The `be2` keys written by the carry-over. */
  copied: string[];
}

/** The migration context: eager, or a thunk that is resolved ONLY when the carry-over actually runs. The
 *  later writes of a migrated family pass a thunk and never build the device seed. */
export type Be1Migration = Be1ImportInput | (() => Be1ImportInput);

const be1Imported = (storage: KeyValueStore, key: string): boolean => {
  const raw = safeGet(storage, key);
  if (!raw) return false;
  try {
    return (JSON.parse(raw) as { importedBe1?: unknown }).importedBe1 === true;
  } catch {
    return false;
  }
};

/** The family's first write: copy the `be1` meta to `be2meta` (`importedBe1: true`) and every unrecognised
 *  `be1` board the chain would show into its `be2` key as `origin:{kind:'unknown'}`. `be1` is never touched.
 *  Idempotent: the marker is checked FIRST, so a thunked context is not resolved (and the device seed not
 *  built) once the family is migrated. */
export function importBe1(storage: KeyValueStore, dev: string, slug: string, selectionId: string, migration: Be1Migration): Be1ImportResult {
  const marker = metaKeyV2(dev, slug);
  if (be1Imported(storage, marker)) return { copied: [] };
  const input = typeof migration === 'function' ? migration() : migration;
  const keys = input.catalogKeys instanceof Set ? (input.catalogKeys as Set<string>) : new Set(input.catalogKeys);
  const meta = loadMeta(storage, slug);
  const names: string[] = [DEFAULT_PROFILE];
  for (const n of input.names ?? meta.names) if (n && !names.includes(n)) names.push(n);
  // the v2 user-seed rule: a `be2seed` tombstone means "forgotten", whatever a leftover `be1seed` says
  const info = previousSeedInfo({ storage, slug, profile: DEFAULT_PROFILE, catalogKeys: keys, seed: input.seed, variantSig: input.variantSig, viewsByKey: input.viewsByKey, previousSeed: input.previousSeed, userSeed: hasUserSeedV2(storage, dev, slug) });
  const stale = (b: BeBoard) => !!input.variantSig && !sameLayoutVariant(b.variantSig, input.variantSig);
  const copied: string[] = [];
  for (const profile of names) {
    for (const cls of DEVICE_CLASSES) {
      const raw = safeGet(storage, boardKey(slug, profile, cls));
      const b = raw ? parseStoredBoard(raw) : null;
      if (!b) continue;
      if (profile === DEFAULT_PROFILE && stale(b)) continue; // the old chain would not show it either
      if (profile === DEFAULT_PROFILE && isUntouchedSeed(normalizeBoard(b, keys, { viewsByKey: input.viewsByKey, keepKeys: isBlockLevelKey }), info, keys)) continue;
      const target = boardKeyV2(dev, slug, profile, cls, selectionId);
      if (safeGet(storage, target) != null) continue; // never overwrite a board already written
      storage.set(target, JSON.stringify({ ...b, origin: { kind: 'unknown' } }));
      copied.push(target);
    }
  }
  storage.set(marker, JSON.stringify({ ...meta, importedBe1: true }));
  return { copied };
}

// ── meta ──

/** Load a family's meta under the `be2` rules: `be2meta` when present and parseable, else today's `be1`
 *  chain (`loadMeta`). Reads only. */
export function loadMetaV2(storage: KeyValueStore, dev: string, slug: string): BeMeta {
  const raw = safeGet(storage, metaKeyV2(dev, slug));
  if (raw && parseStoredMeta(raw)) {
    // reuse loadMeta's tidy-up: present the `be2meta` text as the family's own key
    return loadMeta({ get: (k) => (k === metaKey(slug) ? raw : null), set: () => {} }, slug);
  }
  return loadMeta(storage, slug);
}

export interface MetaV2Ref {
  storage: KeyValueStore;
  dev: string;
  slug: string;
  selectionId: string;
  meta: BeMeta;
  /** The family's first write runs the be1 carry-over; 6b always passes it (as a thunk). */
  migration?: Be1Migration;
}

/** Save a family's meta to `be2meta`, after the one-time `be1` carry-over. `importedBe1` survives every
 *  later meta write — and is only stamped when the carry-over ran now or had run before: a `saveMetaV2`
 *  without a migration must not cancel the carry-over of a family that has not had it yet. */
export function saveMetaV2(input: MetaV2Ref): void {
  const marker = metaKeyV2(input.dev, input.slug);
  if (input.migration) importBe1(input.storage, input.dev, input.slug, input.selectionId, input.migration);
  const imported = be1Imported(input.storage, marker);
  input.storage.set(marker, JSON.stringify({ ...input.meta, migrated: true, ...(imported ? { importedBe1: true } : {}) }));
}

// ── save ──

export interface Be2Ref {
  storage: KeyValueStore;
  dev: string;
  slug: string;
  profile: string;
  cls: DeviceClass;
  /** `selectionId` keys the Default board: always `legacySelectionId(variantSig)` (never the served id). */
  selectionId: string;
  /** The family's first write runs the be1 carry-over; 6b always passes it (as a thunk). */
  migration?: Be1Migration;
}

/** Write a board under its `be2` key. `origin` defaults to the board's own; a commit passes a fresh one. */
export function saveBoardV2(input: Be2Ref & { board: BeBoard; origin?: BeBoardOrigin }): void {
  if (input.migration) importBe1(input.storage, input.dev, input.slug, input.selectionId, input.migration);
  const board = input.origin ? { ...input.board, origin: input.origin } : input.board;
  input.storage.set(boardKeyV2(input.dev, input.slug, input.profile, input.cls, input.selectionId), JSON.stringify(board));
}

/** Write an inheritance tombstone at the class key (`device`: show the built-in seed, `family`: the family
 *  seed). Old clients reject it and fall through to a seed. */
export function saveTombstone(input: Be2Ref & { inherit: 'device' | 'family' }): void {
  if (input.migration) importBe1(input.storage, input.dev, input.slug, input.selectionId, input.migration);
  input.storage.set(boardKeyV2(input.dev, input.slug, input.profile, input.cls, input.selectionId), JSON.stringify({ v: 3, inherit: input.inherit } satisfies BeTombstone));
}

/** Store the user's "default for this block type" board (per device + family, no selection). */
export function saveUserSeedV2(input: { storage: KeyValueStore; dev: string; slug: string; selectionId: string; board: BeBoard; migration?: Be1Migration }): void {
  if (input.migration) importBe1(input.storage, input.dev, input.slug, input.selectionId, input.migration);
  const { variantSig: _sig, origin: _origin, ...rest } = input.board;
  input.storage.set(seedKeyV2(input.dev, input.slug), JSON.stringify(rest));
}

/** Forget the family's user seed: a `device` tombstone at the `be2seed` key. Removing the key would let
 *  `be1seed` resurface through the read-only fallback. */
export function forgetUserSeedV2(input: { storage: KeyValueStore; dev: string; slug: string; selectionId: string; migration?: Be1Migration }): void {
  if (input.migration) importBe1(input.storage, input.dev, input.slug, input.selectionId, input.migration);
  input.storage.set(seedKeyV2(input.dev, input.slug), JSON.stringify({ v: 3, inherit: 'device' } satisfies BeTombstone));
}

// ── deleted profiles ──

/** True while a deleted profile could still be read from the read-only chain: a `be1` board of its name on any
 *  device class (the chain falls back to the desktop board, so one class's board serves them all), or the
 *  previous editor's `surface3` board. Such a name must leave a tombstone at every `be2` class key (S7) —
 *  removing the key would let the deleted board resurface as soon as a new profile reuses the name. */
export function be1BoardReadable(storage: KeyValueStore, slug: string, profile: string): boolean {
  const keys = DEVICE_CLASSES.map((cls) => boardKey(slug, profile, cls));
  keys.push(legacyBoardKey(slug, profile));
  for (const key of keys) {
    const raw = safeGet(storage, key);
    if (raw && parseStoredBoard(raw)) return true;
  }
  return false;
}
