/**
 * Axis overlay registry — the single owner of "which modal/overlay is open" and of the
 * Escape-key priority order.
 *
 * Before this module, every dialog gated on its own boolean `$state` flag (mostly on the
 * `editor` singleton) and Escape priority was a hand-ordered `else if` chain in
 * `src/routes/+page.svelte`. Adding a dialog meant editing three files and silently
 * reshuffling everyone else's priority.
 *
 * Now:
 *   - `overlays.open(id)` / `close(id)` / `toggle(id)` / `isOpen(id)` drive the overlays
 *     whose state the registry owns directly (the ones that were plain booleans).
 *   - Overlays whose open-state genuinely lives elsewhere (the tuner is device-synced, the
 *     converter flow carries a whole state machine) register a {@link OverlayDelegate} via
 *     `src/lib/overlay/overlayRegistrations.ts` so the registry can still read/close them.
 *   - `overlays.escape()` closes the single highest-priority open overlay. `+page.svelte`
 *     calls it instead of running a chain.
 *
 * The priority order in {@link ESCAPE_ORDER} reproduces the historical `+page.svelte` chain
 * exactly — do not reorder it without matching intent.
 */

export type OverlayId =
  | 'tuner'
  | 'history'
  | 'cabPicker'
  | 'palette'
  | 'quickBuild'
  | 'convert'
  | 'presetPicker'
  | 'presetSearch'
  | 'presetTemplates'
  | 'presetTemplateSave'
  | 'linkArm'
  | 'blockEditor'
  | 'tapTempo'
  | 'metronome'
  | 'shortcuts'
  | 'deviceTools'
  | 'axisHub'
  | 'consentPrompt'
  | 'reportPrompt';

/**
 * Escape precedence — lower closes first. Entries 0–100 mirror, in order, the historical
 * `onKey` `else if` chain in `src/routes/+page.svelte`
 * (tuner → history → cabPicker → palette → quickBuild → convert → presetPicker →
 * presetSearch → linkArm → blockEditor). Entries 200+ (`deviceTools`, `axisHub`) were never
 * part of that chain; they sit lowest so an open chain overlay always wins. The app-added
 * overlays — `tapTempo` (110) and `shortcuts` (120) — have no historical slot; they close
 * after every chain overlay, so Escape dismisses a real dialog before them. Of these,
 * `deviceTools` remains non-dismissible by Escape; `axisHub` closes on Escape like a normal
 * dialog.
 *
 * The order is applied within two layers — see {@link SHELL_OVERLAYS}: every open dialog
 * comes before every open in-shell overlay, whatever their numbers.
 */
const ESCAPE_ORDER: Record<OverlayId, number> = {
  consentPrompt: -20,
  reportPrompt: -10,
  tuner: 0,
  history: 10,
  cabPicker: 20,
  palette: 30,
  quickBuild: 40,
  convert: 60,
  presetPicker: 70,
  presetSearch: 80,
  presetTemplates: 85,
  presetTemplateSave: 86,
  linkArm: 90,
  blockEditor: 100,
  tapTempo: 110,
  metronome: 115,
  shortcuts: 120,
  deviceTools: 200,
  axisHub: 220
};

/**
 * Overlays that live inside the workbench shell — the Quick Build sidecar, the tap-to-connect
 * mode and the block-editor panel — rather than in a `Dialog`. Every `Dialog` renders above the
 * whole shell, so while any dialog is open these yield Escape, "top" and the focus trap to it,
 * whatever their {@link ESCAPE_ORDER} slot. Without this, a dialog opened while a block was being
 * edited (the metronome, tap tempo, the shortcut sheet…) was not "top": Escape closed the panel
 * hidden behind it and its focus trap stayed off, leaving keys with the focused grid. Within each
 * layer the historical order is unchanged.
 */
const SHELL_OVERLAYS = new Set<OverlayId>(['quickBuild', 'linkArm', 'blockEditor']);
const SHELL_LAYER = 1000;
const rank = (id: OverlayId): number => ESCAPE_ORDER[id] + (SHELL_OVERLAYS.has(id) ? SHELL_LAYER : 0);

const ESCAPE_DISABLED = new Set<OverlayId>(['deviceTools', 'consentPrompt']);
const ESCAPE_BLOCKING = new Set<OverlayId>(['consentPrompt']);

const OVERLAY_IDS = Object.keys(ESCAPE_ORDER) as OverlayId[];
const STACK_ORDER = [...OVERLAY_IDS].sort((a, b) => rank(a) - rank(b));

/**
 * An overlay whose open-state is not a registry-owned boolean. `isOpen`/`close` bridge to
 * wherever the state actually lives (a domain store, the editor singleton). Registered from
 * `overlayRegistrations.ts` so this module imports no app code.
 */
export interface OverlayDelegate {
  isOpen: () => boolean;
  close: () => void;
  /** Whether Escape should close it. Defaults to true. */
  escDismiss?: boolean;
  /** Whether a non-dismissible overlay consumes Escape instead of yielding to overlays behind it. */
  escBlock?: boolean;
}

class OverlayRegistry {
  /** Open-state for the overlays the registry owns outright (former plain booleans). */
  #owned = $state<Partial<Record<OverlayId, boolean>>>({});
  /** Bridges to overlays whose state lives elsewhere. */
  #delegates = new Map<OverlayId, OverlayDelegate>();
  #closeEffects = new Map<OverlayId, () => void>();

  /** Wire an overlay whose state lives outside the registry. Called once at boot. */
  register(id: OverlayId, delegate: OverlayDelegate): void {
    this.#delegates.set(id, delegate);
  }

  /** Register cleanup that must run regardless of which UI path closes an owned overlay. */
  onClose(id: OverlayId, effect: () => void): void {
    this.#closeEffects.set(id, effect);
  }

  /** Test-only: drop all registrations and owned state. */
  _resetForTest(): void {
    this.#delegates.clear();
    this.#closeEffects.clear();
    this.#owned = {};
  }

  isOpen(id: OverlayId): boolean {
    const d = this.#delegates.get(id);
    return d ? d.isOpen() : this.#owned[id] === true;
  }

  /** True when any overlay at all is open. */
  get anyOpen(): boolean {
    return OVERLAY_IDS.some((id) => this.isOpen(id));
  }

  open(id: OverlayId): void {
    if (this.#delegates.has(id)) {
      throw new Error(`overlays.open('${id}'): '${id}' is delegate-backed — open it through its own store`);
    }
    this.#owned[id] = true;
  }

  close(id: OverlayId): void {
    const d = this.#delegates.get(id);
    if (d) {
      if (d.isOpen()) {
        d.close();
        this.#closeEffects.get(id)?.();
      }
      return;
    }
    const wasOpen = this.#owned[id] === true;
    this.#owned[id] = false;
    if (wasOpen) this.#closeEffects.get(id)?.();
  }

  toggle(id: OverlayId): void {
    if (this.isOpen(id)) this.close(id);
    else this.open(id);
  }

  #escDismissable(id: OverlayId): boolean {
    const d = this.#delegates.get(id);
    return d ? d.escDismiss !== false : !ESCAPE_DISABLED.has(id);
  }

  #escBlocking(id: OverlayId): boolean {
    return this.#delegates.get(id)?.escBlock === true || ESCAPE_BLOCKING.has(id);
  }

  /** True when this is the visually highest-priority open registry overlay. */
  isTop(id: OverlayId): boolean {
    if (!this.isOpen(id)) return false;
    return !OVERLAY_IDS.some((other) => this.isOpen(other) && rank(other) < rank(id));
  }

  /** CSS stack level matching Escape/focus priority (lower order renders above higher order). */
  zIndex(id: OverlayId): number {
    return 390 - STACK_ORDER.indexOf(id);
  }

  /**
   * Close the single highest-priority open, Escape-dismissable overlay. Returns true when
   * one was handled (so the caller can stop). Mirrors the old chain: exactly one overlay
   * closes per Escape press.
   */
  escape(): boolean {
    let top: OverlayId | null = null;
    for (const id of OVERLAY_IDS) {
      if (!this.isOpen(id) || (!this.#escDismissable(id) && !this.#escBlocking(id))) continue;
      if (top === null || rank(id) < rank(top)) top = id;
    }
    if (top === null) return false;
    if (!this.#escDismissable(top)) return true;
    this.close(top);
    return true;
  }
}

export const overlays = new OverlayRegistry();
