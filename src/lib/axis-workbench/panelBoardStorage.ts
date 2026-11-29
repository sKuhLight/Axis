// The Quick Controls panel's board storage (M11 B1): the board lives in `panel.state.board`, behind the
// `BeStorage` interface `BeState` already uses. The panel has one profile, one device class and no seed, so the
// adapter maps exactly the board key onto that field; `BeState`'s meta/seed writes are absorbed (persisting
// them would re-migrate the family on every pin) and its meta/seed reads answer "not set". Pure enough for
// node tests: the caller passes a `panel.state` port (read + write through the workbench controller).
import { emptyBoard, type BeSource, type BeStorage } from '../blockEditor/beState.svelte';
import { boardKey, DEFAULT_PROFILE } from '../blockEditor/boardPersistence';
import type { BeBoard } from '../blockEditor/boardModel';
import type { BeCtl } from '../blockEditor/catalog';

/** The panel board's device class (one board for every device). */
export const PANEL_BOARD_CLASS = 'desktop' as const;
/** The panel board's single profile. */
export const PANEL_BOARD_PROFILE = DEFAULT_PROFILE;
/** The board a panel starts from (one empty page). */
export const panelBoardSeed = emptyBoard;
/** A panel's board family (`qc:<panelId>`): one slug per panel, so panels never share a board. */
export const panelBoardSlug = (panelId: string): string => `qc:${panelId}`;

/** The panel's persisted state: `read` returns it, `write` persists a replacement (`panel.state`). */
export interface PanelStatePort {
  read(): Record<string, unknown> | undefined;
  write(next: Record<string, unknown>): void;
}

export interface PanelBoardStorage {
  /** The panel's board family. */
  slug: string;
  /** The one storage key the board lives under. */
  key: string;
  storage: BeStorage;
  /** The board last read or written through this adapter. */
  board(): BeBoard | null;
}

/** Wrap `panel.state` as the `BeStorage` a `BeState` uses: board key <-> `state.board`, everything else inert. */
export function createPanelBoardStorage(port: PanelStatePort, panelId: string): PanelBoardStorage {
  const slug = panelBoardSlug(panelId);
  const key = boardKey(slug, PANEL_BOARD_PROFILE, PANEL_BOARD_CLASS);
  let last: BeBoard | null = null;
  const read = (): Record<string, unknown> => port.read() ?? {};
  const current = (): BeBoard | null => {
    const raw = read().board;
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as unknown as BeBoard) : null;
  };
  const storage: BeStorage = {
    get: (k) => {
      if (k !== key) return null; // meta, seed, another profile / device class: not stored by the panel
      const board = current();
      last = board;
      return board ? JSON.stringify(board) : null;
    },
    set: (k, value) => {
      // Absorbed: the meta marks the family "migrated" and the seed is a user default, neither of which a
      // panel has; persisting them would make every pin look like a legacy migration.
      if (k !== key) return;
      try {
        last = JSON.parse(value) as BeBoard;
      } catch {
        return;
      }
      port.write({ ...read(), board: last });
    },
    remove: (k) => {
      if (k !== key) return;
      const next = { ...read() };
      delete next.board;
      port.write(next);
      last = null;
    }
  };
  return { slug, key, storage, board: () => last };
}

/**
 * The panel board's `BeState` source: one family per panel, the synthetic catalog, a constant variant
 * fingerprint (a pin arriving never re-seeds) and the empty board seed. `deviceClass` must stay the panel's own
 * class: the storage maps exactly the desktop board key, so any other class would be inert by construction.
 */
export function panelBoardSource(panelId: string, catalog: readonly BeCtl[], rev = 0): BeSource {
  return {
    slug: panelBoardSlug(panelId),
    deviceClass: PANEL_BOARD_CLASS,
    catalog,
    variantSig: 'axis-quick-controls',
    deviceSeed: panelBoardSeed,
    rev
  };
}
