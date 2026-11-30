/**
 * Inline rename of a name a widget shows (preset / active scene). Shared by the workbench widgets and
 * the monolith TopBar: this owns the edit state, the caller owns the editor call.
 *
 * Pure and node-testable — no DOM, no editor import. The widget binds `state.draft`, feeds keys through
 * `commitRename` / `cancelRename`, and writes only when `name` is non-null.
 *
 * Two deliberate policies:
 * - Empty draft: the widgets treat it as "no write" (a name cannot be cleared from a widget). The
 *   monolith TopBar keeps its long-standing ability to CLEAR a scene name with an empty draft and
 *   bypasses this module's null for that one case on purpose — do not "unify" it.
 * - Scene target: a scene rename captures the scene index at start (`targetUnchanged`); the active scene
 *   can move under the open input (footswitch, poll), and the old name must not land on the new scene.
 */
export interface InlineRenameState {
  /** True between start and commit/cancel. */
  editing: boolean;
  /** The value the edit started from (trimmed): the "unchanged" comparison base. */
  original: string;
  /** What the input shows (the widget binds this). */
  draft: string;
}

/** A finished edit. */
export const IDLE_RENAME: InlineRenameState = { editing: false, original: '', draft: '' };

/** A FRESH idle state per editor: `$state(IDLE_RENAME)` in two places would share one mutable object. */
export function createRenameState(): InlineRenameState {
  return { ...IDLE_RENAME };
}

/** Begin an edit, pre-filled with the current value (trimmed; `null` / `undefined` = empty). */
export function startRename(value: string | null | undefined): InlineRenameState {
  const original = (value ?? '').trim();
  return { editing: true, original, draft: original };
}

/**
 * Finish an edit: the trimmed draft when it is non-empty and differs from the start value, else null
 * (nothing to write). Committing an already-finished state is a no-op, so the blur that follows an
 * Enter or Escape never writes twice.
 */
export function commitRename(state: InlineRenameState, draft: string): { state: InlineRenameState; name: string | null } {
  if (!state.editing) return { state, name: null };
  const next = draft.trim();
  const name = next && next !== state.original ? next : null;
  return { state: IDLE_RENAME, name };
}

/** Escape: back to idle without a write; the blur that follows commits nothing. */
export function cancelRename(state: InlineRenameState): InlineRenameState {
  return state.editing ? IDLE_RENAME : state;
}

/** True when the scene captured at start is still the active one (a null capture never matches). */
export function targetUnchanged(captured: number | null, current: number): boolean {
  return captured != null && captured === current;
}
